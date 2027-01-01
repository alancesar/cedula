"""Signing in with Pocket ID, and the gate that asks for it. Only when configured."""

import base64
import hmac
import json
import logging
import secrets
from dataclasses import asdict, dataclass
from typing import Any, Self
from urllib.parse import urlsplit

from fastapi import APIRouter, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse, RedirectResponse, Response
from sqlalchemy.exc import OperationalError
from starlette.datastructures import MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.auth_config import AuthConfig
from app.database import SessionDep, UserDep
from app.errors import known_database_error
from app.linking import link_local_data
from app.models import LOCAL_USER_ID
from app.oidc import CALLBACK_PATH, OidcError, OidcUnavailable
from app.session import SessionView, view_session
from app.users import SESSION_SECONDS, sign_in, sign_out, signed_in_user

LOGIN_PATH = "/api/auth/login"
LOGOUT_PATH = "/api/auth/logout"
# Everything else in the API needs a login, also what does not exist yet.
PUBLIC_PATHS = ("/api/health", LOGIN_PATH, CALLBACK_PATH, LOGOUT_PATH)
# The page that says why there was no login.
FAILURE_PAGE = "/entrar?falha="
# To agree at Pocket ID.
FLOW_SECONDS = 10 * 60
MAX_NEXT = 2_000

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/auth")


class LoginGate:
    """In front of the routes, so that it refuses before reading what was sent."""

    def __init__(self, app: ASGIApp, config: AuthConfig) -> None:
        self.app = app
        self.config = config

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        path = scope["path"] if scope["type"] == "http" else ""
        folder = path.split("/")[1] if path.startswith("/") else ""
        if folder == "mcp":
            # An agent cannot sign in yet.
            refusal = _refuse(404, "not_found", "Não disponível com o login ligado.")
            await refusal(scope, receive, send)
            return
        if folder != "api":
            await self.app(scope, receive, send)
            return

        async def send_without_storing(message: Message) -> None:
            if message["type"] == "http.response.start":
                MutableHeaders(scope=message)["Cache-Control"] = "no-store"
            await send(message)

        request = Request(scope)
        refusal = self._other_site(request)
        if refusal is None and path not in PUBLIC_PATHS:
            user_id, refusal = await run_in_threadpool(self._find_user, request)
            scope = {**scope, "state": {**scope.get("state", {}), "user_id": user_id}}
        await (refusal or self.app)(scope, receive, send_without_storing)

    def _other_site(self, request: Request) -> Response | None:
        """Another subdomain is the same site for the cookie, but not for us."""
        if request.method in ("GET", "HEAD", "OPTIONS"):
            return None
        # Browsers always send it with these. Without one, it is not a page.
        origin = request.headers.get("origin")
        if origin is None or origin == self.config.public_url:
            return None
        return _refuse(403, "wrong_origin", "O pedido veio de outro endereço.")

    def _find_user(self, request: Request) -> tuple[int | None, Response | None]:
        token = read_cookie(request, session_cookie(self.config))
        engine = request.app.state.engine
        try:
            user_id = token and signed_in_user(engine, token, self.config.issuer)
        except OperationalError as error:
            # The handlers of the app are behind this gate.
            known = known_database_error(error.orig)
            if known is None:
                raise
            return None, _refuse(known.status, known.code, known.detail)
        if not user_id:
            return None, _refuse(401, "login_required", "Entre para continuar.")
        return user_id, None


@dataclass(frozen=True)
class _Flow:
    """What a login needs to finish, in a cookie of the browser that started it."""

    state: str
    nonce: str
    verifier: str
    next: str

    def encode(self) -> str:
        text = base64.urlsafe_b64encode(json.dumps(asdict(self)).encode()).decode()
        # With "=", it would be written between quotes.
        return text.rstrip("=")

    @classmethod
    def decode(cls, text: str) -> Self | None:
        try:
            values = json.loads(base64.urlsafe_b64decode(text + "=" * (-len(text) % 4)))
            flow = cls(**values)
        except ValueError, TypeError:
            return None
        return flow if all(isinstance(each, str) for each in values.values()) else None


@router.get("/login")
def start_login(request: Request, next: str = "/") -> Response:
    config: AuthConfig = request.app.state.auth
    state, nonce, verifier = (secrets.token_urlsafe(32) for _ in range(3))
    try:
        address = request.app.state.oidc.authorization_url(
            state=state, nonce=nonce, verifier=verifier
        )
    except OidcError as error:
        return _failed(config, error)
    response = RedirectResponse(address, 303)
    flow = _Flow(state=state, nonce=nonce, verifier=verifier, next=_inside(next))
    _set_cookie(response, config, flow_cookie(config), flow.encode(), FLOW_SECONDS)
    return response


@router.get("/callback")
def finish_login(
    request: Request,
    code: str | None = None,
    state: str | None = None,
    error: str | None = None,
) -> Response:
    """Where Pocket ID sends the browser back to."""
    config: AuthConfig = request.app.state.auth
    flow = _Flow.decode(read_cookie(request, flow_cookie(config)) or "")
    if flow is None or not hmac.compare_digest(
        flow.state.encode(), (state or "").encode()
    ):
        return _failed(config, "expirou")
    if error is not None or code is None:
        return _failed(config, "recusado" if error == "access_denied" else "falhou")
    try:
        identity = request.app.state.oidc.identify(
            code=code, nonce=flow.nonce, verifier=flow.verifier
        )
    except OidcError as failure:
        return _failed(config, failure)
    cookie = session_cookie(config)
    token, is_new = sign_in(
        request.app.state.engine, identity, replaces=read_cookie(request, cookie)
    )
    # A new account has nothing at the other addresses, and the welcome is at home.
    response = RedirectResponse("/" if is_new else flow.next, 303)
    _set_cookie(response, config, cookie, token, SESSION_SECONDS)
    _delete_cookie(response, config, flow_cookie(config))
    return response


# POST is safe here, unlike in T45: LoginGate refuses other origins.
@router.post("/logout")
def end_session(request: Request) -> Response:
    """Ends the session here. The one at Pocket ID goes on."""
    config: AuthConfig = request.app.state.auth
    token = read_cookie(request, session_cookie(config))
    if token:
        sign_out(request.app.state.engine, token)
    response = JSONResponse({"status": "ok"})
    _delete_cookie(response, config, session_cookie(config))
    return response


@router.put("/local-data")
def take_local_data(
    request: Request, session: SessionDep, user_id: UserDep
) -> SessionView:
    """The person says that what the app without a login holds is theirs."""
    link_local_data(request.app.state.engine, user_id)
    with session.begin():
        return view_session(session, LOCAL_USER_ID, has_login=True)


def read_cookie(request: Request, name: str) -> str | None:
    """The cookie with exactly this name, if there is only one.

    Starlette also takes names with other kinds of space around them. Browsers let any
    subdomain set those, so they would get around the `__Host-` prefix.
    """
    found = []
    for header, value in request.scope["headers"]:
        if header != b"cookie":
            continue
        for part in value.split(b";"):
            sent, _, content = part.partition(b"=")
            if sent.strip(b" \t") == name.encode():
                found.append(content.strip(b" \t"))
    if len(found) != 1 or not found[0].isascii():
        return None
    return found[0].decode()


def session_cookie(config: AuthConfig) -> str:
    return _cookie_name(config, "cedula_session")


def flow_cookie(config: AuthConfig) -> str:
    return _cookie_name(config, "cedula_login")


def _cookie_name(config: AuthConfig, name: str) -> str:
    # With this prefix, no other subdomain can set it. It needs HTTPS.
    return f"__Host-{name}" if config.is_https else name


def _cookie_rules(config: AuthConfig) -> dict[str, Any]:
    # Lax: it must come along when Pocket ID sends the browser back.
    return {
        "path": "/",
        "httponly": True,
        "samesite": "lax",
        "secure": config.is_https,
    }


def _set_cookie(
    response: Response, config: AuthConfig, name: str, value: str, seconds: int
) -> None:
    response.set_cookie(name, value, max_age=seconds, **_cookie_rules(config))


def _delete_cookie(response: Response, config: AuthConfig, name: str) -> None:
    response.delete_cookie(name, **_cookie_rules(config))


def _inside(address: str) -> str:
    """Only an address of the page. Anything else is the home page."""
    is_page = (
        len(address) <= MAX_NEXT
        and address.startswith("/")
        # Browsers read a backslash as a slash, and skip tabs and line breaks.
        and not address.startswith("//")
        and "\\" not in address
        and address.isprintable()
        and not address.startswith("/api/")
    )
    if not is_page:
        return "/"
    parts = urlsplit(address)
    return address if not parts.scheme and not parts.netloc else "/"


def _failed(config: AuthConfig, why: OidcError | str) -> Response:
    if isinstance(why, OidcError):
        logger.warning("Login failed. %s", why)
        why = "indisponivel" if isinstance(why, OidcUnavailable) else "falhou"
    response = RedirectResponse(f"{FAILURE_PAGE}{why}", 303)
    _delete_cookie(response, config, flow_cookie(config))
    return response


def _refuse(status: int, code: str, detail: str) -> Response:
    return JSONResponse({"code": code, "detail": detail}, status_code=status)
