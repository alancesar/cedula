"""Two users in one database: nobody sees or changes what is the other's."""

import re
from collections.abc import Iterator
from datetime import date
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, delete, func, insert, select, text, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app import mcp_server
from app.database import UserSession, current_user_id
from app.editing import change_categories, change_tags
from app.errors import ApiError
from app.main import app
from app.models import (
    LOCAL_USER_ID,
    Base,
    Card,
    Category,
    Merchant,
    Owned,
    Statement,
    Tag,
    Transaction,
    User,
    transaction_tags,
)
from app.users import DEFAULT_CATEGORIES, add_user
from tests.ofx_files import make_ofx
from tests.test_mcp import Agent
from tests.test_transactions import (
    ADJUSTMENT,
    CLOUD,
    DECEMBER,
    IOF,
    JANUARY,
    LOCAL,
    PAYMENT,
    buy,
    import_file,
    january,
    put_category,
    refs,
    set_category,
    set_tags,
)

# The same file for both, so that every name, month and hash repeats.
STATEMENT = make_ofx(buy("Loja", fitid="shop"), CLOUD, IOF, PAYMENT, ADJUSTMENT)
OWNED = [Card, Category, Tag, Merchant, Statement]


@pytest.fixture
def ana() -> int:
    return LOCAL_USER_ID


@pytest.fixture
def bia(engine: Engine, ana: int) -> int:
    with Session(engine) as session, session.begin():
        user = add_user(
            session, issuer="https://id.example.com", subject="bia", username="bia"
        )
        return user.id


class Switch:
    """One client whose requests come from the chosen user."""

    def __init__(self, client: TestClient) -> None:
        self.client = client

    def __call__(self, user_id: int) -> TestClient:
        app.dependency_overrides[current_user_id] = lambda: user_id
        return self.client


@pytest.fixture
def act_as(engine: Engine) -> Iterator[Switch]:
    with TestClient(app, LOCAL, raise_server_exceptions=False) as client:
        yield Switch(client)
    app.dependency_overrides.clear()


def owned_rows(engine: Engine, user_id: int) -> dict[str, list]:
    """Everything of the user, read without the filter under test."""
    with engine.connect() as connection:
        rows = {
            model.__tablename__: connection.execute(
                select(model.__table__)
                .where(model.__table__.c.user_id == user_id)
                .order_by(model.__table__.c.id)
            ).all()
            for model in OWNED
        }
        statement_ids = [row.id for row in rows["statements"]]
        transactions = Transaction.__table__
        rows["transactions"] = connection.execute(
            select(transactions)
            .where(transactions.c.statement_id.in_(statement_ids))
            .order_by(transactions.c.id)
        ).all()
        rows["transaction_tags"] = connection.execute(
            select(transaction_tags)
            .where(
                transaction_tags.c.transaction_id.in_(
                    [row.id for row in rows["transactions"]]
                )
            )
            .order_by(*transaction_tags.c)
        ).all()
        return rows


def answers(client: TestClient) -> dict[str, object]:
    """What every address that reads gives."""
    paths = [
        "/api/statements",
        "/api/transactions",
        "/api/merchants",
        "/api/tags",
        "/api/categories",
        "/api/categories/summary",
        "/api/analysis",
        "/api/analysis/filters",
        "/api/analytics",
        "/api/analytics/filters",
        "/api/session",
    ]
    return {path: client.get(path).json() for path in paths}


@pytest.fixture
def both(act_as: Switch, ana: int, bia: int) -> Switch:
    """Both imported the same file, and only Bia organized hers."""
    import_file(act_as(ana), STATEMENT)
    client = act_as(bia)
    import_file(client, STATEMENT)
    set_category(client, refs(client, "Loja"), "Pets")
    set_tags(client, refs(client, "Loja"), ["viagem"])
    return act_as


def test_every_owned_table_is_in_these_tests():
    mapped = {mapper.class_ for mapper in Base.registry.mappers}

    assert {model for model in mapped if issubclass(model, Owned)} == set(OWNED)


def test_every_reading_address_is_in_these_tests(both, ana):
    reading = {path for path, ways in app.openapi()["paths"].items() if "get" in ways}

    assert reading == {*answers(both(ana)), "/api/health"}


# What a new user gets


def test_a_new_user_starts_like_the_first_one(engine, ana, bia):
    """The migration made the first one's, and it cannot import this list."""

    def start(user_id: int):
        with UserSession(engine, user_id) as session:
            return (
                session.scalars(select(Card.name)).all(),
                session.execute(
                    select(Category.name, Category.system_key).order_by(Category.id)
                ).all(),
            )

    assert start(bia) == start(ana)
    assert start(bia)[1] == list(DEFAULT_CATEGORIES)


def test_a_new_user_sees_nothing_of_the_others(act_as, ana, bia):
    import_file(act_as(ana), STATEMENT)

    seen = answers(act_as(bia))

    assert seen["/api/statements"] == []
    assert seen["/api/transactions"]["transactions"] == []
    assert seen["/api/merchants"] == []
    assert seen["/api/tags"] == []
    assert seen["/api/categories/summary"]["month"] is None
    assert seen["/api/analytics"]["period"] is None
    assert seen["/api/analytics/filters"] == {
        "merchants": [],
        "categories": [],
        "tags": [],
    }


# Reading and importing


def test_both_can_import_the_same_file_in_the_same_month(both, engine, ana, bia):
    counts = {
        user_id: {name: len(rows) for name, rows in owned_rows(engine, user_id).items()}
        for user_id in (ana, bia)
    }

    assert counts[ana]["statements"] == counts[bia]["statements"] == 1
    assert counts[ana]["transactions"] == counts[bia]["transactions"] == 5
    assert counts[ana]["merchants"] == counts[bia]["merchants"]


def test_totals_and_names_are_only_ones_own(both, ana, bia):
    mine, hers = answers(both(ana)), answers(both(bia))

    for seen in (mine, hers):
        [statement] = seen["/api/statements"]
        assert statement["transaction_count"] == 5
        assert statement["total_cents"] == 1000 + 2000 + 35 - 500
    assert mine["/api/tags"] == []
    assert hers["/api/tags"] == [{"name": "viagem"}]

    def pets(seen):
        return next(
            each
            for each in seen["/api/categories/summary"]["categories"]
            if each["name"] == "Pets"
        )

    assert (pets(mine)["transaction_count"], pets(mine)["merchant_count"]) == (0, 0)
    assert (pets(hers)["transaction_count"], pets(hers)["merchant_count"]) == (1, 1)


def test_the_merchants_memory_is_ones_own(both, ana, bia):
    later = january(buy("Loja", fitid="new", day="20261220"))

    for user_id, category in ((ana, None), (bia, "Pets")):
        client = both(user_id)
        import_file(client, later, JANUARY)
        [found] = client.get("/api/transactions", params={"month": JANUARY}).json()[
            "transactions"
        ]
        assert found["category"] == category


def test_an_installment_does_not_inherit_from_another_user(act_as, ana, bia):
    client = act_as(bia)
    import_file(client, make_ofx(buy("Sofá - Parcela 1/2", fitid="sofa")))
    set_category(client, refs(client, "Sofá - Parcela 1/2"), "Moradia e casa")
    client = act_as(ana)

    import_file(client, january(buy("Sofá - Parcela 2/2", fitid="sofa")), JANUARY)

    [found] = client.get("/api/transactions").json()["transactions"]
    assert found["category"] is None


# Changing: each one runs as Ana and must leave Bia's rows as they were


def replace_statement(client: TestClient) -> None:
    import_file(client, make_ofx(buy("Outra")), replace=True)


def categorize(client: TestClient) -> None:
    set_category(client, refs(client, "Loja", "Cloud"), "Mercado")


def uncategorize(client: TestClient) -> None:
    set_category(client, refs(client, "Loja", "Cloud"), "Mercado")
    set_category(client, refs(client, "Loja"), None)


def tag(client: TestClient) -> None:
    # The same tag with another spelling, which would rename an unused one.
    set_tags(client, refs(client, "Loja"), ["Viagem", "nova"])


def untag(client: TestClient) -> None:
    set_tags(client, refs(client, "Loja"), ["viagem"])
    set_tags(client, refs(client, "Loja"), remove=["viagem"])


def rename_category(client: TestClient) -> None:
    change = {"name": "Pets", "new_name": "Bichos"}
    assert client.patch("/api/categories", json=change).status_code == 200


def create_category(client: TestClient) -> None:
    assert client.put("/api/categories", json={"name": "Nova"}).status_code == 201


def remove_category(client: TestClient) -> None:
    # Hers has one of each: these are the numbers of Ana's.
    counts = {"name": "Pets", "transaction_count": 0, "merchant_count": 0}
    assert client.delete("/api/categories", params=counts).status_code == 200


@pytest.mark.parametrize(
    "change",
    [
        replace_statement,
        categorize,
        uncategorize,
        tag,
        untag,
        rename_category,
        create_category,
        remove_category,
    ],
)
def test_a_change_never_reaches_the_other_user(both, engine, ana, bia, change):
    hers, mine = owned_rows(engine, bia), owned_rows(engine, ana)
    seen = answers(both(bia))

    change(both(ana))

    assert owned_rows(engine, bia) == hers
    assert answers(both(bia)) == seen
    assert owned_rows(engine, ana) != mine


def test_the_ref_of_another_users_line_is_refused(act_as, engine, ana, bia):
    client = act_as(bia)
    import_file(client, make_ofx(buy("Só dela")))
    chosen = refs(client, "Só dela")
    before = owned_rows(engine, bia)

    response = put_category(act_as(ana), chosen, "Pets")

    assert (response.status_code, response.json()["code"]) == (
        409,
        "stale_transactions",
    )
    assert owned_rows(engine, bia) == before


def test_the_names_of_another_user_do_not_exist(act_as, ana, bia):
    client = act_as(bia)
    import_file(client, make_ofx(buy("Só dela")))
    set_tags(client, refs(client, "Só dela"), ["segredo"])
    assert client.put("/api/categories", json={"name": "Dela"}).status_code == 201
    client = act_as(ana)

    for params in (
        {"merchant": "Só dela"},
        {"tag": "segredo"},
        {"category": "Dela"},
        {"month": DECEMBER},
    ):
        response = client.get("/api/transactions", params=params)
        assert response.status_code == 404, params


# The two writes that the filter of UserSession does not cover by itself


def test_edits_only_load_ones_own_lines(both, engine, ana, bia):
    chosen = refs(both(bia), "Loja")
    hers = owned_rows(engine, bia)

    with UserSession(engine, ana) as session, session.begin():
        change_categories(session, [(chosen, "Mercado")])
    with UserSession(engine, ana) as session, session.begin():
        change_tags(session, chosen, ["viagem"], [])

    # Both files are the same, so the ref means the line of who asks.
    assert owned_rows(engine, bia) == hers
    with UserSession(engine, ana) as session:
        mercado = select(Category.id).where(Category.name == "Mercado")
        query = select(func.count()).where(Transaction.category_id.in_(mercado))
        assert session.scalars(query.select_from(Transaction)).one() == 1


# UserSession


@pytest.mark.parametrize("model", [*OWNED, Transaction])
def test_get_does_not_find_what_is_anothers(both, engine, ana, bia, model):
    [first, *_] = owned_rows(engine, bia)[model.__tablename__]

    with UserSession(engine, ana) as session:
        assert session.get(model, first.id) is None
    with UserSession(engine, bia) as session:
        assert session.get(model, first.id) is not None


@pytest.mark.parametrize("model", [*OWNED, Transaction])
def test_updates_and_deletes_do_not_reach_what_is_anothers(
    both, engine, ana, bia, model
):
    hers = owned_rows(engine, bia)
    ids = [row.id for row in hers[model.__tablename__]]
    options = {"synchronize_session": False}
    assert ids

    for change in (update(model).values(id=model.id + 1000), delete(model)):
        with UserSession(engine, ana) as session, session.begin():
            done = session.execute(
                change.where(model.id.in_(ids)), execution_options=options
            )
            assert done.rowcount == 0

    assert owned_rows(engine, bia) == hers


def test_new_rows_belong_to_the_user_of_the_session(engine, bia):
    with UserSession(engine, bia) as session, session.begin():
        session.add(Tag(name="nova"))

    assert [row.name for row in owned_rows(engine, bia)["tags"]] == ["nova"]


def test_a_row_of_another_user_cannot_be_added(engine, ana, bia):
    with UserSession(engine, ana) as session:
        session.add(Tag(name="nova", user_id=bia))
        with pytest.raises(ValueError, match="another user"):
            session.flush()


def test_a_row_without_a_user_is_refused_by_the_database(engine):
    with engine.connect() as connection:
        with pytest.raises(IntegrityError, match="tags.user_id"):
            connection.execute(insert(Tag.__table__).values(name="nova"))


@pytest.mark.parametrize(
    ("values", "constraint"),
    [
        ({"issuer": "https://id.example.com"}, "ck_users_identity"),
        ({"subject": "x"}, "ck_users_identity"),
        ({}, "ck_users_reachable"),
    ],
)
def test_an_account_has_a_whole_identity(engine, values, constraint):
    with Session(engine) as session:
        session.add(User(is_onboarded=False, **values))
        with pytest.raises(IntegrityError, match=constraint):
            session.flush()


def test_the_same_identity_is_one_user(engine, bia):
    with Session(engine) as session, session.begin():
        # Each provider numbers its own people.
        add_user(session, issuer="https://other.example.com", subject="bia")
    with Session(engine) as session:
        with pytest.raises(IntegrityError, match="users.issuer, users.subject"):
            add_user(session, issuer="https://id.example.com", subject="bia")


def test_a_statement_is_on_a_card_of_its_user(both, engine, ana, bia):
    [card] = owned_rows(engine, ana)["cards"]
    change = update(Statement.__table__).where(Statement.__table__.c.user_id == bia)

    with engine.connect() as connection:
        with pytest.raises(IntegrityError, match="FOREIGN KEY"):
            # In a month that the card has free.
            connection.execute(change.values(card_id=card.id, month=date(2027, 3, 1)))


def test_a_user_with_statements_cannot_be_deleted(both, engine, bia):
    with engine.connect() as connection:
        with pytest.raises(IntegrityError, match="FOREIGN KEY"):
            connection.execute(text("DELETE FROM users WHERE id = :id"), {"id": bia})


# The app


def test_the_app_only_opens_sessions_of_a_user():
    """`Session(` has no filter: only what manages the users can open one."""
    folder = Path(mcp_server.__file__).parent
    found = {
        path.name
        for path in folder.glob("*.py")
        if re.search(r"\bSession\(", path.read_text())
    }

    assert found == set()


def test_only_the_login_opens_sessions_without_a_user():
    """`AccountSession` has no filter either."""
    folder = Path(mcp_server.__file__).parent
    found = {
        path.name
        for path in folder.glob("*.py")
        # Not where the class is defined.
        if re.search(r"(?<!class )\bAccountSession\(", path.read_text())
    }

    assert found == {"adopt.py", "linking.py", "users.py"}


def test_without_login_everything_is_the_local_users(act_as, engine, ana, bia):
    app.dependency_overrides.clear()
    import_file(act_as.client, STATEMENT)

    assert len(owned_rows(engine, ana)["statements"]) == 1
    assert owned_rows(engine, bia)["statements"] == []


def test_agents_only_see_the_local_user(both, engine, ana, bia):
    agent = Agent(engine)
    hers = owned_rows(engine, bia)

    assert agent("list_names")["tags"] == []
    [loja] = agent("list_transactions", search="Loja")["transactions"]
    assert loja["category"] is None
    agent("set_categories", changes=[{"refs": [loja["ref"]], "category": "Mercado"}])
    agent("edit_tags", refs=[loja["ref"]], add=["casa"])
    agent("rename_category", name="Pets", new_name="Bichos")

    assert owned_rows(engine, bia) == hers
    with UserSession(engine, ana) as session:
        assert session.scalars(select(Tag.name)).all() == ["casa"]


def test_refused_edits_say_nothing_about_the_other_user(act_as, engine, ana, bia):
    with UserSession(engine, bia) as session, session.begin():
        session.add(Tag(name="segredo"))
    import_file(act_as(ana), STATEMENT)
    chosen = refs(act_as(ana), "Loja")

    with UserSession(engine, ana) as session, session.begin():
        with pytest.raises(ApiError) as refused:
            change_tags(session, chosen, [], ["segredo"])

    assert refused.value.code == "unknown_tag"
