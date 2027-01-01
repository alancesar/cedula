from collections import Counter
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from itertools import product

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, event

import app.analysis as analysis_module
from app.main import app
from tests.analysis_check import ANALYSIS, check_analysis
from tests.ofx_files import make_ofx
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
    assert_error,
    buy,
    dump,
    import_file,
    january,
    listing,
    refs,
    run,
    set_category,
    set_tags,
    together,
)

MERCHANTS = "/api/merchants"
OPTIONS = "/api/analysis/filters"
UNKNOWN_MERCHANT = (
    404,
    "unknown_merchant",
    "Este estabelecimento não foi encontrado nas faturas importadas.",
)
NOTHING = {
    "statement": None,
    "total_cents": 0,
    "matched_count": 0,
    "payment_count": 0,
    "is_first_statement": False,
    "comparison": None,
    "categories": [],
    "uncategorized": {
        "total_cents": 0,
        "percent": None,
        "transaction_count": 0,
        "pending_count": 0,
    },
    "adjustments": None,
    "months": [],
    "average_cents": None,
    "merchants": [],
}


@pytest.fixture
def client(engine: Engine) -> Iterator[TestClient]:
    with TestClient(app, LOCAL, raise_server_exceptions=False) as client:
        yield client


def import_month(client, month: str, *transactions: str, replace=False) -> None:
    """A statement of that month, whatever the dates of its transactions."""
    period = month.replace("-", "")
    content = make_ofx(*transactions, start=f"{period}01", end=f"{period}28")
    import_file(client, content, month, replace=replace)


def analysis(client, **params) -> dict:
    """The answer, after comparing each number with what the Extrato shows."""
    response = client.get(ANALYSIS, params=params)
    assert response.status_code == 200, response.text
    answer = response.json()
    if answer["statement"] is not None:
        compare_with_the_statement_screen(client, answer, params)
    return answer


def compare_with_the_statement_screen(client, answer: dict, params: dict) -> None:
    month = answer["statement"]["month"]
    params = params | {"month": month}
    shown = listing(client, **params)
    assert answer["total_cents"] == shown["total_cents"]
    assert answer["matched_count"] == shown["matched_count"]

    [statement] = [
        each for each in client.get("/api/statements").json() if each["month"] == month
    ]
    assert answer["statement"] == {
        key: statement[key]
        for key in ("month", "period_start", "period_end", "transaction_count")
    }

    pending = listing(client, **params | {"uncategorized": True})
    assert answer["uncategorized"]["total_cents"] == pending["total_cents"]
    assert answer["uncategorized"]["transaction_count"] == pending["matched_count"]
    assert answer["uncategorized"]["pending_count"] == len(pending["transactions"])

    categories, merchants, payments = set(), Counter(), 0
    for group in shown["transactions"]:
        for line in (group, *group["iofs"]):
            if not line["matched"]:
                continue
            if line["type"] == "payment":
                payments += 1
                continue
            categories.add(line["category"])
            if group["merchant"] is not None:
                merchants[group["merchant"]] += line["amount_cents"]
    assert answer["payment_count"] == payments

    rows = [*answer["categories"]]
    if answer["adjustments"] is not None:
        rows.append(answer["adjustments"])
    assert {row["name"] for row in rows} == categories - {None}
    for row in rows:
        alone = listing(client, **params | {"category": row["name"]})
        assert row["total_cents"] == alone["total_cents"]

    largest = sorted((total for total in merchants.values() if total > 0), reverse=True)
    assert [row["total_cents"] for row in answer["merchants"]] == largest[:3]
    for row in answer["merchants"]:
        alone = listing(client, **params | {"merchant": row["name"]})
        assert row["total_cents"] == alone["total_cents"] == merchants[row["name"]]

    for each in answer["months"]:
        other = listing(client, **params | {"month": each["month"]})
        assert each["total_cents"] == other["total_cents"]


def totals(rows: list[dict]) -> list[tuple[str, int]]:
    return [(row["name"], row["total_cents"]) for row in rows]


def months(answer: dict) -> dict[str, int]:
    return {each["month"]: each["total_cents"] for each in answer["months"]}


# The whole answer


@pytest.fixture
def two_months(client) -> TestClient:
    import_file(client, make_ofx(buy("Mercado Azul", "-80.00"), PAYMENT))
    set_category(client, refs(client, "Mercado Azul"), "Mercado")
    import_file(
        client,
        january(
            buy("Mercado Azul", "-50.00", "a1"),
            buy("Mercado Azul", "-12.00", "a2"),
            buy("Mercado Azul", "2.00", "a3"),
            buy("Hotel Lua - Parcela 1/3", "-30.00", "h"),
            CLOUD,
            IOF,
            LONE_IOF,
            ADJUSTMENT,
            PAYMENT,
        ),
        JANUARY,
    )
    hotel = refs(client, "Hotel Lua - Parcela 1/3")
    set_category(client, hotel, "Lazer e viagem")
    set_tags(client, [*hotel, *refs(client, "Cloud")], ["férias"])
    return client


def test_the_answer_has_exactly_what_the_contract_says(two_months):
    assert analysis(two_months) == {
        "statement": {
            "month": JANUARY,
            "period_start": "2026-12-18",
            "period_end": "2027-01-18",
            "transaction_count": 9,
        },
        "total_cents": 10634,
        "matched_count": 9,
        "payment_count": 1,
        "is_first_statement": False,
        "comparison": {
            "month": DECEMBER,
            "total_cents": 8000,
            "difference_cents": 2634,
            "percent": 33,
        },
        "categories": [
            {"name": "Mercado", "total_cents": 6000, "percent": 56},
            {"name": "Lazer e viagem", "total_cents": 3000, "percent": 28},
        ],
        "uncategorized": {
            "total_cents": 2134,
            "percent": 20,
            "transaction_count": 3,
            "pending_count": 2,
        },
        "adjustments": {"name": "Ajustes", "total_cents": -500, "percent": -5},
        "months": [
            {"month": DECEMBER, "total_cents": 8000},
            {"month": JANUARY, "total_cents": 10634},
        ],
        "average_cents": 9317,
        "merchants": [
            {
                "name": "Mercado Azul",
                "total_cents": 6000,
                "purchase_count": 2,
                "installment": None,
            },
            {
                "name": "Hotel Lua",
                "total_cents": 3000,
                "purchase_count": 1,
                "installment": {"number": 1, "count": 3},
            },
            {
                "name": "Cloud",
                "total_cents": 2035,
                "purchase_count": 1,
                "installment": None,
            },
        ],
    }


def test_filters_change_every_number_together(two_months):
    answer = analysis(two_months, merchant="Mercado Azul")

    assert (answer["total_cents"], answer["matched_count"]) == (6000, 3)
    assert answer["statement"]["transaction_count"] == 9
    assert answer["comparison"] == {
        "month": DECEMBER,
        "total_cents": 8000,
        "difference_cents": -2000,
        "percent": -25,
    }
    assert answer["categories"] == [
        {"name": "Mercado", "total_cents": 6000, "percent": 100}
    ]
    assert answer["uncategorized"]["transaction_count"] == 0
    assert answer["adjustments"] is None
    assert months(answer) == {DECEMBER: 8000, JANUARY: 6000}
    assert answer["average_cents"] == 7000
    assert totals(answer["merchants"]) == [("Mercado Azul", 6000)]


def test_a_month_where_nothing_matches_counts_as_zero(two_months):
    answer = analysis(two_months, tag="FÉRIAS")

    assert months(answer) == {DECEMBER: 0, JANUARY: 5035}
    assert answer["average_cents"] == 2518
    assert answer["comparison"] == {
        "month": DECEMBER,
        "total_cents": 0,
        "difference_cents": 5035,
        "percent": None,
    }


@pytest.mark.parametrize("month", [None, DECEMBER, JANUARY])
def test_every_combination_of_filters_equals_the_statement_screen(
    two_months, engine, month
):
    # An IOF in another category than its purchase: each counts in its own.
    run(
        engine,
        "UPDATE transactions SET category_id = "
        "(SELECT id FROM categories WHERE name = 'Mercado') "
        "WHERE iof_source_id IS NOT NULL",
    )
    options = {
        "search": [None, "azul", "cloud", "pagamento", "\u0301"],
        "merchant": [None, "Mercado Azul", "Cloud"],
        "category": [None, "Mercado", "Ajustes", "Pets"],
        "tag": [None, "férias"],
        "uncategorized": [False, True],
    }
    found = set()
    for values in product(*options.values()):
        params = dict(zip(options, values, strict=True)) | {"month": month}
        params = {key: value for key, value in params.items() if value is not None}
        found.add(analysis(two_months, **params)["total_cents"])
    assert len(found) > 1


# Nothing, first statement, gaps and window


def test_no_statements_is_an_empty_answer(client):
    assert analysis(client) == NOTHING
    assert analysis(client, category="Pets", search="x") == NOTHING


def test_the_only_statement_is_the_first(client):
    import_month(client, DECEMBER, buy("A", "-3.00"))

    answer = analysis(client)

    assert (answer["is_first_statement"], answer["comparison"]) == (True, None)
    assert months(answer) == {DECEMBER: 300}
    assert answer["average_cents"] == 300


def test_a_missing_month_is_not_replaced_by_an_older_one(client):
    # Imported out of order: the first is the oldest, not the first to arrive.
    for month, amount in ((JANUARY, "-5.00"), (DECEMBER, "-3.00"), ("2026-10", "-1")):
        import_month(client, month, buy("A", amount))
    everything = {"2026-10": 100, DECEMBER: 300, JANUARY: 500}

    december = analysis(client, month=DECEMBER)
    assert (december["is_first_statement"], december["comparison"]) == (False, None)
    assert months(december) == everything
    assert december["average_cents"] == 300

    october = analysis(client, month="2026-10")
    assert (october["is_first_statement"], october["comparison"]) == (True, None)
    assert months(october) == everything

    # The previous month is in another year.
    assert analysis(client)["comparison"] == {
        "month": DECEMBER,
        "total_cents": 300,
        "difference_cents": 200,
        "percent": 67,
    }


@pytest.fixture
def eight_months(client) -> TestClient:
    """R$ 1 in June, and one more in each month until January."""
    names = [f"2026-{number:02}" for number in range(6, 13)] + [JANUARY]
    for number, month in enumerate(names, start=1):
        import_month(client, month, buy("A", f"-{number}.00"))
    return client


SIX_NEWEST = {
    "2026-08": 300,
    "2026-09": 400,
    "2026-10": 500,
    "2026-11": 600,
    "2026-12": 700,
    "2027-01": 800,
}


@pytest.mark.parametrize("month", [None, "2026-11", "2026-08"])
def test_the_window_ends_at_the_newest_while_the_month_fits(eight_months, month):
    answer = analysis(eight_months, **({"month": month} if month else {}))

    assert months(answer) == SIX_NEWEST
    assert answer["average_cents"] == 550


def test_the_previous_month_can_be_outside_the_window(eight_months):
    assert analysis(eight_months, month="2026-08")["comparison"] == {
        "month": "2026-07",
        "total_cents": 200,
        "difference_cents": 100,
        "percent": 50,
    }


def test_the_window_ends_at_an_older_chosen_month(eight_months):
    answer = analysis(eight_months, month="2026-07")

    assert months(answer) == {"2026-06": 100, "2026-07": 200}
    assert answer["average_cents"] == 150


def test_the_window_has_six_calendar_months_even_with_gaps(client):
    for month in ("2026-07", "2026-08", JANUARY):
        import_month(client, month, buy("A", "-1.00"))

    assert months(analysis(client)) == {"2026-08": 100, JANUARY: 100}


# Rounding, zero and below


def test_halves_are_rounded_away_from_zero(client):
    import_month(client, DECEMBER, buy("A", "-2.00"))
    import_month(client, JANUARY, buy("A", "-2.01"), buy("B", "0.02", "b"))
    set_category(client, refs(client, "B", month=JANUARY), "Pets")

    # 199 against 200: -0.5% and an average of 199.5.
    answer = analysis(client)
    assert answer["comparison"]["percent"] == -1
    assert answer["average_cents"] == 200

    import_month(
        client, JANUARY, buy("A", "-1.99"), buy("B", "-0.01", "b"), replace=True
    )
    answer = analysis(client)
    # 0.5% and 99.5%.
    assert [row["percent"] for row in answer["categories"]] == [1]
    assert answer["uncategorized"]["percent"] == 100

    import_month(
        client, JANUARY, buy("A", "-2.01"), buy("B", "0.01", "b"), replace=True
    )
    answer = analysis(client)
    # -0.5% and 100.5%.
    assert [row["percent"] for row in answer["categories"]] == [-1]
    assert answer["uncategorized"]["percent"] == 101


def test_a_negative_average_is_rounded_away_from_zero(client):
    import_month(client, DECEMBER, buy("A", "1.00"))
    import_month(client, JANUARY, buy("A", "1.01"))

    answer = analysis(client)

    assert answer["average_cents"] == -101
    # Nothing to compare with a total that is not above zero.
    assert answer["comparison"] == {
        "month": DECEMBER,
        "total_cents": -100,
        "difference_cents": -1,
        "percent": None,
    }
    assert answer["uncategorized"]["percent"] is None
    assert answer["merchants"] == []


def test_a_total_of_zero_has_no_percentages(client):
    import_month(client, DECEMBER, buy("A", "-9.00"), buy("B", "9.00", "b"))
    set_category(client, refs(client, "A"), "Pets")
    set_category(client, refs(client, "B"), "Educação")

    answer = analysis(client)

    assert answer["total_cents"] == 0
    assert answer["categories"] == [
        {"name": "Pets", "total_cents": 900, "percent": None},
        {"name": "Educação", "total_cents": -900, "percent": None},
    ]
    assert totals(answer["merchants"]) == [("A", 900)]


# Categories


def test_categories_are_ordered_by_amount_then_name_and_zero_stays(client):
    import_month(
        client,
        DECEMBER,
        buy("A", "-5.00", "a"),
        buy("B", "-5.00", "b"),
        buy("C", "-9.00", "c"),
        buy("D", "-4.00", "d1"),
        buy("D", "4.00", "d2"),
    )
    assert client.put("/api/categories", json={"name": "água"}).status_code == 201
    chosen = {"A": "Pets", "B": "água", "C": "Vestuário", "D": "Educação"}
    for merchant, category in chosen.items():
        everything = listing(client)["transactions"]
        found = [each["ref"] for each in everything if each["merchant"] == merchant]
        set_category(client, found, category)

    assert totals(analysis(client)["categories"]) == [
        ("Vestuário", 900),
        ("água", 500),
        ("Pets", 500),
        ("Educação", 0),
    ]


def test_adjustments_are_found_whatever_the_name(client):
    import_month(client, DECEMBER, buy("A", "-10.00"), ADJUSTMENT)
    renamed = {"name": "Ajustes", "new_name": "Abatimentos"}
    assert client.patch("/api/categories", json=renamed).status_code == 200
    assert client.put("/api/categories", json={"name": "Ajustes"}).status_code == 201
    set_category(client, refs(client, "A"), "Ajustes")

    answer = analysis(client)

    assert totals(answer["categories"]) == [("Ajustes", 1000)]
    assert answer["adjustments"] == {
        "name": "Abatimentos",
        "total_cents": -500,
        "percent": -100,
    }


def test_a_recategorized_adjustment_counts_in_its_new_category(client):
    import_month(client, DECEMBER, buy("A", "-10.00"), ADJUSTMENT)
    set_category(client, refs(client, "A", "Ajuste a crédito"), "Pets")

    answer = analysis(client)

    assert totals(answer["categories"]) == [("Pets", 500)]
    assert answer["adjustments"] is None

    set_category(client, refs(client, "Ajuste a crédito"), None)
    assert analysis(client)["uncategorized"] == {
        "total_cents": -500,
        "percent": -100,
        "transaction_count": 1,
        "pending_count": 1,
    }


def test_payments_never_count(client):
    import_month(client, DECEMBER, buy("A", "-1.00"), PAYMENT)

    only_payment = analysis(client, search="pagamento")

    assert (only_payment["matched_count"], only_payment["payment_count"]) == (1, 1)
    assert only_payment["total_cents"] == 0
    assert only_payment["uncategorized"] == NOTHING["uncategorized"]
    assert only_payment["merchants"] == []


# Merchants


def test_only_the_three_largest_merchants_with_ties_by_name(client):
    import_month(
        client,
        DECEMBER,
        buy("Zinco", "-5.00", "z"),
        buy("Érica", "-5.00", "e"),
        buy("Dália", "-5.00", "d"),
        buy("Fábrica", "-5.00", "f"),
        buy("Maior", "-6.00", "m"),
    )

    assert totals(analysis(client)["merchants"]) == [
        ("Maior", 600),
        ("Dália", 500),
        ("Érica", 500),
    ]


def test_a_merchant_includes_its_iof_and_refunds(client):
    import_month(
        client,
        DECEMBER,
        CLOUD,
        IOF,
        buy("Cloud", "5.00", "refund"),
        LONE_IOF,
        buy("Devolvida", "-3.00", "d1"),
        buy("Devolvida", "4.00", "d2"),
    )

    # The refund is not a purchase, and a total below zero is not shown.
    assert analysis(client)["merchants"] == [
        {
            "name": "Cloud",
            "total_cents": 1535,
            "purchase_count": 1,
            "installment": None,
        }
    ]


def test_installments_show_only_for_a_single_purchase(client):
    import_month(
        client,
        DECEMBER,
        buy("Um - NuPay - 2/4", "-9.00", "a"),
        buy("Dois - Parcela 1/2", "-4.00", "b"),
        buy("Dois - Parcela 2/2", "-4.00", "c"),
        # A refund does not make it two purchases.
        buy("Três - Parcela 3/3", "-8.00", "d"),
        buy("Três", "1.00", "e"),
    )

    found = {
        row["name"]: (row["purchase_count"], row["installment"])
        for row in analysis(client)["merchants"]
    }

    assert found == {
        "Um": (1, {"number": 2, "count": 4}),
        "Dois": (2, None),
        "Três": (1, {"number": 3, "count": 3}),
    }


def test_an_iof_with_its_own_category_still_belongs_to_the_purchase(client, engine):
    import_month(client, DECEMBER, CLOUD, IOF)
    set_category(client, refs(client, "Cloud"), "Pets")
    run(
        engine,
        "UPDATE transactions SET category_id = "
        "(SELECT id FROM categories WHERE name = 'Outros') WHERE type = 'iof'",
    )

    answer = analysis(client)
    assert totals(answer["categories"]) == [("Pets", 2000), ("Outros", 35)]
    assert totals(answer["merchants"]) == [("Cloud", 2035)]

    [merchant] = analysis(client, category="Outros")["merchants"]
    assert (merchant["total_cents"], merchant["purchase_count"]) == (35, 1)


def test_zero_amounts_make_neither_a_merchant_nor_a_purchase(client):
    import_month(
        client,
        DECEMBER,
        buy("Loja - Parcela 2/3", "-5.00", "a"),
        buy("Loja", "0.00", "b"),
        buy("Trocas", "-3.00", "c"),
        buy("Trocas", "3.00", "d"),
    )

    assert analysis(client)["merchants"] == [
        {
            "name": "Loja",
            "total_cents": 500,
            "purchase_count": 1,
            "installment": {"number": 2, "count": 3},
        }
    ]


def test_the_merchant_filter_is_exact(client):
    import_month(
        client,
        DECEMBER,
        buy("Casa", "-1.00", "a"),
        buy("Casa Lilás", "-2.00", "b"),
        buy("casa", "-4.00", "c"),
    )

    assert listing(client, search="casa")["total_cents"] == 700
    assert listing(client, merchant="Casa")["total_cents"] == 100
    # Both apply.
    both = {"merchant": "Casa Lilás", "search": "lilas"}
    assert listing(client, **both)["total_cents"] == 200
    assert listing(client, **both | {"merchant": "Casa"})["transactions"] == []


def test_the_merchant_filter_finds_the_iof_through_its_purchase(client):
    import_month(client, DECEMBER, CLOUD, IOF, IOF_REFUND, LONE_IOF, buy("A"))

    result = listing(client, merchant="Cloud")

    assert (result["total_cents"], result["matched_count"]) == (2000, 3)


@pytest.mark.parametrize("path", [ANALYSIS, "/api/transactions"])
@pytest.mark.parametrize(
    "query", ["Outra", "cloud", "Cloud%20", "", "%ED%A0%80", "%FF", "%00"]
)
def test_an_unknown_merchant_is_refused(client, path, query):
    import_month(client, DECEMBER, CLOUD)

    assert_error(client.get(f"{path}?merchant={query}"), UNKNOWN_MERCHANT)


def test_merchants_are_listed_by_name(client):
    assert client.get(MERCHANTS).json() == []
    import_month(client, DECEMBER, buy("Zinco", fitid="z"), buy("Banca", fitid="b"))
    import_month(
        client,
        JANUARY,
        buy("Água", fitid="1"),
        buy("ÁGUA", fitid="2"),
        buy("agua", fitid="3"),
        buy("Banca", fitid="4"),
        LONE_IOF,
        ADJUSTMENT,
        PAYMENT,
    )

    assert client.get(MERCHANTS).json() == [
        {"name": name} for name in ("agua", "ÁGUA", "Água", "Banca", "Zinco")
    ]


def test_a_merchant_left_without_transactions_is_known_but_not_listed(client):
    import_month(client, DECEMBER, buy("Antiga"))
    import_month(client, DECEMBER, buy("Nova"), replace=True)

    assert client.get(MERCHANTS).json() == [{"name": "Nova"}]
    assert analysis(client, merchant="Antiga")["matched_count"] == 0


# Uncategorized


@pytest.mark.parametrize(
    ("params", "expected"),
    [
        ({}, (3, 2134, 2)),
        ({"tag": "férias"}, (2, 2035, 1)),
        ({"merchant": "Cloud"}, (2, 2035, 1)),
        ({"search": "ninguém"}, (1, 99, 1)),
        ({"category": "Mercado"}, (0, 0, 0)),
    ],
)
def test_uncategorized_counts_transactions_and_rows(two_months, params, expected):
    found = analysis(two_months, **params)["uncategorized"]

    assert (
        found["transaction_count"],
        found["total_cents"],
        found["pending_count"],
    ) == expected


# Refusals


@pytest.mark.parametrize(
    ("params", "status", "code"),
    [
        ({"month": "2025-01"}, 404, "unknown_statement"),
        ({"month": "2026-13"}, 422, "invalid_month"),
        ({"month": ""}, 422, "invalid_month"),
        ({"category": "Inventada"}, 404, "unknown_category"),
        ({"category": ""}, 404, "unknown_category"),
        ({"tag": "inventada"}, 404, "unknown_tag"),
        ({"tag": " "}, 422, "invalid_tag"),
        ({"uncategorized": "talvez"}, 422, "invalid_request"),
    ],
)
@pytest.mark.parametrize("imported", [True, False])
def test_refusals_are_the_statement_screens(client, params, status, code, imported):
    if imported:
        import_month(client, DECEMBER, buy("A"))

    refused = client.get(ANALYSIS, params=params)

    assert (refused.status_code, refused.json()["code"]) == (status, code)
    assert refused.json() == client.get("/api/transactions", params=params).json()


def test_the_analysis_only_reads(two_months, engine):
    before = dump(engine)
    analysis(two_months)
    assert dump(engine) == before
    assert two_months.post(ANALYSIS).status_code == 405


# The check that every answer goes through


def broken(answer: dict, name: str) -> None:
    match name:
        case "category":
            answer["categories"][0]["total_cents"] += 1
        case "missing adjustments":
            answer["adjustments"] = None
        case "percent":
            answer["uncategorized"]["percent"] += 1
        case "average":
            answer["average_cents"] += 1
        case "month":
            answer["months"][-1]["total_cents"] += 1
            answer["months"][0]["total_cents"] -= 1
        case "comparison":
            answer["comparison"]["percent"] += 1


BREAKS = [
    "category",
    "missing adjustments",
    "percent",
    "average",
    "month",
    "comparison",
]


@pytest.mark.parametrize("name", BREAKS)
def test_the_check_refuses_a_wrong_answer(two_months, name):
    answer = analysis(two_months)
    wrong = deepcopy(answer)
    broken(wrong, name)

    check_analysis(answer)
    with pytest.raises(AssertionError):
        check_analysis(wrong)


def test_no_test_can_get_a_wrong_answer(client, monkeypatch):
    analyze = analysis_module.analyze

    def wrong(session, filters):
        answer = analyze(session, filters)
        answer.total_cents += 1
        return answer

    monkeypatch.setattr(analysis_module, "analyze", wrong)
    with pytest.raises(AssertionError):
        client.get(ANALYSIS)


# Concurrency


OLD = [buy(f"Loja {n}", "-1.00", f"{n}") for n in range(100)]
NEW = [buy(f"Loja {n}", "-3.00", f"n{n}") for n in range(120)]


def both_answers(client) -> tuple[dict, dict]:
    """Of the old and of the new statement. The old one is stored in the end."""
    import_month(client, DECEMBER, *NEW)
    new = analysis(client)
    import_month(client, DECEMBER, *OLD, replace=True)
    old = analysis(client)
    assert (old["total_cents"], new["total_cents"]) == (10000, 36000)
    return old, new


def test_a_replacement_in_the_middle_of_an_analysis_is_not_seen(client):
    old, new = both_answers(client)
    replacing = []

    with ThreadPoolExecutor(1) as pool:

        def replace_after_the_first_read(_conn, _cursor, statement, *_rest):
            if replacing or not statement.startswith("SELECT"):
                return
            replacing.append(
                pool.submit(import_month, client, DECEMBER, *NEW, replace=True)
            )
            # It has to wait for the analysis to end.
            with pytest.raises(TimeoutError):
                replacing[0].result(timeout=0.5)

        event.listen(
            app.state.engine, "after_cursor_execute", replace_after_the_first_read
        )
        during = client.get(ANALYSIS)
        replacing[0].result(timeout=10)

    assert during.json() == old
    assert analysis(client) == new


@pytest.mark.parametrize("attempt", range(5))
def test_an_analysis_during_a_replacement_is_whole(client, attempt):
    old, new = both_answers(client)

    *answers, _ = together(
        *[lambda: client.get(ANALYSIS)] * 4,
        lambda: import_month(client, DECEMBER, *NEW, replace=True),
    )

    for answer in answers:
        assert answer.status_code == 200, answer.text
        assert answer.json() in (old, new)


# What the filters offer


def offered(client, **params) -> dict[str, list[str]]:
    """The options, after checking them one by one against the chosen month."""
    response = client.get(OPTIONS, params=params)
    assert response.status_code == 200, response.text
    options = response.json()

    statement = analysis(client, **params)["statement"]
    chosen = [] if statement is None else [statement["month"]]
    used = {"merchants": set(), "categories": set(), "tags": set()}
    for month in chosen:
        for group in listing(client, month=month)["transactions"]:
            used["merchants"].add(group["merchant"])
            for line in (group, *group["iofs"]):
                used["categories"].add(line["category"])
                used["tags"].update(line["tags"])
    assert {name: set(each) for name, each in options.items()} == {
        name: each - {None} for name, each in used.items()
    }

    for key, names in (
        ("merchant", options["merchants"]),
        ("category", options["categories"]),
        ("tag", options["tags"]),
    ):
        assert len(set(names)) == len(names)
        for name in names:
            assert any(
                listing(client, month=month, **{key: name})["matched_count"]
                for month in chosen
            ), name
    return options


def test_the_options_are_only_of_the_chosen_month(client):
    for month, memo, category, tag in (
        ("2026-05", "Antiga", "Pets", "velha"),
        ("2026-09", "Setembro", "Lazer e viagem", "praia"),
        # Within the same 6-month chart window as September, but a different month.
        ("2027-02", "Nova", "Outros", "atual"),
    ):
        import_month(client, month, buy(memo, fitid=memo))
        set_category(client, refs(client, memo), category)
        set_tags(client, refs(client, memo), [tag])

    newest = {
        "merchants": ["Nova"],
        "categories": ["Outros"],
        "tags": ["atual"],
    }
    assert offered(client) == offered(client, month="2027-02") == newest
    assert offered(client, month="2026-09") == {
        "merchants": ["Setembro"],
        "categories": ["Lazer e viagem"],
        "tags": ["praia"],
    }
    assert offered(client, month="2026-05") == {
        "merchants": ["Antiga"],
        "categories": ["Pets"],
        "tags": ["velha"],
    }


def test_the_options_have_every_kind_of_line(client, engine):
    import_month(
        client,
        DECEMBER,
        CLOUD,
        IOF,
        LONE_IOF,
        ADJUSTMENT,
        PAYMENT,
        buy("loja", "10.00", "only-a-refund"),
        buy("Água", "-1.00", "water"),
        buy("Zinco", "-1.00", "zinc"),
    )
    set_category(client, refs(client, "Cloud"), "Outros")
    set_tags(client, refs(client, "Cloud", "loja"), ["Zebra", "água", "abacaxi"])
    # An IOF can have a category that its purchase does not.
    run(
        engine,
        "UPDATE transactions SET category_id = "
        "(SELECT id FROM categories WHERE name = 'Educação') "
        "WHERE type = 'iof' AND iof_source_id IS NOT NULL",
    )

    assert offered(client) == {
        "merchants": ["Água", "Cloud", "loja", "Zinco"],
        "categories": ["Ajustes", "Educação", "Outros"],
        "tags": ["abacaxi", "Zebra", "água"],
    }


def test_without_statements_there_are_no_options(client):
    assert client.get(OPTIONS).json() == {"merchants": [], "categories": [], "tags": []}


@pytest.mark.parametrize(
    ("month", "code"), [("2020-01", "unknown_statement"), ("abc", "invalid_month")]
)
def test_options_of_a_month_that_is_not_there_are_refused(client, month, code):
    import_month(client, DECEMBER, CLOUD)

    assert client.get(OPTIONS, params={"month": month}).json()["code"] == code
