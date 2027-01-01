"""Giving the data of the app without a login to who signs in."""

import io
import threading
from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text
from sqlalchemy.orm import Session

from app import adopt
from app.errors import ApiError
from app.linking import link_local_data
from app.main import app as local_app
from app.models import LOCAL_USER_ID
from app.users import add_user
from tests.fake_oidc import ENVIRONMENT, ISSUER, sign_in, sign_in_as
from tests.ofx_files import make_ofx
from tests.test_transactions import buy, import_file

LINK = "/api/auth/local-data"
LOCAL = "http://127.0.0.1:8000"


@pytest.fixture
def local_data(engine: Engine) -> None:
    """What who used the app without a login left."""
    with TestClient(local_app, LOCAL) as client:
        client.patch("/api/session", json={"name": "Aninha", "username": "Ana"})
        import_file(client, make_ofx(buy("Loja")))
        client.put("/api/categories", json={"name": "Hortas"})


@pytest.fixture
def client(local_data, login_client: TestClient) -> TestClient:
    return login_client


def rows(engine: Engine, without: tuple[str, ...] = ()) -> dict[str, list[tuple]]:
    tables = (
        "users cards categories tags merchants statements transactions "
        "transaction_tags sessions"
    )
    with engine.connect() as connection:
        return {
            table: sorted(
                map(tuple, connection.execute(text(f"SELECT * FROM {table}"))), key=repr
            )
            for table in tables.split()
            if table not in without
        }


def session_of(client: TestClient) -> dict:
    return client.get("/api/session").json()


def code(response) -> tuple[int, str]:
    return response.status_code, response.json()["code"]


def test_who_has_the_same_username_gets_the_data(client, provider, engine):
    before = rows(engine, without=("users", "sessions"))
    sign_in(client, provider)
    assert session_of(client)["offers_local_data"] is True
    assert client.get("/api/statements").json() == []

    response = client.put(LINK)

    assert response.status_code == 200
    assert response.json() == session_of(client)
    assert response.json()["offers_local_data"] is False
    assert response.json()["name"] == "Ana"
    assert len(client.get("/api/statements").json()) == 1
    # Nothing moved: the local user got the identity, and the empty account is gone.
    assert rows(engine, without=("users", "sessions")) == before
    [[user_id, *_]] = rows(engine)["users"]
    assert user_id == LOCAL_USER_ID


def test_it_is_still_theirs_at_the_next_login(client, provider, engine):
    sign_in(client, provider)
    client.put(LINK)
    client.cookies.clear()
    # Only the identity counts from now on.
    provider.person |= {"preferred_username": "outra", "name": "Outra"}

    sign_in(client, provider)

    assert len(client.get("/api/statements").json()) == 1
    assert session_of(client)["username"] == "outra"
    assert len(rows(engine)["users"]) == 1


def test_without_the_login_the_data_is_the_same(client, provider, engine):
    sign_in(client, provider)
    client.put(LINK)
    import_file(client, make_ofx(buy("Feira")), "2027-01")

    with TestClient(local_app, LOCAL) as local:
        assert len(local.get("/api/statements").json()) == 2
        assert session_of(local)["mode"] == "local"


def test_another_username_gets_nothing(client, provider, engine):
    sign_in_as(client, provider, "bia")
    before = rows(engine)

    assert session_of(client)["offers_local_data"] is False
    assert code(client.put(LINK)) == (409, "other_username")
    assert rows(engine) == before


@pytest.mark.parametrize("username", [None, ""])
def test_who_gave_no_username_offers_nothing(login_client, provider, username):
    client = login_client
    with TestClient(local_app, LOCAL) as local:
        import_file(local, make_ofx(buy("Loja")))
    provider.person = {"sub": "sub-x", "preferred_username": username}
    sign_in(client, provider)

    assert session_of(client)["offers_local_data"] is False
    assert code(client.put(LINK)) == (409, "other_username")


def test_it_is_given_only_once(client, provider, engine):
    sign_in(client, provider)
    client.put(LINK)
    assert code(client.put(LINK)) == (409, "already_linked")
    # Somebody else who now has that username.
    client.cookies.clear()
    provider.person = {"sub": "sub-x", "preferred_username": "ana", "name": "X"}
    sign_in(client, provider)
    before = rows(engine)

    assert session_of(client)["offers_local_data"] is False
    assert code(client.put(LINK)) == (409, "data_has_owner")
    assert rows(engine) == before


def test_many_yeses_at_once_are_one(client, provider, engine):
    before = rows(engine, without=("users", "sessions"))
    sign_in(client, provider)
    user_id = rows(engine)["users"][-1][0]
    gate = threading.Barrier(6)

    def say_yes(_) -> str:
        gate.wait()
        try:
            link_local_data(engine, user_id)
        except ApiError as error:
            return error.code
        return "linked"

    with ThreadPoolExecutor(6) as pool:
        answers = sorted(pool.map(say_yes, range(6)))

    assert answers == ["already_linked"] * 5 + ["linked"]
    assert rows(engine, without=("users", "sessions")) == before


def test_two_accounts_with_statements_are_never_joined(client, provider, engine):
    sign_in(client, provider)
    import_file(client, make_ofx(buy("Feira")))
    before = rows(engine)

    assert session_of(client)["offers_local_data"] is False
    assert code(client.put(LINK)) == (409, "account_has_statements")
    assert rows(engine) == before


def test_other_sites_cannot_link(client, provider, engine):
    sign_in(client, provider)
    before = rows(engine)

    response = client.put(LINK, headers={"Origin": "https://other.example.com"})

    assert code(response) == (403, "wrong_origin")
    assert rows(engine) == before


def test_what_the_empty_account_had_goes_with_it(client, provider, engine):
    sign_in(client, provider)
    client.put("/api/categories", json={"name": "Só da conta nova"})
    sign_in(client, provider)

    assert client.put(LINK).status_code == 200

    assert "Hortas" in str(rows(engine)["categories"])
    assert "Só da conta nova" not in str(rows(engine)["categories"])


# The command


def answer(monkeypatch: pytest.MonkeyPatch, text: str) -> None:
    monkeypatch.setattr("sys.stdin", io.StringIO(text))


def test_the_command_links_whoever_the_owner_says(
    client,
    provider,
    engine,
    monkeypatch,
    capsys,
):
    before = rows(engine, without=("users", "sessions"))
    sign_in_as(client, provider, "bia")
    answer(monkeypatch, "sim\n")

    assert adopt.main(["BIA"]) == 0

    assert "1 fatura" in capsys.readouterr().out
    assert rows(engine, without=("users", "sessions")) == before
    assert len(client.get("/api/statements").json()) == 1
    assert session_of(client)["username"] == "bia"


@pytest.mark.parametrize("text", ["", "\n", "s\n", "não\n"])
def test_the_command_does_nothing_without_a_yes(
    client,
    provider,
    engine,
    monkeypatch,
    text,
):
    sign_in_as(client, provider, "bia")
    before = rows(engine)
    answer(monkeypatch, text)

    assert adopt.main(["bia"]) == 1
    assert rows(engine) == before


@pytest.mark.parametrize("arguments", [[], [""], ["ana", "bia"]])
def test_the_command_needs_one_name(engine, arguments, capsys):
    assert adopt.main(arguments) == 1
    assert "make adopt NAME=" in capsys.readouterr().err


def test_the_command_refuses_who_never_signed_in(client, engine, capsys):
    before = rows(engine)

    assert adopt.main(["ana"]) == 1

    assert "ainda não entrou" in capsys.readouterr().err
    assert rows(engine) == before


def test_the_command_refuses_what_the_page_refuses(
    client,
    provider,
    engine,
    monkeypatch,
    capsys,
):
    sign_in_as(client, provider, "bia")
    import_file(client, make_ofx(buy("Feira")))
    answer(monkeypatch, "sim\n")
    before = rows(engine)

    assert adopt.main(["bia"]) == 1

    written = capsys.readouterr()
    assert "já tem faturas" in written.err
    # It does not ask first and refuse later.
    assert written.out == ""
    assert rows(engine) == before


def test_the_command_does_not_guess_between_two(provider, engine, capsys):
    with Session(engine) as session, session.begin():
        for subject in ("x", "y"):
            add_user(session, issuer=ISSUER, subject=subject, username="bia")

    assert adopt.main(["bia"]) == 1
    assert "mais de uma conta" in capsys.readouterr().err


def test_the_command_only_sees_who_can_still_sign_in(provider, engine, capsys):
    """An account of another provider could never open the data again."""
    with Session(engine) as session, session.begin():
        add_user(session, issuer="https://old.example.com", subject="x", username="bia")
    before = rows(engine)

    assert adopt.main(["bia"]) == 1
    assert "ainda não entrou" in capsys.readouterr().err
    assert rows(engine) == before


@pytest.mark.parametrize("name", ["CEDULA_OIDC_ISSUER", None])
def test_the_command_needs_the_same_login_as_the_server(
    provider, engine, monkeypatch, capsys, name
):
    for each in [name] if name else ENVIRONMENT:
        monkeypatch.delenv(each)

    assert adopt.main(["bia"]) == 1
    assert "mesmas variáveis" in capsys.readouterr().err


def test_the_command_says_when_the_database_is_not_ready(
    provider, temporary_database_url, capsys
):
    assert adopt.main(["bia"]) == 1
    assert "make migrate" in capsys.readouterr().err
