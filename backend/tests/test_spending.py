from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine

from app.main import app
from tests.ofx_files import make_ofx
from tests.test_mcp import Agent
from tests.test_transactions import (
    ADJUSTMENT,
    CLOUD,
    DECEMBER,
    IOF,
    IOF_REFUND,
    JANUARY,
    LOCAL,
    LONE_IOF,
    PAYMENT,
    buy,
    import_file,
    january,
    listing,
    refs,
    run,
    set_category,
    set_tags,
)

MARCH = "2027-03"
GROUPS = ["category", "merchant", "month"]


@pytest.fixture
def client(engine: Engine) -> Iterator[TestClient]:
    with TestClient(app, LOCAL, raise_server_exceptions=False) as client:
        yield client


@pytest.fixture
def summary(engine: Engine, client):
    """Three statements, and none in February."""
    import_file(
        client,
        make_ofx(
            CLOUD,
            IOF,
            IOF_REFUND,
            LONE_IOF,
            buy("Loja", "-50.00", "l"),
            buy("Loja", "30.00", "r"),
            ADJUSTMENT,
            PAYMENT,
        ),
    )
    import_file(client, january(buy("Loja", "-1.00", "j"), PAYMENT), JANUARY)
    march = make_ofx(buy("Hotel", "-9.00", "h"), start="20270301", end="20270328")
    import_file(client, march, MARCH)
    set_category(client, refs(client, "Cloud"), "Educação")
    set_tags(client, refs(client, "Cloud", "Hotel"), ["viagem"])

    def summarize(**arguments) -> dict:
        return Agent(engine)("summarize_spending", **arguments)

    return summarize


def rows(answer: dict) -> list[tuple[str | None, int, int]]:
    return [
        (each["name"], each["total_cents"], each["transaction_count"])
        for each in answer["groups"]
    ]


def test_by_category(summary):
    answer = summary(group_by="category")

    assert rows(answer) == [
        (None, 3099, 5),
        ("Educação", 2000, 3),
        ("Ajustes", -500, 1),
    ]
    assert answer["total_cents"] == 4599
    # Payments are not spending.
    assert (answer["transaction_count"], answer["payment_count"]) == (9, 2)


def test_by_merchant_the_iof_goes_with_its_purchase(summary):
    assert rows(summary(group_by="merchant")) == [
        ("Loja", 2100, 3),
        ("Cloud", 2000, 3),
        ("Hotel", 900, 1),
        # Ajuste a crédito and an IOF without a purchase.
        (None, -401, 2),
    ]


def test_by_month_in_order_with_the_empty_ones(summary):
    assert rows(summary(group_by="month")) == [
        (DECEMBER, 3599, 7),
        (JANUARY, 100, 1),
        (MARCH, 900, 1),
    ]
    assert rows(summary(group_by="month", tag="viagem")) == [
        (DECEMBER, 2000, 3),
        (JANUARY, 0, 0),
        (MARCH, 900, 1),
    ]


@pytest.mark.parametrize("group_by", GROUPS)
@pytest.mark.parametrize(
    "filters",
    [
        {},
        {"search": "loja"},
        {"merchant": "Loja"},
        {"category": "Educação"},
        {"tag": "viagem"},
        {"uncategorized": True},
        {"search": "nada parecido"},
    ],
)
def test_the_groups_add_up_to_the_statement_screen(client, summary, group_by, filters):
    for period in ({}, {"month": DECEMBER}):
        shown = listing(client, **filters, **period)
        months = {f"{end}_month": m for end in ("from", "to") for m in period.values()}

        answer = summary(group_by=group_by, **filters, **months)

        assert answer["total_cents"] == shown["total_cents"]
        assert (
            answer["transaction_count"] + answer["payment_count"]
            == shown["matched_count"]
        )
        assert (
            sum(each["total_cents"] for each in answer["groups"])
            == (answer["total_cents"])
        )
        assert (
            sum(each["transaction_count"] for each in answer["groups"])
            == (answer["transaction_count"])
        )


@pytest.mark.parametrize("group_by", GROUPS)
def test_only_the_lines_that_match_count(engine, client, summary, group_by):
    """An IOF can have another category than its purchase."""
    run(
        engine,
        "UPDATE transactions SET category_id = NULL "
        "WHERE type = 'iof' AND iof_source_id IS NOT NULL",
    )

    for filters, cents, count in (
        ({"category": "Educação"}, 1965, 2),
        ({"search": "cloud", "uncategorized": True}, 35, 1),
    ):
        answer = summary(group_by=group_by, **filters)

        assert listing(client, **filters)["total_cents"] == cents
        assert answer["total_cents"] == cents
        assert sum(total for _, total, _ in rows(answer)) == cents
        assert sum(number for *_, number in rows(answer)) == count


def test_says_which_months_have_no_statement(summary):
    answer = summary(group_by="month")
    assert answer["imported_months"] == [DECEMBER, JANUARY, MARCH]
    assert answer["missing_months"] == ["2027-02"]

    answer = summary(group_by="month", from_month="2026-11", to_month=DECEMBER)
    assert answer["imported_months"] == [DECEMBER]
    assert answer["missing_months"] == ["2026-11"]

    answer = summary(group_by="month", from_month=JANUARY)
    assert answer["imported_months"] == [JANUARY, MARCH]


def test_what_does_not_fit_is_counted(summary):
    answer = summary(group_by="merchant", limit=1)

    assert rows(answer) == [("Loja", 2100, 3)]
    assert answer["remaining_count"] == 3
    assert answer["remaining_total_cents"] == 2499
    assert answer["total_cents"] == 4599


@pytest.mark.parametrize(
    ("period", "code"),
    [
        ({"from_month": JANUARY, "to_month": DECEMBER}, "invalid_period"),
        ({"from_month": "0001-01", "to_month": DECEMBER}, "invalid_period"),
        ({"from_month": "dezembro"}, "invalid_month"),
        ({"category": "Não existe"}, "unknown_category"),
    ],
)
def test_refuses_what_it_cannot_answer(engine, summary, period, code):
    assert code in Agent(engine).refused(
        "summarize_spending", group_by="month", **period
    )


@pytest.mark.parametrize("group_by", GROUPS)
def test_without_statements_there_is_nothing(engine, group_by):
    answer = Agent(engine)("summarize_spending", group_by=group_by)

    assert (answer["total_cents"], answer["groups"]) == (0, [])
    assert answer["imported_months"] == answer["missing_months"] == []
