"""With the login, an agent sends an access token of Pocket ID to `/mcp`."""

import asyncio
import json
import threading
import time
from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine

from app import serve
from app.agent_auth import PocketIdVerifier
from app.auth_config import AuthConfig
from app.database import AccountSession
from app.main import create_app
from app.oidc import MAX_REQUESTS, Oidc
from app.users import add_user
from tests.fake_oidc import (
    CLIENT_ID,
    ISSUER,
    OTHER_KEY,
    PUBLIC_URL,
    FakeOidc,
    sign_in_as,
)

RESOURCE = f"{PUBLIC_URL}/mcp"
METADATA = "/.well-known/oauth-protected-resource/mcp"
HEADERS = {"Accept": "application/json, text/event-stream"}


def access_token(provider: FakeOidc, username: str = "ana", **claims) -> str:
    """As Pocket ID writes it, for the API that is Cédula."""
    provider.person = {"sub": f"sub-{username}"}
    provider.signing = {"headers": {"kid": "k1", "typ": "at+jwt"}, **provider.signing}
    return provider.token(**{"aud": [RESOURCE], "client_id": "agent", **claims})


def rpc(client: TestClient, token: str | None, method: str, params: dict | None = None):
    headers = {**HEADERS, **({"Authorization": f"Bearer {token}"} if token else {})}
    body = {"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}}
    return client.post("/mcp", json=body, headers=headers)


def call(client: TestClient, token: str, tool: str, **arguments) -> dict:
    response = rpc(client, token, "tools/call", {"name": tool, "arguments": arguments})
    assert response.status_code == 200, response.text
    result = response.json()["result"]
    assert not result.get("isError"), result["content"]
    return result["structuredContent"]


@pytest.fixture
def people(login_client: TestClient, provider: FakeOidc) -> TestClient:
    """Ana and Bia signed in on the page once, each with a category of their own."""
    for username, category in (("ana", "Só da Ana"), ("bia", "Só da Bia")):
        sign_in_as(login_client, provider, username)
        response = login_client.put("/api/categories", json={"name": category})
        assert response.is_success, response.text
    login_client.cookies.clear()
    return login_client


@pytest.fixture(params=["development", "served"])
def http(request, engine: Engine, provider: FakeOidc, tmp_path) -> Iterator[TestClient]:
    if request.param == "served":
        (tmp_path / "index.html").write_text("a página")
        app = serve.create_served_app(tmp_path)
    else:
        app = create_app()
    with TestClient(app, PUBLIC_URL) as client:
        yield client


def test_without_a_token_it_says_where_to_sign_in(http):
    response = rpc(http, None, "tools/list")

    assert response.status_code == 401
    assert (
        f'resource_metadata="{PUBLIC_URL}{METADATA}"'
        in (response.headers["www-authenticate"])
    )


def test_the_metadata_names_pocket_id_and_this_server(http):
    response = http.get(METADATA, headers={"Accept": "text/html,*/*"})

    assert response.status_code == 200
    metadata = response.json()
    assert metadata["resource"] == RESOURCE
    assert metadata["authorization_servers"] == [ISSUER]


def test_each_person_gets_their_own(people, provider):
    ana = call(people, access_token(provider, "ana"), "list_names")["categories"]
    bia = call(people, access_token(provider, "bia"), "list_names")["categories"]

    assert "Só da Ana" in ana and "Só da Bia" not in ana
    assert "Só da Bia" in bia and "Só da Ana" not in bia


def test_what_an_agent_creates_is_of_who_it_is(people, provider):
    call(people, access_token(provider, "bia"), "create_category", name="Do agente")

    ana = call(people, access_token(provider, "ana"), "list_names")["categories"]
    assert "Do agente" not in ana


def test_the_cookie_of_the_page_is_not_a_token(people, provider):
    sign_in_as(people, provider, "ana")

    assert rpc(people, None, "tools/list").status_code == 401


@pytest.mark.parametrize(
    "claims",
    [
        {"aud": ["https://other.example.com/mcp"]},
        {"aud": CLIENT_ID},
        {"aud": [PUBLIC_URL]},
        {"aud": None},
        {"iss": "https://other.example.com"},
        {"exp": int(time.time()) - 600},
        {"exp": None},
        {"sub": None},
        # An application acting for itself is nobody.
        {"sub": "client-agent"},
        # Never signed in on the page.
        {"sub": "sub-caio"},
    ],
    ids=json.dumps,
)
def test_a_token_that_is_not_for_someone_here_is_refused(people, provider, claims):
    token = access_token(provider, **claims)

    assert rpc(people, token, "tools/list").status_code == 401


@pytest.mark.parametrize(
    "signing",
    [
        {"headers": {"kid": "k1"}},
        {"headers": {"kid": "k1", "typ": "JWT"}},
        {"headers": {"typ": "at+jwt"}},
        {"headers": {"kid": "other", "typ": "at+jwt"}},
        {"key": OTHER_KEY},
        {"key": "s" * 40, "algorithm": "HS256"},
    ],
    ids=["no-type", "id-token", "no-kid", "unknown-kid", "other-key", "shared-secret"],
)
def test_a_token_that_is_not_an_access_token_of_pocket_id_is_refused(
    people, provider, signing
):
    provider.signing = signing

    assert rpc(people, access_token(provider), "tools/list").status_code == 401


def test_something_that_is_not_a_token_is_refused(people):
    assert rpc(people, "nothing", "tools/list").status_code == 401


def test_pocket_id_being_down_refuses_and_does_not_break(people, provider):
    token = access_token(provider)
    with TestClient(create_app(), PUBLIC_URL) as restarted:
        provider.is_down = True

        assert rpc(restarted, token, "tools/list").status_code == 401


def test_an_agent_cannot_send_a_path_of_the_server(people, provider):
    token = access_token(provider)
    listed = rpc(people, token, "tools/list").json()["result"]["tools"]
    names = {tool["name"] for tool in listed}

    assert "list_transactions" in names
    assert not names & {"preview_statement", "import_statement"}
    refused = rpc(
        people,
        token,
        "tools/call",
        {"name": "preview_statement", "arguments": {"path": "/tmp/a.ofx"}},
    ).json()
    assert "error" in refused or refused["result"]["isError"]
    instructions = rpc(
        people,
        token,
        "initialize",
        {
            "protocolVersion": "2025-06-18",
            "capabilities": {},
            "clientInfo": {"name": "test", "version": "1"},
        },
    ).json()["result"]["instructions"]
    assert "preview_statement" not in instructions


def test_no_website_can_use_it_even_with_a_token(people, provider):
    response = people.post(
        "/mcp",
        json={"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}},
        headers={
            **HEADERS,
            "Authorization": f"Bearer {access_token(provider)}",
            "Origin": PUBLIC_URL,
        },
    )

    assert response.status_code == 403


def unknown_key_token(provider: FakeOidc) -> str:
    provider.signing = {"headers": {"kid": "other", "typ": "at+jwt"}}
    token = access_token(provider)
    provider.signing = {}
    return token


def test_keys_that_cannot_be_read_are_not_asked_for_every_time(people, provider):
    token = unknown_key_token(provider)
    rpc(people, access_token(provider), "tools/list")
    people.app.state.oidc.forget_keys()
    provider.is_down = True
    provider.requests.clear()

    for _ in range(3):
        assert rpc(people, token, "tools/list").status_code == 401

    assert len(provider.requests) == 1


def test_a_slow_pocket_id_does_not_delay_who_has_a_known_key(people, provider):
    """Anybody can send a token with a key that does not exist."""
    good, bad = access_token(provider), unknown_key_token(provider)
    assert rpc(people, good, "tools/list").status_code == 200
    people.app.state.oidc.forget_keys()
    provider.requests.clear()
    release = provider.hold()
    stranger = threading.Thread(target=rpc, args=(people, bad, "tools/list"))
    stranger.start()
    try:
        while not provider.requests:
            time.sleep(0.01)
        started = time.monotonic()
        assert rpc(people, good, "tools/list").status_code == 200
        assert time.monotonic() - started < 5
    finally:
        release.set()
        stranger.join()


def test_an_account_of_another_provider_is_not_this_one(people, provider, engine):
    with AccountSession(engine) as session, session.begin():
        add_user(session, issuer="https://other.example.com", subject="sub-caio")

    token = access_token(provider, "caio")

    assert rpc(people, token, "tools/list").status_code == 401


def test_only_a_few_tokens_are_checked_at_a_time(engine, monkeypatch):
    lock = threading.Lock()
    running: list[int] = [0]
    most: list[int] = [0]

    def slow(self, token):
        with lock:
            running[0] += 1
            most[0] = max(most[0], running[0])
        time.sleep(0.05)
        with lock:
            running[0] -= 1

    monkeypatch.setattr(PocketIdVerifier, "_verify", slow)
    config = AuthConfig(PUBLIC_URL, ISSUER, CLIENT_ID, "segredo")

    async def many():
        verifier = PocketIdVerifier(engine, Oidc(config), config)
        await asyncio.gather(*(verifier.verify_token("t") for _ in range(20)))

    asyncio.run(many())

    assert most[0] == MAX_REQUESTS


def test_an_unknown_well_known_address_is_not_the_page(http):
    response = http.get("/.well-known/nada", headers={"Accept": "text/html,*/*"})

    assert response.status_code == 404
