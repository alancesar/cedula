from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text

from app.main import app
from tests.ofx_files import make_ofx
from tests.test_transactions import (
    ADJUSTMENT,
    CLOUD,
    DECEMBER,
    INVALID,
    IOF,
    IOF_REFUND,
    JANUARY,
    LOCAL,
    LONE_IOF,
    PAYMENT,
    UNKNOWN_CATEGORY,
    assert_error,
    buy,
    categories,
    do_not_wait_for_the_lock,
    dump,
    import_file,
    january,
    listing,
    refs,
    remembered,
    run,
    set_category,
    set_tags,
    together,
)

CATEGORIES = "/api/categories"
SUMMARY = "/api/categories/summary"

INVALID_NAME = (
    422,
    "invalid_category",
    "O nome deve ter de 1 a 50 caracteres, sem caracteres invisíveis.",
)
RESERVED = (
    422,
    "reserved_category",
    "“Sem categoria” indica a falta de uma categoria. Escolha outro nome.",
)
SYSTEM = (
    409,
    "system_category",
    "O aplicativo usa esta categoria nos ajustes a crédito. "
    "Ela pode ser renomeada, mas não removida.",
)
CHANGED = (
    409,
    "category_changed",
    "Os lançamentos ou estabelecimentos desta categoria mudaram. Confira de novo.",
)


def exists(name: str) -> tuple[int, str, str]:
    return 409, "category_exists", f"Já existe a categoria “{name}”."


@pytest.fixture
def client(engine: Engine) -> Iterator[TestClient]:
    with TestClient(app, LOCAL, raise_server_exceptions=False) as client:
        yield client


@pytest.fixture
def used(client) -> TestClient:
    """Two statements, with Pets in both and in the merchants' memory."""
    import_file(
        client,
        make_ofx(buy("A"), CLOUD, IOF, IOF_REFUND, buy("B", "-7.00"), PAYMENT),
    )
    set_category(client, refs(client, "A", "Cloud"), "Pets")
    set_category(client, refs(client, "B"), "Outros")
    set_tags(client, refs(client, "A"), ["fica"])
    import_file(
        client,
        january(buy("A", "-30.00", "a2", "20261225"), ADJUSTMENT, LONE_IOF),
        JANUARY,
    )
    return client


def names(client) -> list[str]:
    return [each["name"] for each in client.get(CATEGORIES).json()]


def summary(client) -> dict:
    response = client.get(SUMMARY)
    assert response.status_code == 200, response.text
    return response.json()


def row(client, name: str) -> dict:
    [found] = [each for each in summary(client)["categories"] if each["name"] == name]
    return found


def create(client, name: str):
    return client.put(CATEGORIES, json={"name": name})


def rename(client, name: str, new_name: str):
    return client.patch(CATEGORIES, json={"name": name, "new_name": new_name})


def remove(client, name: str, transactions: int = 0, merchants: int = 0):
    return client.delete(
        CATEGORIES,
        params={
            "name": name,
            "transaction_count": transactions,
            "merchant_count": merchants,
        },
    )


# Summary


def test_a_row_has_exactly_what_the_contract_says(used):
    result = summary(used)

    assert result.keys() == {"month", "categories"}
    assert result["month"] == JANUARY
    # December has the purchase A, and Cloud with its IOF and refund.
    assert row(used, "Pets") == {
        "name": "Pets",
        "is_system": False,
        "merchant_count": 2,
        "transaction_count": 5,
        "month_count": 1,
        "month_total_cents": 3000,
    }
    assert row(used, "Outros") == {
        "name": "Outros",
        "is_system": False,
        "merchant_count": 1,
        "transaction_count": 1,
        "month_count": 0,
        "month_total_cents": 0,
    }
    assert row(used, "Ajustes") == {
        "name": "Ajustes",
        "is_system": True,
        "merchant_count": 0,
        "transaction_count": 1,
        "month_count": 1,
        "month_total_cents": -500,
    }


def test_month_numbers_equal_the_statement_screen(client, engine):
    refund = buy("Loja", "4.00", "refund")
    import_file(client, make_ofx(buy("Antiga", "-99.00")))
    set_category(client, refs(client, "Antiga"), "Lazer e viagem")
    import_file(
        client,
        january(
            buy("Loja", "-50.00", "l1", "20261220"),
            refund,
            CLOUD,
            IOF,
            IOF_REFUND,
            ADJUSTMENT,
            PAYMENT,
            LONE_IOF,
            buy("Livre", "-1.00", "free"),
        ),
        JANUARY,
    )
    month = {"month": JANUARY}
    set_category(client, refs(client, "Loja", **month), "Mercado")
    run(
        engine,
        "UPDATE transactions SET category_id = "
        "(SELECT id FROM categories WHERE name = 'Mercado') "
        "WHERE description = 'Loja'",
    )
    set_category(client, refs(client, "Cloud", **month), "Pets")
    # The IOF in another category than its purchase: each counts in its own.
    run(
        engine,
        "UPDATE transactions SET category_id = "
        "(SELECT id FROM categories WHERE name = 'Outros') WHERE type = 'iof' "
        "AND iof_source_id IS NOT NULL",
    )

    rows = summary(client)["categories"]

    assert len(rows) == 13
    for each in rows:
        shown = listing(client, category=each["name"], **month)
        assert (each["month_count"], each["month_total_cents"]) == (
            shown["matched_count"],
            shown["total_cents"],
        ), each["name"]
    by_name = {each["name"]: each["month_total_cents"] for each in rows}
    assert (by_name["Mercado"], by_name["Pets"], by_name["Outros"]) == (4600, 1965, 35)
    uncategorized = listing(client, uncategorized=True, **month)["total_cents"]
    assert (
        sum(by_name.values()) + uncategorized == listing(client, **month)["total_cents"]
    )


def test_order_is_total_then_name_with_adjustments_last(client):
    import_file(
        client,
        make_ofx(
            buy("A", "-10.00", "a"),
            buy("B", "-80.00", "b"),
            buy("C", "3.00", "c"),
            ADJUSTMENT,
        ),
    )
    for merchant, category in (("A", "Pets"), ("B", "Vestuário"), ("C", "Educação")):
        set_category(client, refs(client, merchant), category)
    # Alphabetically first, and still last: it is not found by its name.
    assert rename(client, "Ajustes", "Abatimentos").status_code == 200
    assert create(client, "água").status_code == 201

    found = [each["name"] for each in summary(client)["categories"]]

    assert found[:2] == ["Vestuário", "Pets"]
    assert found[2:5] == ["água", "Alimentação", "Assinaturas e software"]
    # A refund alone is below zero.
    assert found[-2:] == ["Educação", "Abatimentos"]


def test_without_statements_there_is_no_month(client):
    result = summary(client)

    assert result["month"] is None
    assert len(result["categories"]) == 13
    assert result["categories"][-1]["name"] == "Ajustes"
    assert {each["month_count"] for each in result["categories"]} == {0}


def test_the_list_for_the_menus_keeps_its_answer_and_order(client):
    assert client.get(CATEGORIES).json() == [
        {"name": name}
        for name in (
            "Ajustes",
            "Alimentação",
            "Assinaturas e software",
            "Educação",
            "Lazer e viagem",
            "Mercado",
            "Moradia e casa",
            "Outros",
            "Pets",
            "Presentes",
            "Saúde e beleza",
            "Transporte",
            "Vestuário",
        )
    ]


# Creating and renaming


def test_a_created_category_can_be_used(client):
    response = create(client, "  Casa/Praia   2027 ")

    assert (response.status_code, response.json()) == (201, {"name": "Casa/Praia 2027"})
    assert "Casa/Praia 2027" in names(client)
    import_file(client, make_ofx(buy("A")))
    set_category(client, refs(client, "A"), "Casa/Praia 2027")
    assert categories(client) == {"A": "Casa/Praia 2027"}


REPEATED = [
    ("Mercado", "Mercado"),
    ("mERCADO", "Mercado"),
    ("  Saúde   e beleza ", "Saúde e beleza"),
    ("Educac\u0327a\u0303o", "Educação"),
    ("ajustes", "Ajustes"),
]


@pytest.mark.parametrize(("name", "stored"), REPEATED)
def test_repeated_names_are_refused(client, engine, name, stored):
    before = dump(engine)

    assert_error(create(client, name), exists(stored))
    assert_error(rename(client, "Pets", name), exists(stored))

    assert dump(engine) == before


def test_accents_make_another_name(client):
    assert create(client, "Saude e beleza").status_code == 201
    assert rename(client, "Pets", "Educacao").status_code == 200


@pytest.mark.parametrize(
    ("name", "expected"),
    [
        ("", INVALID_NAME),
        ("   ", INVALID_NAME),
        ("a" * 51, INVALID_NAME),
        ("a\u200bb", INVALID_NAME),
        ("a\x00b", INVALID_NAME),
        ("Sem categoria", RESERVED),
        (" sem  CATEGORIA ", RESERVED),
    ],
)
def test_names_that_do_not_serve_are_refused(client, engine, name, expected):
    before = dump(engine)

    assert_error(create(client, name), expected)
    assert_error(rename(client, "Pets", name), expected)
    assert_error(rename(client, "Ajustes", name), expected)

    assert dump(engine) == before


def test_the_longest_name_is_accepted(client):
    assert create(client, "é" * 50).status_code == 201


def test_renaming_changes_only_the_name(used, engine):
    before = dump(engine)

    response = rename(used, "Pets", " Bichos  de casa ")

    assert (response.status_code, response.json()) == (200, {"name": "Bichos de casa"})
    after = dump(engine)
    assert after.pop("categories") != before.pop("categories")
    assert after == before
    assert categories(used, month=DECEMBER)["Cloud"] == "Bichos de casa"
    assert remembered(engine)["A"] == "Bichos de casa"


def test_the_case_of_its_own_name_can_change(client):
    assert rename(client, "Pets", "PETS").json() == {"name": "PETS"}
    assert rename(client, "PETS", "PETS").json() == {"name": "PETS"}
    assert "PETS" in names(client)


def test_a_category_that_does_not_exist_is_not_changed(client, engine):
    before = dump(engine)

    assert_error(rename(client, "Nada", "Tudo"), UNKNOWN_CATEGORY)
    # The name must be the stored one: it is what the user saw.
    assert_error(rename(client, "pets", "Tudo"), UNKNOWN_CATEGORY)
    assert_error(remove(client, "Nada"), UNKNOWN_CATEGORY)
    assert_error(
        client.patch(
            CATEGORIES,
            content=b'{"name": "\\ud800", "new_name": "Tudo"}',
            headers={"Content-Type": "application/json"},
        ),
        UNKNOWN_CATEGORY,
    )

    assert dump(engine) == before


# D2: Ajustes


def test_renamed_adjustments_still_get_the_next_imports(client):
    assert rename(client, "Ajustes", "Créditos").status_code == 200
    # Its old name is free, and is an ordinary category.
    assert create(client, "Ajustes").status_code == 201

    import_file(client, make_ofx(ADJUSTMENT))

    assert categories(client) == {"Ajuste a crédito": "Créditos"}
    assert row(client, "Créditos")["is_system"] is True
    assert row(client, "Ajustes")["is_system"] is False
    assert remove(client, "Ajustes").status_code == 200


def test_adjustments_cannot_be_removed_whatever_the_name(client, engine):
    import_file(client, make_ofx(ADJUSTMENT))
    assert_error(remove(client, "Ajustes", 1), SYSTEM)
    rename(client, "Ajustes", "Créditos")
    before = dump(engine)

    assert_error(remove(client, "Créditos", 1), SYSTEM)

    assert dump(engine) == before


# D1: removing


def test_removing_clears_transactions_and_memory_and_nothing_else(used, engine):
    def others() -> dict[str, list]:
        with engine.connect() as connection:
            return {
                name: connection.execute(text(query)).all()
                for name, query in {
                    "categories": "SELECT * FROM categories WHERE name != 'Pets'",
                    "merchants": "SELECT id, name FROM merchants",
                    "remembered": "SELECT * FROM merchants WHERE name = 'B'",
                    "transactions": "SELECT id, statement_id, merchant_id, "
                    "iof_source_id, fitid, posted_on, description, amount_cents, "
                    "type, installment_number, installment_count FROM transactions",
                    "statements": "SELECT * FROM statements",
                    "tags": "SELECT * FROM tags",
                    "links": "SELECT * FROM transaction_tags",
                }.items()
            }

    before = others()
    totals = [each["total_cents"] for each in used.get("/api/statements").json()]

    response = remove(used, "Pets", 5, 2)

    assert response.status_code == 200, response.text
    assert response.json() == {"transaction_count": 5, "merchant_count": 2}
    assert "Pets" not in names(used)
    assert categories(used, month=DECEMBER) == {
        "A": None,
        "Cloud": None,
        'IOF de "Cloud"': None,
        "IOF de compra de Cloud": None,
        "B": "Outros",
        "Pagamento recebido": None,
    }
    assert categories(used, month=JANUARY) == {
        "A": None,
        "Ajuste a crédito": "Ajustes",
        'IOF de "Ninguém"': None,
    }
    assert remembered(engine) == {"A": None, "Cloud": None, "B": "Outros"}
    assert others() == before
    after = used.get("/api/statements").json()
    assert [each["total_cents"] for each in after] == totals


def test_a_removed_category_does_not_come_back(used):
    assert remove(used, "Pets", 5, 2).status_code == 200
    # Even with the same name, it is a new one.
    assert create(used, "Pets").status_code == 201

    february = make_ofx(
        buy("A", "-1.00", "a3", "20270125"), start="20270118", end="20270218"
    )
    import_file(used, february, "2027-02")

    assert categories(used, month="2027-02") == {"A": None}
    assert row(used, "Pets")["transaction_count"] == 0


@pytest.mark.parametrize("counts", [(4, 2), (6, 2), (5, 1), (0, 0)])
def test_removing_with_outdated_numbers_is_refused(used, engine, counts):
    before = dump(engine)

    assert_error(remove(used, "Pets", *counts), CHANGED)

    assert dump(engine) == before


def test_failure_in_the_middle_of_a_removal_changes_nothing(used, engine):
    run(
        engine,
        "CREATE TRIGGER fail BEFORE UPDATE OF category_id ON merchants "
        "BEGIN SELECT RAISE(ABORT, 'x'); END",
    )
    before = dump(engine)

    assert remove(used, "Pets", 5, 2).status_code == 500

    assert dump(engine) == before


# Requests


def test_malformed_requests_are_refused(client, engine):
    before = dump(engine)
    counts = {"transaction_count": 0, "merchant_count": 0}

    for response in (
        client.put(CATEGORIES, json={}),
        client.put(CATEGORIES, json={"name": None}),
        client.put(CATEGORIES, json={"name": "a", "extra": 1}),
        client.put(CATEGORIES, content=b"{"),
        client.patch(CATEGORIES, json={"name": "Pets"}),
        client.patch(CATEGORIES, json={"name": "Pets", "new_name": 1}),
        # Without the numbers, the user was not told what would be lost.
        client.delete(CATEGORIES, params={"name": "Pets"}),
        client.delete(CATEGORIES, params=counts),
        client.delete(
            CATEGORIES, params=counts | {"name": "Pets", "merchant_count": "x"}
        ),
    ):
        assert_error(response, INVALID)

    assert dump(engine) == before


def test_cross_site_requests_cannot_change_categories(client, engine):
    before = dump(engine)
    origin = {"Origin": "https://example.com"}

    for content_type in ("text/plain", "application/x-www-form-urlencoded"):
        response = client.post(
            CATEGORIES, content=b"{}", headers=origin | {"Content-Type": content_type}
        )
        assert response.status_code == 405
    for method in ("PUT", "PATCH", "DELETE"):
        asked = client.options(
            CATEGORIES, headers=origin | {"Access-Control-Request-Method": method}
        )
        assert asked.status_code == 405
        assert "access-control-allow-origin" not in asked.headers

    assert dump(engine) == before


# Concurrency


@pytest.mark.parametrize("attempt", range(5))
def test_simultaneous_creates_make_one_category(client, attempt):
    spellings = ["Viagem", "viagem", "VIAGEM", " Viagem "]

    responses = together(*(lambda n=n: create(client, n) for n in spellings))

    [stored] = [name for name in names(client) if name.casefold() == "viagem"]
    assert sorted(r.status_code for r in responses) == [201, 409, 409, 409]
    for response in responses:
        if response.status_code == 409:
            assert_error(response, exists(stored))


def test_a_rename_waits_for_another_write_and_sees_it(client, engine):
    """The other one holds the lock before the rename starts, and commits later."""
    with ThreadPoolExecutor(1) as pool:
        with engine.begin() as connection:
            connection.execute(text("UPDATE cards SET name = name"))
            waiting = pool.submit(rename, client, "Pets", "Bichos")
            with pytest.raises(TimeoutError):
                waiting.result(timeout=0.3)
            # Only the app sees the two spellings as the same name.
            connection.execute(
                text("INSERT INTO categories (user_id, name) VALUES (1, 'bichos')")
            )
        response = waiting.result(timeout=10)

    assert_error(response, exists("bichos"))
    assert "Pets" in names(client)


def test_a_removal_waits_for_a_running_import_and_sees_it(used, engine):
    with ThreadPoolExecutor(1) as pool:
        with engine.begin() as connection:
            connection.execute(text("UPDATE cards SET name = name"))
            waiting = pool.submit(remove, used, "Pets", 5, 2)
            with pytest.raises(TimeoutError):
                waiting.result(timeout=0.3)
            connection.execute(
                text(
                    "UPDATE transactions SET category_id = "
                    "(SELECT id FROM categories WHERE name = 'Pets') "
                    "WHERE description = 'B'"
                )
            )
        response = waiting.result(timeout=10)

    assert_error(response, CHANGED)
    assert row(used, "Pets")["transaction_count"] == 6


def test_a_change_during_another_write_is_a_clear_error(used, engine):
    app.state.engine.dispose()
    do_not_wait_for_the_lock()
    before = dump(engine)

    with engine.connect() as other:
        other.execute(text("UPDATE cards SET name = name"))
        responses = [
            create(used, "Nova"),
            rename(used, "Pets", "Nova"),
            remove(used, "Pets", 5, 2),
        ]
        # Reading does not need the lock.
        assert used.get(SUMMARY).status_code == 200

    for response in responses:
        assert_error(
            response,
            (503, "database_busy", "O banco de dados está ocupado. Tente de novo."),
        )
    assert dump(engine) == before
