"""Period analytics API: multi-month totals, series, categories, tags and merchants."""

from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine

from app.main import app
from tests.test_analysis import import_month
from tests.test_transactions import (
    ADJUSTMENT,
    CLOUD,
    IOF,
    IOF_REFUND,
    LOCAL,
    LONE_IOF,
    PAYMENT,
    buy,
    refs,
    set_category,
    set_tags,
)

ANALYTICS = "/api/analytics"
ANALYTICS_FILTERS = "/api/analytics/filters"


@pytest.fixture
def client(engine: Engine) -> Iterator[TestClient]:
    with TestClient(app, LOCAL, raise_server_exceptions=False) as client:
        yield client


def analytics(client: TestClient, **params) -> dict:
    response = client.get(ANALYTICS, params=params)
    assert response.status_code == 200, response.text
    data = response.json()
    check_invariants(data)
    return data


def check_invariants(data: dict) -> None:
    """Every money breakdown must reconcile exactly with total_cents."""
    total = data["total_cents"]
    months_sum = sum(each["total_cents"] for each in data["months"])
    assert months_sum == total

    adj = data["adjustments"]["total_cents"] if data["adjustments"] is not None else 0
    shares_sum = (
        sum(each["total_cents"] for each in data["categories"])
        + data["uncategorized"]["total_cents"]
        + adj
    )
    assert shares_sum == total

    evo = data["category_evolution"]
    evo_sum = (
        sum(each["total_cents"] for each in evo["series"]) + evo["negative_total_cents"]
    )
    assert evo_sum == total
    for series in evo["series"]:
        assert len(series["points"]) == len(evo["months"])
        assert sum(series["points"]) == series["total_cents"]
        assert all(point >= 0 for point in series["points"])


def filter_options(client: TestClient, **params) -> dict:
    response = client.get(ANALYTICS_FILTERS, params=params)
    assert response.status_code == 200, response.text
    return response.json()


@pytest.fixture
def four_months_with_gap(client: TestClient) -> TestClient:
    """2027-01, 2027-02, (2027-03 missing), 2027-04."""
    import_month(
        client,
        "2027-01",
        buy("Mercado Alvorada", "-200.00", "m1"),
        buy("Padaria Aurora", "-50.00", "p1"),
        PAYMENT,
    )
    set_category(client, refs(client, "Mercado Alvorada"), "Mercado")
    set_category(client, refs(client, "Padaria Aurora"), "Alimentação")
    set_tags(client, refs(client, "Mercado Alvorada"), ["casa", "rotina"])

    import_month(
        client,
        "2027-02",
        buy("Mercado Alvorada", "-100.00", "m2"),
        buy("Clínica Horizonte", "-300.00", "c1"),
        ADJUSTMENT,  # -5.00 credit in Ajustes
        PAYMENT,
    )
    set_category(client, refs(client, "Clínica Horizonte"), "Saúde e beleza")
    set_tags(client, refs(client, "Clínica Horizonte"), ["saúde"])

    # 2027-03 deliberately missing

    import_month(
        client,
        "2027-04",
        buy("Mercado Alvorada", "-150.00", "m3"),
        buy("Padaria Aurora", "-40.00", "p2"),
        buy("Loja Nova", "-60.00", "u1"),  # stays uncategorized
        CLOUD,  # 20.00
        IOF,  # 0.35 linked to CLOUD
        LONE_IOF,  # 0.99 unlinked IOF, stays uncategorized
    )
    set_category(client, refs(client, "Cloud"), "Assinaturas e software")
    set_tags(client, refs(client, "Cloud"), ["rotina"])
    return client


def test_empty_database_returns_zeroed_analytics(client):
    data = analytics(client)

    assert data["period"] is None
    assert data["total_cents"] == 0
    assert data["average_cents"] is None
    assert data["matched_count"] == 0
    assert data["payment_count"] == 0
    assert data["highest_month"] is None
    assert data["lowest_month"] is None
    assert data["months"] == []
    assert data["categories"] == []
    assert data["uncategorized"] == {
        "total_cents": 0,
        "average_cents": None,
        "percent": None,
        "transaction_count": 0,
        "pending_count": 0,
    }
    assert data["adjustments"] is None
    assert data["category_evolution"] == {
        "months": [],
        "series": [],
        "negative_total_cents": 0,
    }
    assert data["tags"] == []
    assert data["untagged"] == {
        "total_cents": 0,
        "percent": None,
        "transaction_count": 0,
    }
    assert data["merchants"] == []
    assert data["top10_percent"] is None
    assert filter_options(client) == {"merchants": [], "categories": [], "tags": []}


def test_period_totals_average_missing_months_and_shares_invariant(
    four_months_with_gap: TestClient,
):
    data = analytics(four_months_with_gap, from_month="2027-01", to_month="2027-04")

    # Jan: 25000, Feb: 39500 (10000+30000-500), Mar: missing,
    # Apr: 27134 (15000+4000+6000+2000+35+99)
    expected_total = 25000 + 39500 + 27134
    assert data["period"] == {
        "from_month": "2027-01",
        "to_month": "2027-04",
        "imported_months": ["2027-01", "2027-02", "2027-04"],
        "missing_months": ["2027-03"],
    }
    assert data["total_cents"] == expected_total
    # Average divides by 3 imported months, never 4 calendar months.
    assert data["average_cents"] == 30545
    assert data["payment_count"] == 2
    assert data["highest_month"] == {"month": "2027-02", "total_cents": 39500}
    assert data["lowest_month"] == {"month": "2027-01", "total_cents": 25000}
    assert data["months"] == [
        {"month": "2027-01", "total_cents": 25000, "transaction_count": 2},
        {"month": "2027-02", "total_cents": 39500, "transaction_count": 3},
        {"month": "2027-04", "total_cents": 27134, "transaction_count": 6},
    ]

    # Categories + uncategorized + adjustments ALWAYS equal total_cents.
    parts_sum = (
        sum(each["total_cents"] for each in data["categories"])
        + data["uncategorized"]["total_cents"]
        + data["adjustments"]["total_cents"]
    )
    assert parts_sum == expected_total
    assert data["adjustments"]["name"] == "Ajustes"
    assert data["adjustments"]["total_cents"] == -500
    assert data["uncategorized"]["total_cents"] == 6099
    assert data["uncategorized"]["pending_count"] == 2
    assert data["uncategorized"]["transaction_count"] == 2


def test_overlapping_tags_and_iof_tag_inheritance(four_months_with_gap: TestClient):
    data = analytics(four_months_with_gap, from_month="2027-01", to_month="2027-04")

    by_tag = {each["name"]: each for each in data["tags"]}
    # Mercado Alvorada in Jan (20000) has BOTH "casa" and "rotina".
    # Cloud (2000) + its IOF (35) in Apr has "rotina".
    assert by_tag["rotina"]["total_cents"] == 22035
    assert by_tag["rotina"]["transaction_count"] == 3
    assert by_tag["rotina"]["month_count"] == 2
    assert by_tag["casa"]["total_cents"] == 20000
    assert by_tag["casa"]["transaction_count"] == 1
    assert by_tag["saúde"]["total_cents"] == 30000
    assert by_tag["saúde"]["month_count"] == 1

    # Untagged = total minus the union of tagged lines (20000 + 30000 + 2035 = 52035)
    assert data["untagged"]["total_cents"] == data["total_cents"] - 52035


def test_merchants_recurrence_average_ticket_and_concentration(
    four_months_with_gap: TestClient,
):
    data = analytics(four_months_with_gap, from_month="2027-01", to_month="2027-04")

    by_name = {each["name"]: each for each in data["merchants"]}
    alvorada = by_name["Mercado Alvorada"]
    assert alvorada["total_cents"] == 45000
    assert alvorada["purchase_count"] == 3
    assert alvorada["average_ticket_cents"] == 15000
    assert alvorada["month_count"] == 3

    cloud = by_name["Cloud"]
    # Includes linked IOF (2000 + 35)
    assert cloud["total_cents"] == 2035
    assert cloud["purchase_count"] == 1
    assert cloud["average_ticket_cents"] == 2035
    assert cloud["month_count"] == 1

    # All merchants fit in top 10, so top10_percent covers positive merchant sum / total
    assert data["top10_percent"] is not None


def test_multi_select_filters_combine_or_within_and_across(
    four_months_with_gap: TestClient,
):
    # OR within categories: Mercado OR Alimentação
    data = analytics(
        four_months_with_gap,
        from_month="2027-01",
        to_month="2027-04",
        category=["Mercado", "Alimentação"],
    )
    # Mercado (200+100+150=450) + Alimentação (50+40=90) = 540.00
    assert data["total_cents"] == 54000
    assert [c["name"] for c in data["categories"]] == ["Mercado", "Alimentação"]
    assert data["adjustments"] is None
    assert data["uncategorized"]["total_cents"] == 0

    # AND across dimensions: (Mercado OR Alimentação) AND tag=rotina -> Jan (200.00)
    narrowed = analytics(
        four_months_with_gap,
        from_month="2027-01",
        to_month="2027-04",
        category=["Mercado", "Alimentação"],
        tag=["rotina"],
    )
    assert narrowed["total_cents"] == 20000
    # Imported months with 0 matches still count as 0 in months & average!
    assert narrowed["months"] == [
        {"month": "2027-01", "total_cents": 20000, "transaction_count": 1},
        {"month": "2027-02", "total_cents": 0, "transaction_count": 0},
        {"month": "2027-04", "total_cents": 0, "transaction_count": 0},
    ]
    assert narrowed["average_cents"] == 6667


def test_category_evolution_top_five_and_other_and_negative_tracking(
    client: TestClient,
):
    import_month(
        client,
        "2027-01",
        buy("L1", "-600.00", "a1"),
        buy("L2", "-500.00", "a2"),
        buy("L3", "-400.00", "a3"),
        buy("L4", "-300.00", "a4"),
        buy("L5", "-200.00", "a5"),
        buy("L6", "-100.00", "a6"),
        buy("L7", "-50.00", "a7"),
        ADJUSTMENT,  # -5.00
    )
    for label, cat in [
        ("L1", "Mercado"),
        ("L2", "Moradia e casa"),
        ("L3", "Alimentação"),
        ("L4", "Lazer e viagem"),
        ("L5", "Saúde e beleza"),
        ("L6", "Transporte"),
        ("L7", "Educação"),
    ]:
        set_category(client, refs(client, label), cat)

    data = analytics(client, from_month="2027-01", to_month="2027-01")
    evo = data["category_evolution"]
    assert evo["months"] == ["2027-01"]
    assert [(s["kind"], s["name"], s["points"]) for s in evo["series"]] == [
        ("category", "Mercado", [60000]),
        ("category", "Moradia e casa", [50000]),
        ("category", "Alimentação", [40000]),
        ("category", "Lazer e viagem", [30000]),
        ("category", "Saúde e beleza", [20000]),
        ("other", "Outras", [15000]),
    ]
    assert evo["series"][-1]["category_count"] == 2
    assert evo["negative_total_cents"] == -500


def test_filter_options_scoped_to_chosen_period(four_months_with_gap: TestClient):
    jan_only = filter_options(
        four_months_with_gap, from_month="2027-01", to_month="2027-01"
    )
    assert jan_only == {
        "merchants": ["Mercado Alvorada", "Padaria Aurora"],
        "categories": ["Alimentação", "Mercado"],
        "tags": ["casa", "rotina"],
    }

    feb_only = filter_options(
        four_months_with_gap, from_month="2027-02", to_month="2027-02"
    )
    assert feb_only == {
        "merchants": ["Clínica Horizonte", "Mercado Alvorada"],
        "categories": ["Ajustes", "Mercado", "Saúde e beleza"],
        "tags": ["saúde"],
    }


def test_period_and_filter_validation_errors(four_months_with_gap: TestClient):
    cases = [
        ({"from_month": "2027-05", "to_month": "2027-01"}, 422, "invalid_period"),
        ({"from_month": "2010-01", "to_month": "2027-01"}, 422, "invalid_period"),
        ({"from_month": "2027-13"}, 422, "invalid_month"),
        ({"category": ["Não existe"]}, 404, "unknown_category"),
        ({"merchant": ["Loja Fantasma"]}, 404, "unknown_merchant"),
        ({"tag": ["sem-tag-real"]}, 404, "unknown_tag"),
    ]
    for params, status, code in cases:
        response = four_months_with_gap.get(ANALYTICS, params=params)
        assert response.status_code == status, response.text
        assert response.json()["code"] == code


def test_uncategorized_filter_and_renamed_adjustments_category(
    four_months_with_gap: TestClient,
):
    # Rename Ajustes and verify it is still isolated in `adjustments` via system_key.
    renamed = four_months_with_gap.patch(
        "/api/categories", json={"name": "Ajustes", "new_name": "Créditos"}
    )
    assert renamed.status_code == 200
    full = analytics(four_months_with_gap, from_month="2027-01", to_month="2027-04")
    assert full["adjustments"]["name"] == "Créditos"
    assert full["adjustments"]["total_cents"] == -500
    assert all(c["name"] != "Créditos" for c in full["categories"])

    only_uncat = analytics(
        four_months_with_gap,
        from_month="2027-01",
        to_month="2027-04",
        uncategorized=True,
    )
    assert only_uncat["total_cents"] == 6099
    assert only_uncat["categories"] == []
    assert only_uncat["adjustments"] is None
    assert only_uncat["uncategorized"]["pending_count"] == 2


def test_period_with_no_imported_statements_in_range(four_months_with_gap: TestClient):
    data = analytics(four_months_with_gap, from_month="2026-01", to_month="2026-03")
    assert data["period"] == {
        "from_month": "2026-01",
        "to_month": "2026-03",
        "imported_months": [],
        "missing_months": ["2026-01", "2026-02", "2026-03"],
    }
    assert data["total_cents"] == 0
    assert data["average_cents"] is None
    assert data["months"] == []
    assert data["highest_month"] is None
    assert data["lowest_month"] is None


def test_explicit_category_filter_shows_selected_series_directly(client: TestClient):
    import_month(
        client,
        "2027-01",
        buy("L1", "-100.00", "a1"),
        buy("L2", "-200.00", "a2"),
        buy("L3", "-300.00", "a3"),
        buy("L4", "-400.00", "a4"),
        buy("L5", "-500.00", "a5"),
        buy("L6", "-600.00", "a6"),
    )
    cats = [
        "Mercado",
        "Moradia e casa",
        "Alimentação",
        "Lazer e viagem",
        "Saúde e beleza",
        "Transporte",
    ]
    for idx, cat in enumerate(cats, start=1):
        set_category(client, refs(client, f"L{idx}"), cat)

    data = analytics(client, from_month="2027-01", to_month="2027-01", category=cats)
    assert [s["kind"] for s in data["category_evolution"]["series"]] == ["category"] * 6


def test_iof_refund_reduces_merchant_and_category_totals(client: TestClient):
    import_month(client, "2027-01", CLOUD, IOF, IOF_REFUND)
    set_category(client, refs(client, "Cloud"), "Assinaturas e software")

    data = analytics(client, from_month="2027-01", to_month="2027-01")
    # CLOUD 2000 + IOF 35 - IOF_REFUND 35 = 2000
    assert data["total_cents"] == 2000
    assert data["categories"][0]["total_cents"] == 2000
    assert data["merchants"][0]["total_cents"] == 2000
    assert data["merchants"][0]["purchase_count"] == 1


def test_login_gate_blocks_analytics_without_session(login_client: TestClient):
    for path in (ANALYTICS, ANALYTICS_FILTERS):
        response = login_client.get(path)
        assert response.status_code == 401
        assert response.json()["code"] == "login_required"


def test_positive_adjustments_and_negative_category_cells_never_drop_cents(
    client: TestClient,
):
    import_month(
        client,
        "2027-01",
        buy("Loja Ajuste", "-120.00", "a1"),
        buy("Loja Estorno", "30.00", "r1"),  # net negative in Alimentação
        buy("Estorno Solto", "10.00", "u1"),  # net negative in uncategorized
    )
    import_month(
        client,
        "2027-02",
        buy("Loja Estorno", "-80.00", "r2"),
        ADJUSTMENT,  # -5.00 credit in Ajustes
    )
    set_category(client, refs(client, "Loja Ajuste", month="2027-01"), "Ajustes")
    set_category(client, refs(client, "Loja Estorno", month="2027-01"), "Alimentação")
    set_category(client, refs(client, "Loja Estorno", month="2027-02"), "Alimentação")

    data = analytics(client, from_month="2027-01", to_month="2027-02")
    # Jan net = 120 - 30 - 10 = 80.00; Feb net = 80 - 5 = 75.00 -> total 155.00
    assert data["total_cents"] == 15500
    evo = data["category_evolution"]
    # Negative cells: -3000 (Jan Alimentação) + -1000 (Jan uncat) + -500 (Feb Ajustes)
    assert evo["negative_total_cents"] == -4500
    by_name = {s["name"]: s["points"] for s in evo["series"]}
    assert by_name["Ajustes"] == [12000, 0]
    assert by_name["Alimentação"] == [0, 8000]


def test_top10_percent_slices_exactly_ten_merchants(client: TestClient):
    # 12 merchants: 10 x 100.00 (1000.00) + 2 x 50.00 (100.00) = 1100.00 total
    txs = [buy(f"Loja {i:02d}", "-100.00", f"m{i}") for i in range(1, 11)] + [
        buy("Loja 11", "-50.00", "m11"),
        buy("Loja 12", "-50.00", "m12"),
    ]
    import_month(client, "2027-01", *txs)

    data = analytics(client, from_month="2027-01", to_month="2027-01")
    assert len(data["merchants"]) == 12
    # 100000 / 110000 = 90.909...% -> 91%
    assert data["top10_percent"] == 91
    assert data["highest_month"] is None
    assert data["lowest_month"] is None


def test_multi_select_or_for_merchants_and_tags_and_negative_total(
    four_months_with_gap: TestClient,
):
    by_merchants = analytics(
        four_months_with_gap,
        from_month="2027-01",
        to_month="2027-04",
        merchant=["Padaria Aurora", "Clínica Horizonte"],
    )
    # Padaria (50+40=90) + Clínica (300) = 390.00
    assert by_merchants["total_cents"] == 39000

    by_tags = analytics(
        four_months_with_gap,
        from_month="2027-01",
        to_month="2027-04",
        tag=["casa", "saúde"],
    )
    # casa (200.00) OR saúde (300.00) = 500.00
    assert by_tags["total_cents"] == 50000

    # Zero / negative period total leaves percentages as None.
    neg = analytics(
        four_months_with_gap,
        from_month="2027-02",
        to_month="2027-02",
        category=["Ajustes"],
    )
    assert neg["total_cents"] == -500
    assert neg["adjustments"]["percent"] is None


def test_empty_db_still_refuses_unknown_filters(client: TestClient):
    for key, val, code in [
        ("category", "Inexistente", "unknown_category"),
        ("merchant", "Inexistente", "unknown_merchant"),
        ("tag", "inexistente", "unknown_tag"),
    ]:
        response = client.get(ANALYTICS, params={key: [val]})
        assert response.status_code == 404
        assert response.json()["code"] == code
