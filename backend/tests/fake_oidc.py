"""An invented Pocket ID, in memory: it signs with a key made for the test run."""

import base64
import hashlib
import json
import threading
import time
from urllib.parse import parse_qs, urlsplit

import httpx2
import jwt
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient

ISSUER = "https://id.example.com"
PUBLIC_URL = "https://cedula.example.com"
CLIENT_ID = "cedula"
CLIENT_SECRET = "segredo-inventado"

ENVIRONMENT = {
    "CEDULA_PUBLIC_URL": PUBLIC_URL,
    "CEDULA_OIDC_ISSUER": ISSUER,
    "CEDULA_OIDC_CLIENT_ID": CLIENT_ID,
    "CEDULA_OIDC_CLIENT_SECRET": CLIENT_SECRET,
}

KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)
OTHER_KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)


def public_jwk(key: rsa.RSAPrivateKey, kid: str) -> dict:
    jwk = json.loads(jwt.algorithms.RSAAlgorithm.to_jwk(key.public_key()))
    return {**jwk, "kid": kid, "use": "sig", "alg": "RS256"}


class FakeOidc:
    """Answers what the server asks, and plays the person who signs in."""

    def __init__(self) -> None:
        self.person = {"sub": "sub-ana", "preferred_username": "ana", "name": "Ana"}
        # What to change in the next token: its claims, key, header or algorithm.
        self.claims: dict = {}
        self.signing: dict = {}
        self.metadata: dict = {}
        self.keys = [public_jwk(KEY, "k1")]
        self.is_down = False
        self.token_answer: httpx2.Response | None = None
        self.requests: list[str] = []
        self._release = threading.Event()
        self._release.set()
        self._codes: dict[str, dict] = {}

    def client(self) -> httpx2.Client:
        return httpx2.Client(transport=httpx2.MockTransport(self._answer))

    def hold(self) -> threading.Event:
        """It does not answer until this is set."""
        self._release.clear()
        return self._release

    def authorize(self, address: str) -> dict[str, str]:
        """The person agrees. What Pocket ID adds to the callback's address."""
        url = urlsplit(address)
        query = {key: values[0] for key, values in parse_qs(url.query).items()}
        assert f"{url.scheme}://{url.netloc}{url.path}" == f"{ISSUER}/authorize"
        assert query["response_type"] == "code"
        assert query["client_id"] == CLIENT_ID
        assert query["redirect_uri"] == f"{PUBLIC_URL}/api/auth/callback"
        assert query["code_challenge_method"] == "S256"
        assert set(query["scope"].split()) == {"openid", "profile"}
        code = f"code-{len(self._codes)}"
        self._codes[code] = query
        return {"code": code, "state": query["state"]}

    def token(self, **claims) -> str:
        now = int(time.time())
        payload = {
            "iss": ISSUER,
            "aud": CLIENT_ID,
            "iat": now,
            "exp": now + 3600,
            **self.person,
            **claims,
            **self.claims,
        }
        payload = {key: value for key, value in payload.items() if value is not None}
        options = {
            "key": KEY,
            "algorithm": "RS256",
            "headers": {"kid": "k1"},
            **self.signing,
        }
        return jwt.encode(payload, **options)

    def _answer(self, request: httpx2.Request) -> httpx2.Response:
        path = request.url.path
        self.requests.append(path)
        self._release.wait(10)
        if self.is_down:
            raise httpx2.ConnectError("down", request=request)
        if path == "/.well-known/openid-configuration":
            return httpx2.Response(
                200,
                json={
                    "issuer": ISSUER,
                    "authorization_endpoint": f"{ISSUER}/authorize",
                    "token_endpoint": f"{ISSUER}/api/oidc/token",
                    "jwks_uri": f"{ISSUER}/.well-known/jwks.json",
                    **self.metadata,
                },
            )
        if path == "/.well-known/jwks.json":
            return httpx2.Response(200, json={"keys": self.keys})
        assert (request.method, path) == ("POST", "/api/oidc/token")
        return self.token_answer or self._exchange(request)

    def _exchange(self, request: httpx2.Request) -> httpx2.Response:
        secret = base64.b64encode(f"{CLIENT_ID}:{CLIENT_SECRET}".encode()).decode()
        assert request.headers["authorization"] == f"Basic {secret}"
        form = {
            key: values[0] for key, values in parse_qs(request.content.decode()).items()
        }
        asked = self._codes.pop(form["code"])
        digest = hashlib.sha256(form["code_verifier"].encode()).digest()
        challenge = base64.urlsafe_b64encode(digest).rstrip(b"=").decode()
        assert challenge == asked["code_challenge"]
        assert form["grant_type"] == "authorization_code"
        assert form["redirect_uri"] == asked["redirect_uri"]
        token = self.token(nonce=asked["nonce"])
        return httpx2.Response(
            200, json={"access_token": "a", "token_type": "Bearer", "id_token": token}
        )


def start(client: TestClient, next: str | None = None) -> str:
    response = client.get("/api/auth/login", params=next and {"next": next})
    assert response.status_code == 303
    return response.headers["location"]


def sign_in(client: TestClient, provider: FakeOidc, next: str | None = None):
    answer = provider.authorize(start(client, next))
    return client.get("/api/auth/callback", params=answer)


def sign_in_as(client: TestClient, provider: FakeOidc, username: str) -> None:
    client.cookies.clear()
    provider.person = {
        "sub": f"sub-{username}",
        "preferred_username": username,
        "name": username.title(),
    }
    assert sign_in(client, provider).headers["location"] == "/"
