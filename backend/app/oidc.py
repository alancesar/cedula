"""What the app asks Pocket ID, and how it checks the answers."""

import base64
import hashlib
import hmac
import re
import threading
import time
from dataclasses import dataclass
from typing import Any
from urllib.parse import quote, urlencode

import httpx2
import jwt

from app.auth_config import AuthConfig, is_safe_url

CALLBACK_PATH = "/api/auth/callback"
# Never a shared secret: who can read the keys could sign with them.
ALGORITHMS = ("RS256", "RS384", "RS512", "PS256", "ES256", "ES384", "ES512", "EdDSA")
TIMEOUT_SECONDS = 10
# At the same time. Each one holds a thread that the rest of the app needs too.
MAX_REQUESTS = 5
# For clocks that do not agree.
LEEWAY_SECONDS = 60
# A token can name any key, so an unknown one must not ask for them every time.
KEYS_SECONDS = 60
# After a read that failed. Each try can take as long as the timeout.
RETRY_KEYS_SECONDS = 10
MAX_TEXT = 255


class OidcError(Exception):
    """For the log: the message has nothing that the person or Pocket ID sent."""


class OidcUnavailable(OidcError):
    """There is no answer now. It can work later."""


@dataclass(frozen=True)
class Identity:
    issuer: str
    # These two say who it is. The names can change, and be anybody's.
    subject: str
    username: str | None
    name: str | None


@dataclass(frozen=True)
class _Provider:
    issuer: str
    authorization_endpoint: str
    token_endpoint: str
    jwks_uri: str


def new_client() -> httpx2.Client:
    return httpx2.Client(timeout=TIMEOUT_SECONDS, follow_redirects=False)


class Oidc:
    """Reads the provider at the first use, so that the app starts without it."""

    def __init__(self, config: AuthConfig) -> None:
        self._config = config
        self._client = new_client()
        self._lock = threading.Lock()
        self._places = threading.BoundedSemaphore(MAX_REQUESTS)
        self._found: _Provider | None = None
        self._keys: dict[str, jwt.PyJWK] = {}
        self._keys_read_at: float | None = None
        self._keys_failed_at: float | None = None

    def close(self) -> None:
        self._client.close()

    def authorization_url(self, *, state: str, nonce: str, verifier: str) -> str:
        digest = hashlib.sha256(verifier.encode()).digest()
        query = {
            "response_type": "code",
            "client_id": self._config.client_id,
            "redirect_uri": self._redirect_uri,
            "scope": "openid profile",
            "state": state,
            "nonce": nonce,
            "code_challenge": base64.urlsafe_b64encode(digest).rstrip(b"=").decode(),
            "code_challenge_method": "S256",
        }
        address = self._provider().authorization_endpoint
        return f"{address}{'&' if '?' in address else '?'}{urlencode(query)}"

    def identify(self, *, code: str, nonce: str, verifier: str) -> Identity:
        """Who signed in, by the code that came with the browser."""
        # RFC 6749 wants both encoded before they become a header.
        credentials = (
            quote(self._config.client_id, safe=""),
            quote(self._config.client_secret, safe=""),
        )
        answer = self._json(
            "POST",
            self._provider().token_endpoint,
            auth=credentials,
            data={
                "grant_type": "authorization_code",
                "code": code,
                "redirect_uri": self._redirect_uri,
                "code_verifier": verifier,
            },
        )
        token = answer.get("id_token")
        if not isinstance(token, str):
            raise OidcError("The answer has no ID token.")
        claims = self._claims(token)
        sent = claims.get("nonce")
        if not isinstance(sent, str) or not hmac.compare_digest(
            sent.encode(), nonce.encode()
        ):
            raise OidcError("The ID token is of another login.")
        subject = claims["sub"]
        if not subject or len(subject) > MAX_TEXT:
            raise OidcError("The ID token has an invalid subject.")
        return Identity(
            issuer=self._config.issuer,
            subject=subject,
            username=_text(claims.get("preferred_username")),
            name=_text(claims.get("name")),
        )

    def access_claims(self, token: str, *, audience: str) -> dict[str, Any]:
        """The claims of an access token that was made for `audience`."""
        try:
            kind = jwt.get_unverified_header(token).get("typ")
        except jwt.PyJWTError:
            raise OidcError("The access token cannot be read.") from None
        # RFC 9068. Without it, an ID token could pass for an access token.
        if not isinstance(kind, str) or kind.lower().removeprefix("application/") != (
            "at+jwt"
        ):
            raise OidcError("The token is not an access token.")
        return self._decode(token, audience, "access token")

    def forget_keys(self) -> None:
        self._keys_read_at = self._keys_failed_at = None

    @property
    def _redirect_uri(self) -> str:
        return f"{self._config.public_url}{CALLBACK_PATH}"

    def _claims(self, token: str) -> dict[str, Any]:
        client_id = self._config.client_id
        claims = self._decode(token, client_id, "ID token")
        # With several audiences, it says for which one it was made.
        if claims.get("azp", client_id) != client_id:
            raise OidcError("The ID token was made for another client.")
        return claims

    def _decode(self, token: str, audience: str, kind: str) -> dict[str, Any]:
        try:
            return jwt.decode(
                token,
                self._key(jwt.get_unverified_header(token).get("kid")),
                algorithms=ALGORITHMS,
                audience=audience,
                issuer=self._provider().issuer,
                leeway=LEEWAY_SECONDS,
                options={"require": ["iss", "aud", "sub", "exp", "iat"]},
            )
        except jwt.PyJWTError as error:
            raise OidcError(
                f"The {kind} was refused: {type(error).__name__}."
            ) from None

    def _key(self, kid: object) -> jwt.PyJWK:
        if not isinstance(kid, str):
            raise OidcError("The token does not name its key.")
        # A known key waits for nobody: anybody can make the keys be read again.
        key = self._keys.get(kid)
        if key is None:
            with self._lock:
                key = self._keys.get(kid) or self._read_again().get(kid)
        if key is None:
            raise OidcError("The token names an unknown key.")
        return key

    def _read_again(self) -> dict[str, jwt.PyJWK]:
        """The keys of the provider, unless they were asked for just now."""
        if _is_within(self._keys_failed_at, RETRY_KEYS_SECONDS):
            raise OidcUnavailable("The keys could not be read a moment ago.")
        if not _is_within(self._keys_read_at, KEYS_SECONDS):
            try:
                self._keys = self._read_keys()
            except OidcError:
                self._keys_failed_at = time.monotonic()
                raise
            self._keys_read_at = time.monotonic()
        return self._keys

    def _read_keys(self) -> dict[str, jwt.PyJWK]:
        answer = self._json("GET", self._provider().jwks_uri)
        try:
            keys = jwt.PyJWKSet.from_dict(answer).keys
        except jwt.PyJWTError, AttributeError, TypeError:
            raise OidcError("The keys of the provider cannot be read.") from None
        return {key.key_id: key for key in keys if key.key_id}

    def _provider(self) -> _Provider:
        found = self._found
        if found is None:
            # Two at the same time only ask twice.
            found = self._found = self._discover()
        return found

    def _discover(self) -> _Provider:
        url = f"{self._config.issuer}/.well-known/openid-configuration"
        try:
            answer = self._json("GET", url)
        except OidcError as error:
            raise OidcUnavailable(str(error)) from None
        issuer = answer.get("issuer")
        if not isinstance(issuer, str) or issuer.rstrip("/") != self._config.issuer:
            raise OidcUnavailable("The provider has another issuer.")
        names = ("authorization_endpoint", "token_endpoint", "jwks_uri")
        for name in names:
            if not is_safe_url(answer.get(name)):
                raise OidcUnavailable(f"The provider has no usable {name}.")
        return _Provider(issuer=issuer, **{name: answer[name] for name in names})

    def _json(self, method: str, url: str, **options: Any) -> dict[str, Any]:
        # Waiting for a place would hold a thread too.
        if not self._places.acquire(blocking=False):
            raise OidcUnavailable("Too many logins are waiting for the provider.")
        try:
            response = self._client.request(method, url, **options)
        except httpx2.HTTPError as error:
            # Its message has the address, which is enough to know without.
            raise OidcUnavailable(f"No answer: {type(error).__name__}.") from None
        finally:
            self._places.release()
        try:
            answer = response.json()
        except ValueError:
            answer = None
        if response.status_code >= 500:
            raise OidcUnavailable(f"The provider answered {response.status_code}.")
        if response.status_code != 200:
            raise OidcError(
                f"The provider answered {response.status_code}{_error_code(answer)}."
            )
        if not isinstance(answer, dict):
            raise OidcError("The answer of the provider cannot be read.")
        return answer


def _is_within(moment: float | None, seconds: int) -> bool:
    return moment is not None and time.monotonic() - moment < seconds


def _error_code(answer: object) -> str:
    """Such as invalid_client, which says that the secret is wrong."""
    code = answer.get("error") if isinstance(answer, dict) else None
    is_code = isinstance(code, str) and re.fullmatch(r"[a-z_]{1,40}", code)
    return f" ({code})" if is_code else ""


def _text(value: object) -> str | None:
    if not isinstance(value, str):
        return None
    return " ".join(value.split())[:MAX_TEXT] or None
