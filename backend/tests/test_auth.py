"""Signing in with an invented Pocket ID."""

import asyncio
import base64
import threading
import time
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor, as_completed
from urllib.parse import urlencode

import httpx2
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, func, select, text, update
from sqlalchemy.orm import Session

from app.auth_config import auth_config
from app.main import app as local_app
from app.main import create_app
from app.models import LoginSession, User
from app.oidc import MAX_REQUESTS, Identity
from app.serve import warn_about_other_accounts
from app.users import add_user
from app.users import sign_in as store_sign_in
from tests.fake_oidc import (
    CLIENT_ID,
    CLIENT_SECRET,
    ENVIRONMENT,
    ISSUER,
    OTHER_KEY,
    PUBLIC_URL,
    public_jwk,
    sign_in,
    sign_in_as,
    start,
)
from tests.ofx_files import make_ofx
from tests.test_transactions import buy, import_file

COOKIE = "__Host-cedula_session"
FLOW = "__Host-cedula_login"
PUBLIC = {
    "/api/health",
    "/api/auth/login",
    "/api/auth/callback",
    "/api/auth/logout",
}
OFX = {"Content-Type": "application/octet-stream"}


@pytest.fixture
def client(login_client: TestClient) -> TestClient:
    return login_client


def count(engine: Engine, model) -> int:
    with Session(engine) as session:
        return session.scalar(select(func.count()).select_from(model))


# Configuration


@pytest.mark.parametrize("missing", ENVIRONMENT)
def test_half_a_configuration_does_not_start(provider, monkeypatch, missing):
    monkeypatch.setenv(missing, " ")

    with pytest.raises(ValueError, match=missing):
        create_app()


@pytest.mark.parametrize(
    ("name", "value"),
    [
        ("CEDULA_PUBLIC_URL", "http://cedula.example.com"),
        ("CEDULA_PUBLIC_URL", "cedula.example.com"),
        ("CEDULA_PUBLIC_URL", "https://cedula.example.com/financas"),
        ("CEDULA_PUBLIC_URL", "https://cedula.example.com?a=1"),
        ("CEDULA_PUBLIC_URL", "https://ana@cedula.example.com"),
        ("CEDULA_PUBLIC_URL", "https://cedula.example.com:porta"),
        ("CEDULA_PUBLIC_URL", "https://*.example.com"),
        ("CEDULA_PUBLIC_URL", "http://localhost.example.com"),
        ("CEDULA_OIDC_ISSUER", "http://id.example.com"),
        ("CEDULA_OIDC_ISSUER", "https://id.example.com?a=1"),
        ("CEDULA_OIDC_ISSUER", "id.example.com"),
    ],
)
def test_wrong_addresses_do_not_start(provider, monkeypatch, name, value):
    monkeypatch.setenv(name, value)

    with pytest.raises(ValueError, match=name) as error:
        create_app()

    assert CLIENT_SECRET not in str(error.value)


@pytest.mark.parametrize(
    ("value", "public_url"),
    [
        ("https://Cedula.Example.com/", "https://cedula.example.com"),
        # As browsers write it in Origin.
        ("https://cedula.example.com:443", "https://cedula.example.com"),
        ("https://cedula.example.com:8443", "https://cedula.example.com:8443"),
        ("http://127.0.0.1:5173", "http://127.0.0.1:5173"),
        ("http://localhost:8000/", "http://localhost:8000"),
    ],
)
def test_the_public_address_is_written_as_browsers_do(
    provider, monkeypatch, value, public_url
):
    monkeypatch.setenv("CEDULA_PUBLIC_URL", value)

    assert auth_config().public_url == public_url


def test_the_secret_is_not_in_what_is_printed(provider):
    assert CLIENT_SECRET not in repr(auth_config())


def test_the_public_host_is_accepted(client):
    assert client.get("/api/health").status_code == 200
    other = client.get("/api/health", headers={"Host": "other.example.com"})
    assert other.status_code == 400


# Without a login


def test_without_the_configuration_there_is_no_login(engine):
    with TestClient(local_app, "http://127.0.0.1:8000") as client:
        for method, path in (
            ("GET", "/api/auth/login"),
            ("GET", "/api/auth/callback"),
            ("POST", "/api/auth/logout"),
            ("PUT", "/api/auth/local-data"),
        ):
            assert client.request(method, path).status_code == 404
        response = client.get("/api/session")

    assert response.json()["mode"] == "local"
    assert "cache-control" not in response.headers
    assert count(engine, User) == 1


def test_it_says_when_other_accounts_are_out_of_reach(engine, capsys):
    warn_about_other_accounts()
    assert capsys.readouterr().err == ""
    with Session(engine) as session, session.begin():
        add_user(session, issuer=ISSUER, subject="bia", username="bia")

    warn_about_other_accounts()

    written = capsys.readouterr().err
    assert "1 conta guardada" in written
    assert "bia" not in written


def test_before_the_first_migration_there_is_nothing_to_say(capsys):
    warn_about_other_accounts()

    assert capsys.readouterr().err == ""


# What needs a login


def test_every_address_of_the_api_needs_a_login(client):
    paths = client.app.openapi()["paths"]
    checked = 0
    for path, methods in paths.items():
        if path in PUBLIC:
            continue
        for method in methods:
            # Even before looking at what was sent.
            response = client.request(method.upper(), path, content=b"{")
            assert response.status_code == 401, (method, path)
            assert response.json()["code"] == "login_required"
            assert response.headers["cache-control"] == "no-store"
            checked += 1

    assert checked > 15
    assert PUBLIC < set(paths)


def test_an_unknown_address_of_the_api_needs_a_login_too(client):
    assert client.get("/api/nada").status_code == 401


def test_the_upload_is_refused_without_reading_it(client):
    def body() -> Iterator[bytes]:
        raise AssertionError("The file was read.")
        yield b""

    response = client.post("/api/statements/preview", content=body(), headers=OFX)

    assert response.status_code == 401


def test_the_session_of_the_page_does_not_let_an_agent_in(client, provider):
    sign_in(client, provider)

    for method in ("GET", "POST"):
        assert client.request(method, "/mcp", json={}).status_code == 401


@pytest.mark.parametrize("cookie", ["", "x", "é", "a" * 5000])
def test_an_invented_cookie_is_no_login(client, cookie):
    header = f"{COOKIE}={cookie}".encode()

    assert client.get("/api/session", headers={"Cookie": header}).status_code == 401


def raw_answer(client: TestClient, address: str, *cookies: bytes) -> dict:
    """Exactly these bytes: the test client would write them as UTF-8."""
    sent = []

    async def receive():
        return {"type": "http.request", "body": b"", "more_body": False}

    async def send(message):
        sent.append(message)

    path, _, query = address.partition("?")
    scope = {
        "type": "http",
        "http_version": "1.1",
        "method": "GET",
        "scheme": "https",
        "path": path,
        "raw_path": path.encode(),
        "query_string": query.encode(),
        "headers": [(b"host", b"cedula.example.com")]
        + [(b"cookie", cookie) for cookie in cookies],
    }
    asyncio.run(client.app(scope, receive, send))
    return {"status": sent[0]["status"], "headers": dict(sent[0]["headers"])}


def raw_status(client: TestClient, *cookies: bytes) -> int:
    return raw_answer(client, "/api/session", *cookies)["status"]


@pytest.mark.parametrize(
    "space", [b"\xa0", b"\x85", b"\x0b", b"\x0c", b"\x1c", b"\xc2\xa0"]
)
def test_another_subdomain_cannot_choose_who_is_signed_in(client, provider, space):
    """Browsers keep `__Host-` names for this address, but only the exact ones."""
    sign_in(client, provider)
    cookie = f"{COOKIE}={client.cookies[COOKIE]}".encode()
    forged = COOKIE.encode() + b"=x"

    assert raw_status(client, cookie) == 200
    assert raw_status(client, b"a=b;\t " + cookie + b" ; c") == 200
    # The forged one is not read, neither instead of the real one nor alone.
    assert raw_status(client, cookie + b"; " + space + forged) == 200
    assert raw_status(client, space + cookie) == 401


def test_another_subdomain_cannot_finish_its_login_here(client, provider, engine):
    """Or the person would go on in the account of who started it."""
    answer = provider.authorize(start(client))
    cookie = f"{FLOW}={client.cookies[FLOW]}".encode()
    address = f"/api/auth/callback?{urlencode(answer)}"

    forged = raw_answer(client, address, b"\xa0" + cookie)
    assert forged["headers"][b"location"] == b"/entrar?falha=expirou"
    assert count(engine, User) == 1

    assert raw_answer(client, address, cookie)["headers"][b"location"] == b"/"


def test_two_cookies_with_the_name_are_no_login(client, provider):
    sign_in(client, provider)
    cookie = f"{COOKIE}={client.cookies[COOKIE]}".encode()

    assert raw_status(client, cookie + b"; " + COOKIE.encode() + b"=x") == 401
    assert raw_status(client, cookie, cookie) == 401


def test_a_database_that_is_not_ready_says_so(provider, temporary_database_url):
    with TestClient(create_app(), PUBLIC_URL) as client:
        response = client.get("/api/session", headers={"Cookie": f"{COOKIE}=x"})

    assert (response.status_code, response.json()["code"]) == (
        503,
        "database_not_ready",
    )


# Signing in


def test_the_first_login_creates_an_account(client, provider, engine):
    response = sign_in(client, provider, "/extrato")

    assert response.status_code == 303
    # An empty account has nothing anywhere else. The home page has the welcome, and
    # with it the offer that a statement sent from another page would end.
    assert response.headers["location"] == "/"
    session = client.get("/api/session")
    assert session.json() == {
        "mode": "oidc",
        "name": "Ana",
        "username": "ana",
        "is_onboarded": False,
        "offers_local_data": False,
    }
    assert session.headers["cache-control"] == "no-store"
    assert len(client.get("/api/categories").json()) == 13
    assert count(engine, User) == 2


def test_the_cookies_are_closed(client, provider, engine):
    response = client.get("/api/auth/login")
    flow = response.headers["set-cookie"]
    response = client.get(
        "/api/auth/callback", params=provider.authorize(response.headers["location"])
    )
    [gone, session] = sorted(response.headers.get_list("set-cookie"))

    assert flow.startswith(f"{FLOW}=")
    assert session.startswith(f"{COOKIE}=")
    for cookie in (flow, session):
        parts = {part.strip().lower() for part in cookie.split(";")[1:]}
        assert {"httponly", "secure", "samesite=lax", "path=/"} <= parts
        assert not any(part.startswith("domain") for part in parts)
    assert "max-age=604800" in session.lower()
    assert gone.startswith(f'{FLOW}=""')
    # Who reads the database cannot use what is there.
    with engine.connect() as connection:
        [stored] = connection.execute(text("SELECT token_hash FROM sessions")).one()
    assert stored not in session
    assert client.cookies[COOKIE] not in stored


def test_on_this_computer_the_cookies_do_without_https(engine, provider, monkeypatch):
    monkeypatch.setenv("CEDULA_PUBLIC_URL", "http://127.0.0.1:5173")
    with TestClient(
        create_app(), "http://127.0.0.1:5173", follow_redirects=False
    ) as client:
        cookie = client.get("/api/auth/login").headers["set-cookie"].lower()

    # Browsers refuse the prefix and `Secure` here.
    assert cookie.startswith("cedula_login=")
    assert "secure" not in cookie


def test_the_next_login_is_the_same_user_with_the_new_names(client, provider, engine):
    sign_in(client, provider)
    client.patch("/api/session", json={"is_onboarded": True})
    provider.person |= {"preferred_username": "ana.lima", "name": "Ana Lima"}

    sign_in(client, provider)

    session = client.get("/api/session").json()
    assert (session["name"], session["username"]) == ("Ana Lima", "ana.lima")
    assert session["is_onboarded"] is True
    assert count(engine, User) == 2
    # The old cookie was replaced, so its session is of no use.
    assert count(engine, LoginSession) == 1


def test_the_next_logins_go_back_to_where_they_started(client, provider):
    sign_in(client, provider)
    address = "/extrato?mes=2026-12&tag=f%C3%A9rias"

    assert sign_in(client, provider, address).headers["location"] == address


def test_two_first_logins_at_once_are_one_account(engine):
    ana = Identity(issuer=ISSUER, subject="sub-ana", username="ana", name="Ana")
    for turn in range(5):
        identity = Identity(ana.issuer, f"{ana.subject}-{turn}", None, None)
        gate = threading.Barrier(6)

        def enter(_, identity=identity, gate=gate):
            gate.wait()
            return store_sign_in(engine, identity, replaces=None)

        with ThreadPoolExecutor(6) as pool:
            logins = list(pool.map(enter, range(6)))

        assert sum(is_new for _, is_new in logins) == 1
    assert count(engine, User) == 6


def test_a_name_never_says_who_it_is(client, provider, engine):
    sign_in(client, provider)
    client.cookies.clear()
    provider.person = {"sub": "sub-bia", "preferred_username": "ana", "name": "Ana"}

    sign_in(client, provider)

    assert count(engine, User) == 3


def test_a_person_without_names_can_sign_in(client, provider):
    provider.person = {"sub": "sub-ana"}

    sign_in(client, provider)

    session = client.get("/api/session").json()
    assert (session["name"], session["username"]) == (None, None)


def test_two_accounts_do_not_see_each_other(client, provider):
    sign_in_as(client, provider, "ana")
    import_file(client, make_ofx(buy("Loja")))
    assert len(client.get("/api/statements").json()) == 1

    sign_in_as(client, provider, "bia")

    assert client.get("/api/statements").json() == []


@pytest.mark.parametrize(
    "next",
    [
        "https://other.example.com",
        "//other.example.com",
        "/\\other.example.com",
        "/\t/other.example.com",
        "/%0d%0aSet-Cookie: a=b\r\n",
        "extrato",
        "javascript:alert(1)",
        "/api/statements",
        "/" + "a" * 3000,
        "",
    ],
)
def test_after_the_login_it_never_leaves_the_app(client, provider, next):
    sign_in(client, provider)

    assert sign_in(client, provider, next).headers["location"] == "/"


# Refused logins


def failure(response) -> str:
    assert response.status_code == 303
    path, _, reason = response.headers["location"].partition("?falha=")
    assert path == "/entrar"
    assert not any(
        cookie.startswith(COOKIE) for cookie in response.headers.get_list("set-cookie")
    )
    return reason


@pytest.mark.parametrize(
    "claims",
    [
        {"nonce": "outro"},
        {"nonce": None},
        {"aud": "outro"},
        {"aud": None},
        {"aud": [CLIENT_ID, "outro"], "azp": "outro"},
        {"iss": "https://other.example.com"},
        {"iss": None},
        {"exp": int(time.time()) - 3600},
        {"exp": None},
        {"iat": None},
        {"sub": None},
        {"sub": ""},
        {"sub": "a" * 256},
    ],
)
def test_a_wrong_token_is_no_login(client, provider, engine, claims):
    provider.claims = claims

    assert failure(sign_in(client, provider)) == "falhou"
    assert count(engine, User) == 1


@pytest.mark.parametrize(
    "signing",
    [
        {"key": OTHER_KEY},
        {"key": OTHER_KEY, "headers": {"kid": "k2"}},
        {"headers": {}},
        {"key": None, "algorithm": "none"},
        # With what everybody can read as if it were a shared secret.
        {"key": public_jwk(OTHER_KEY, "k1")["n"], "algorithm": "HS256"},
        {"key": CLIENT_SECRET * 2, "algorithm": "HS256"},
    ],
)
def test_a_token_that_pocket_id_did_not_sign_is_no_login(
    client, provider, engine, signing
):
    provider.signing = signing

    assert failure(sign_in(client, provider)) == "falhou"
    assert count(engine, User) == 1


def test_a_published_shared_secret_signs_nothing(client, provider):
    """Everybody can read the keys, so anybody could sign with this one."""
    secret = b"a" * 32
    encoded = base64.urlsafe_b64encode(secret).rstrip(b"=").decode()
    provider.keys = [{"kty": "oct", "k": encoded, "kid": "k1", "alg": "HS256"}]
    provider.signing = {"key": secret, "algorithm": "HS256"}

    assert failure(sign_in(client, provider)) == "falhou"


def test_a_new_key_of_pocket_id_is_found(client, provider, monkeypatch):
    sign_in(client, provider)
    provider.keys = [public_jwk(OTHER_KEY, "k2")]
    provider.signing = {"key": OTHER_KEY, "headers": {"kid": "k2"}}
    client.app.state.oidc.forget_keys()

    assert sign_in(client, provider).headers["location"] == "/"


def test_the_keys_are_not_asked_for_at_every_unknown_one(client, provider):
    provider.signing = {"headers": {"kid": "k9"}}
    for _ in range(3):
        failure(sign_in(client, provider))

    assert provider.requests.count("/.well-known/jwks.json") == 1


def test_the_answer_must_be_of_this_browser(client, provider):
    answer = provider.authorize(start(client))
    for params in ({**answer, "state": "outro"}, {"code": answer["code"]}, {}):
        assert failure(client.get("/api/auth/callback", params=params)) == "expirou"
        client.cookies.clear()
        start(client)

    client.cookies.clear()
    assert failure(client.get("/api/auth/callback", params=answer)) == "expirou"


@pytest.mark.parametrize("cookie", ["x", "é", "e30", "W10", "bnVsbA", "a" * 4000])
def test_an_invented_login_cookie_is_refused(client, cookie):
    response = client.get(
        "/api/auth/callback",
        params={"code": "x", "state": "x"},
        headers={"Cookie": f"{FLOW}={cookie}".encode()},
    )

    assert failure(response) == "expirou"


def test_an_answer_is_used_once(client, provider):
    answer = provider.authorize(start(client))
    client.get("/api/auth/callback", params=answer)
    client.cookies.delete(COOKIE)

    assert failure(client.get("/api/auth/callback", params=answer)) == "expirou"


@pytest.mark.parametrize(
    ("error", "reason"), [("access_denied", "recusado"), ("server_error", "falhou")]
)
def test_a_refusal_of_pocket_id_is_told(client, provider, error, reason):
    state = provider.authorize(start(client))["state"]
    params = {"error": error, "state": state}

    assert failure(client.get("/api/auth/callback", params=params)) == reason


def test_it_starts_and_says_so_while_pocket_id_is_down(client, provider):
    provider.is_down = True
    assert client.get("/api/health").status_code == 200
    assert failure(client.get("/api/auth/login")) == "indisponivel"

    provider.is_down = False
    answer = provider.authorize(start(client))
    provider.is_down = True
    assert failure(client.get("/api/auth/callback", params=answer)) == "indisponivel"


def test_logins_that_wait_for_pocket_id_do_not_stop_the_app(client, provider):
    """Anybody can start one, and each holds a thread that the other requests need."""
    release = provider.hold()
    try:
        with ThreadPoolExecutor(MAX_REQUESTS + 3) as pool:
            logins = [
                pool.submit(client.get, "/api/auth/login")
                for _ in range(MAX_REQUESTS + 3)
            ]
            # Those without a place are refused at once.
            refused = next(as_completed(logins, timeout=5))
            assert failure(refused.result()) == "indisponivel"
            assert client.get("/api/health").status_code == 200
            release.set()
            reasons = [login.result().headers["location"] for login in logins]
    finally:
        release.set()

    assert sum(reason.startswith(ISSUER) for reason in reasons) == MAX_REQUESTS
    # The places are free again.
    start(client)


@pytest.mark.parametrize(
    "metadata",
    [
        {"issuer": "https://other.example.com"},
        {"authorization_endpoint": "http://id.example.com/authorize"},
        {"token_endpoint": None},
        {"jwks_uri": "file:///etc/passwd"},
    ],
)
def test_a_wrong_description_of_the_provider_is_refused(client, provider, metadata):
    provider.metadata = metadata

    assert failure(client.get("/api/auth/login")) == "indisponivel"


@pytest.mark.parametrize(
    "answer",
    [
        httpx2.Response(400, json={"error": "invalid_grant"}),
        httpx2.Response(200, text="<html>"),
        httpx2.Response(200, json=[]),
        httpx2.Response(200, json={"access_token": "a"}),
        httpx2.Response(200, json={"id_token": 1}),
        httpx2.Response(200, json={"id_token": "a.b.c"}),
    ],
)
def test_an_answer_without_a_token_is_no_login(client, provider, answer):
    provider.token_answer = answer

    assert failure(sign_in(client, provider)) == "falhou"


def test_the_log_says_why_without_secrets(client, provider, caplog):
    provider.claims = {"aud": "outro"}

    sign_in(client, provider)

    [record] = [each for each in caplog.records if each.name == "app.auth"]
    written = record.getMessage()
    assert "InvalidAudienceError" in written
    for secret in ("code-0", CLIENT_SECRET, "ana", "Ana", "sub-"):
        assert secret not in written


# Sessions


def test_an_old_session_is_over(client, provider, engine):
    sign_in(client, provider)
    with Session(engine) as session, session.begin():
        session.execute(update(LoginSession).values(expires_at=int(time.time()) - 1))

    assert client.get("/api/session").status_code == 401

    client.cookies.clear()
    sign_in(client, provider)
    assert count(engine, LoginSession) == 1


def test_a_session_of_another_provider_is_over(client, provider, engine):
    sign_in(client, provider)
    with Session(engine) as session, session.begin():
        session.execute(
            update(User).where(User.id != 1).values(issuer="https://old.example.com")
        )

    assert client.get("/api/session").status_code == 401


def test_signing_out_ends_only_this_session(client, provider, engine):
    sign_in(client, provider)
    other = dict(client.cookies)
    client.cookies.clear()
    sign_in(client, provider)
    kept = {"Cookie": f"{COOKIE}={other[COOKIE]}"}
    ended = {"Cookie": f"{COOKIE}={client.cookies[COOKIE]}"}

    response = client.post("/api/auth/logout", headers={"Origin": PUBLIC_URL})

    assert response.status_code == 200
    assert COOKIE not in client.cookies
    assert client.get("/api/session", headers=ended).status_code == 401
    assert client.get("/api/session", headers=kept).status_code == 200
    # Nothing to end is fine too.
    assert client.post("/api/auth/logout").status_code == 200


@pytest.mark.parametrize(
    "origin",
    [
        "https://other.example.com",
        "https://example.com",
        "http://cedula.example.com",
        "https://cedula.example.com:8443",
        "null",
        "",
    ],
)
def test_other_sites_cannot_change_anything(client, provider, origin):
    """The cookie also goes with a request from another subdomain."""
    sign_in(client, provider)
    headers = {"Origin": origin}

    edit = client.patch("/api/session", json={"is_onboarded": True}, headers=headers)
    end = client.post("/api/auth/logout", headers=headers)

    for response in (edit, end):
        assert (response.status_code, response.json()["code"]) == (403, "wrong_origin")
    assert client.get("/api/session").json()["is_onboarded"] is False


def test_the_names_come_from_pocket_id(client, provider):
    sign_in(client, provider)

    for values in ({"name": "Bia"}, {"username": "bia", "is_onboarded": True}):
        response = client.patch("/api/session", json=values)
        assert (response.status_code, response.json()["code"]) == (
            409,
            "names_from_login",
        )
    done = client.patch("/api/session", json={"is_onboarded": True})

    assert (done.json()["name"], done.json()["is_onboarded"]) == ("Ana", True)
