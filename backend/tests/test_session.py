"""Who uses the app, and whether they still get the welcome."""

from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text
from sqlalchemy.orm import Session

from app.database import current_user_id
from app.main import app
from app.users import add_user
from tests.ofx_files import make_ofx
from tests.test_transactions import LOCAL, buy, import_file

SESSION = "/api/session"
NEW = {
    "mode": "local",
    "name": None,
    "username": None,
    "is_onboarded": False,
    "offers_local_data": False,
}


@pytest.fixture
def client(engine: Engine) -> Iterator[TestClient]:
    with TestClient(app, LOCAL, raise_server_exceptions=False) as client:
        yield client
    app.dependency_overrides.clear()


def users(engine: Engine) -> list[tuple]:
    with engine.connect() as connection:
        query = "SELECT id, name, username, is_onboarded FROM users ORDER BY id"
        return [tuple(row) for row in connection.execute(text(query))]


def test_a_new_database_waits_for_the_welcome(client):
    response = client.get(SESSION)

    assert (response.status_code, response.json()) == (200, NEW)


def test_the_answers_are_stored_one_at_a_time(client):
    first = client.patch(SESSION, json={"name": "  Ana   Lima ", "username": " ana "})

    assert first.status_code == 200
    assert first.json() == {**NEW, "name": "Ana Lima", "username": "ana"}

    # What is not sent stays as it was.
    done = client.patch(SESSION, json={"is_onboarded": True})

    expected = {**first.json(), "is_onboarded": True}
    assert (done.status_code, done.json()) == (200, expected)
    assert client.get(SESSION).json() == expected


@pytest.mark.parametrize("empty", [None, "", "   "])
def test_an_answer_can_be_taken_back(client, empty):
    client.patch(SESSION, json={"name": "Ana", "username": "ana"})

    response = client.patch(SESSION, json={"name": empty, "username": empty})

    assert response.json() == NEW


@pytest.mark.parametrize(
    ("values", "code"),
    [
        ({"name": "a" * 51}, "invalid_name"),
        ({"name": "a\u200bb"}, "invalid_name"),
        ({"username": "a" * 51}, "invalid_username"),
        ({"username": "ana lima"}, "invalid_username"),
        ({"username": "ana\u200b"}, "invalid_username"),
        # One wrong field stores nothing of the other.
        ({"name": "Ana", "username": "ana lima"}, "invalid_username"),
        # The welcome does not come back.
        ({"is_onboarded": False}, "invalid_request"),
        ({"is_onboarded": None}, "invalid_request"),
        ({"issuer": "https://id.example.com"}, "invalid_request"),
        ({"id": 2}, "invalid_request"),
        ({"name": "Ana", "id": 2}, "invalid_request"),
        ({}, "invalid_request"),
    ],
)
def test_wrong_answers_change_nothing(client, engine, values, code):
    before = users(engine)

    response = client.patch(SESSION, json=values)

    assert (response.status_code, response.json()["code"]) == (422, code)
    assert users(engine) == before


def test_importing_does_not_end_the_welcome_by_itself(client):
    """The page only shows it while there is no statement."""
    import_file(client, make_ofx(buy("Loja")))

    assert client.get(SESSION).json() == NEW


def test_it_only_reaches_who_asks(client, engine):
    with Session(engine) as session, session.begin():
        bia = add_user(
            session, issuer="https://id.example.com", subject="b", name="Bia"
        ).id
    app.dependency_overrides[current_user_id] = lambda: bia
    assert client.get(SESSION).json()["name"] == "Bia"

    client.patch(SESSION, json={"is_onboarded": True})

    assert users(engine) == [(1, None, None, 0), (bia, "Bia", None, 1)]


def test_without_a_login_nothing_makes_another_user(client, engine):
    for method in ("POST", "PUT", "DELETE"):
        assert client.request(method, SESSION, json={"name": "Bia"}).status_code == 405
    client.patch(SESSION, json={"name": "Bia", "username": "bia"})
    client.patch(SESSION, json={"name": "Ana", "username": "ana"})

    assert users(engine) == [(1, "Ana", "ana", 0)]
