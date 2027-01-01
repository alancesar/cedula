import json
import re
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Barrier

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, event, text

from app.main import app
from app.models import Base
from tests.ofx_files import make_ofx, make_transaction

DECEMBER = "2026-12"
JANUARY = "2027-01"
LOCAL = "http://127.0.0.1:8000"
TRANSACTIONS = "/api/transactions"
CATEGORY = "/api/transactions/category"
TAGS = "/api/transactions/tags"
MAX_REFS = 10_000

PAYMENT = make_transaction(amount="900.00", fitid="pay", memo="Pagamento recebido")
ADJUSTMENT = make_transaction(amount="5.00", fitid="adj", memo="Ajuste a crédito")
IOF = make_transaction(amount="-0.35", fitid="cloud", memo='IOF de "Cloud"')
IOF_REFUND = make_transaction(
    amount="0.35", fitid="back", memo="IOF de compra de Cloud"
)
LONE_IOF = make_transaction(amount="-0.99", fitid="lone", memo='IOF de "Ninguém"')
LONE_REFUND = make_transaction(amount="0.77", fitid="lost", memo="IOF de x de Nada")

STALE = (
    409,
    "stale_transactions",
    "Os lançamentos mudaram desde que a página foi carregada. "
    "Atualize a página e tente de novo.",
)
INVALID = (422, "invalid_request", "A requisição tem um campo ausente ou inválido.")
UNKNOWN_CATEGORY = (
    404,
    "unknown_category",
    "Esta categoria não existe mais. Atualize a página.",
)
UNKNOWN_TAG = (404, "unknown_tag", "Esta tag não existe mais. Atualize a página.")
INVALID_TAG = (
    422,
    "invalid_tag",
    "A tag deve ter de 1 a 50 caracteres, sem caracteres invisíveis.",
)
PAYMENT_REFUSED = (
    422,
    "payment_not_editable",
    "Pagamentos não recebem categoria nem tags.",
)
IOF_REFUSED = (
    422,
    "iof_follows_purchase",
    "O IOF acompanha a compra. Edite a compra.",
)


@pytest.fixture
def client(engine: Engine) -> Iterator[TestClient]:
    with TestClient(app, LOCAL, raise_server_exceptions=False) as client:
        yield client


def buy(memo: str, amount: str = "-10.00", fitid: str = "fit-1", day: str = "20261125"):
    return make_transaction(posted=day, amount=amount, fitid=fitid, memo=memo)


CLOUD = buy("Cloud", "-20.00", "cloud")


def january(*transactions: str) -> bytes:
    return make_ofx(*transactions, start="20261218", end="20270118")


def import_file(client, content: bytes, month: str = DECEMBER, replace=False) -> None:
    response = client.post(
        "/api/statements",
        content=content,
        params={"month": month, "replace": replace},
        headers={"Content-Type": "application/octet-stream"},
    )
    assert response.status_code == 201, response.text


def listing(client, **params) -> dict:
    response = client.get(TRANSACTIONS, params=params)
    assert response.status_code == 200, response.text
    return response.json()


def lines(client, **params) -> list[dict]:
    """Every line, each purchase followed by its IOF lines."""
    return [
        line
        for group in listing(client, **params)["transactions"]
        for line in (group, *group["iofs"])
    ]


def refs(client, *descriptions: str, **params) -> list[str]:
    found = {line["description"]: line["ref"] for line in lines(client, **params)}
    return [found[description] for description in descriptions]


def categories(client, **params) -> dict[str, str | None]:
    return {line["description"]: line["category"] for line in lines(client, **params)}


def tags(client, **params) -> dict[str, list[str]]:
    return {line["description"]: line["tags"] for line in lines(client, **params)}


def matched(client, **params) -> set[str]:
    return {line["description"] for line in lines(client, **params) if line["matched"]}


def put_category(client, chosen: list[str], category: str | None):
    return client.put(CATEGORY, json={"refs": chosen, "category": category})


def patch_tags(client, chosen: list[str], add=(), remove=()):
    return client.patch(
        TAGS, json={"refs": chosen, "add": list(add), "remove": list(remove)}
    )


def set_category(client, chosen: list[str], category: str | None) -> dict:
    response = put_category(client, chosen, category)
    assert response.status_code == 200, response.text
    return response.json()


def set_tags(client, chosen: list[str], add=(), remove=()) -> int:
    response = patch_tags(client, chosen, add, remove)
    assert response.status_code == 200, response.text
    return response.json()["changed_count"]


def assert_error(response, expected: tuple[int, str, str]) -> None:
    status, code, detail = expected
    assert response.status_code == status, response.text
    assert response.json() == {"code": code, "detail": detail}


def dump(engine: Engine) -> dict[str, list]:
    with engine.connect() as connection:
        return {
            table.name: sorted(map(repr, connection.execute(table.select())))
            for table in Base.metadata.sorted_tables
        }


def run(engine: Engine, statement: str, **values) -> None:
    with engine.begin() as connection:
        connection.execute(text(statement), values)


def remembered(engine: Engine) -> dict[str, str | None]:
    with engine.connect() as connection:
        rows = connection.execute(
            text(
                "SELECT m.name, c.name FROM merchants m "
                "LEFT JOIN categories c ON c.id = m.category_id"
            )
        )
        return dict(map(tuple, rows))


# Listing


def test_a_line_has_exactly_what_the_contract_says(client):
    import_file(
        client,
        make_ofx(
            buy("Móveis - Parcela 2/3", "-742.50", "m", day="20261121"),
            CLOUD,
            IOF,
            IOF_REFUND,
        ),
    )
    furniture, cloud = refs(client, "Móveis - Parcela 2/3", "Cloud")
    set_category(client, [furniture], "Moradia e casa")
    set_tags(client, [furniture], ["nova", "Casa"])

    result = listing(client, month=DECEMBER)

    assert result.keys() == {"total_cents", "matched_count", "transactions"}
    assert (result["total_cents"], result["matched_count"]) == (76250, 4)
    purchase, installment = result["transactions"]
    assert installment == {
        "ref": furniture,
        "month": DECEMBER,
        "posted_on": "2026-11-21",
        "type": "purchase",
        "description": "Móveis - Parcela 2/3",
        "merchant": "Móveis",
        "installment": {"number": 2, "count": 3},
        "category": "Moradia e casa",
        "tags": ["Casa", "nova"],
        "amount_cents": 74250,
        "matched": True,
        "iofs": [],
    }
    iofs = purchase.pop("iofs")
    assert purchase["ref"] == cloud
    assert [(i["type"], i["amount_cents"]) for i in iofs] == [
        ("iof", 35),
        ("iof_refund", -35),
    ]
    assert all(iof.keys() == purchase.keys() for iof in iofs)


def test_the_order_is_month_then_date_then_file(client):
    import_file(
        client,
        make_ofx(
            buy("a", fitid="1", day="20261121"),
            buy("b", fitid="2", day="20261201"),
            buy("c", fitid="3", day="20261201"),
        ),
    )
    import_file(client, january(buy("d", day="20261118")), JANUARY)

    assert [line["description"] for line in lines(client)] == ["d", "b", "c", "a"]


@pytest.fixture
def mixed(client) -> TestClient:
    """One statement with every type, and a second month."""
    import_file(
        client,
        make_ofx(
            CLOUD,
            IOF,
            IOF_REFUND,
            LONE_IOF,
            LONE_REFUND,
            buy("Padaria São João", "-7.00", "p"),
            buy("Loja", "-50.00", "l"),
            buy("Loja", "30.00", "r", day="20261126"),
            ADJUSTMENT,
            PAYMENT,
        ),
    )
    import_file(client, january(buy("Loja", "-1.00", "j")), JANUARY)
    set_category(client, refs(client, "Cloud"), "Educação")
    set_tags(client, refs(client, "Cloud"), ["viagem"])
    set_tags(client, refs(client, "Padaria São João"), ["viagem", "café"])
    return client


def test_unfiltered_total_matches_the_statement(mixed):
    december = listing(mixed, month=DECEMBER)
    [_, statement] = mixed.get("/api/statements").json()

    assert statement["month"] == DECEMBER
    assert december["total_cents"] == statement["total_cents"]
    assert december["matched_count"] == statement["transaction_count"] == 10
    assert statement["payment_count"] == 1
    # The payment is in the list and can be told apart.
    assert (
        sum(
            line["amount_cents"]
            for line in lines(mixed, month=DECEMBER)
            if line["type"] != "payment"
        )
        == (december["total_cents"])
    )


CLOUD_GROUP = {"Cloud", 'IOF de "Cloud"', "IOF de compra de Cloud"}


@pytest.mark.parametrize(
    ("params", "expected", "total"),
    [
        ({"month": JANUARY}, {"Loja"}, 100),
        ({"search": "sao joao"}, {"Padaria São João"}, 700),
        ({"search": "  PADARIA   SÃO "}, {"Padaria São João"}, 700),
        ({"search": "cloud"}, CLOUD_GROUP, 2000),
        ({"search": "pagamento"}, {"Pagamento recebido"}, 0),
        ({"search": "%"}, set(), 0),
        ({"category": "Educação"}, CLOUD_GROUP, 2000),
        ({"category": "Ajustes"}, {"Ajuste a crédito"}, -500),
        ({"tag": "viagem"}, CLOUD_GROUP | {"Padaria São João"}, 2700),
        ({"tag": "CAFÉ"}, {"Padaria São João"}, 700),
        (
            {"uncategorized": True},
            {"Padaria São João", "Loja", 'IOF de "Ninguém"', "IOF de x de Nada"},
            700 + 5000 - 3000 + 100 + 99 - 77,
        ),
    ],
)
def test_each_filter_alone(mixed, params, expected, total):
    assert matched(mixed, **params) == expected
    assert listing(mixed, **params)["total_cents"] == total


@pytest.mark.parametrize(
    ("params", "expected"),
    [
        ({"month": DECEMBER, "search": "loja", "uncategorized": True}, {"Loja"}),
        ({"tag": "viagem", "category": "Educação"}, CLOUD_GROUP),
        ({"tag": "viagem", "uncategorized": True}, {"Padaria São João"}),
        ({"tag": "viagem", "search": "cloud", "month": JANUARY}, set()),
        ({"category": "Educação", "uncategorized": True}, set()),
        (
            {
                "month": DECEMBER,
                "tag": "viagem",
                "category": "Educação",
                "search": "cloud",
            },
            CLOUD_GROUP,
        ),
    ],
)
def test_filters_combine_with_and(mixed, params, expected):
    assert matched(mixed, **params) == expected


def test_search_finds_the_iof_through_its_purchase(client):
    """The IOF's text has another name: only the FITID links them."""
    foreign = make_transaction(amount="-0.35", fitid="cloud", memo='IOF de "Exterior"')
    import_file(client, make_ofx(CLOUD, foreign, buy("Loja")))

    result = listing(client, search="cloud")

    assert matched(client, search="cloud") == {"Cloud", 'IOF de "Exterior"'}
    assert (result["total_cents"], result["matched_count"]) == (2035, 2)


@pytest.mark.parametrize("search", ["\u0301", " \u0301 \u0303"])
def test_a_search_with_nothing_to_look_for_matches_nothing(mixed, search):
    assert listing(mixed, search=search) == {
        "total_cents": 0,
        "matched_count": 0,
        "transactions": [],
    }


def test_a_blank_search_and_a_false_flag_filter_nothing(mixed):
    everything = listing(mixed)
    assert listing(mixed, search="  ", uncategorized=False) == everything


def test_categories_add_up_to_the_total(mixed):
    names = [category["name"] for category in mixed.get("/api/categories").json()]
    parts = [listing(mixed, category=name)["total_cents"] for name in names]
    parts.append(listing(mixed, uncategorized=True)["total_cents"])

    assert sum(parts) == listing(mixed)["total_cents"]


def test_iof_and_purchase_that_match_differently(client, engine):
    import_file(client, make_ofx(CLOUD, IOF, IOF_REFUND))
    set_category(client, refs(client, "Cloud"), "Pets")
    run(engine, "UPDATE transactions SET category_id = NULL WHERE type = 'iof'")

    pets = listing(client, category="Pets")
    pending = listing(client, uncategorized=True)

    # The group is whole either way, but each line is summed only once.
    for result in (pets, pending):
        [group] = result["transactions"]
        assert len(group["iofs"]) == 2
    assert (pets["total_cents"], pets["matched_count"]) == (1965, 2)
    assert (pending["total_cents"], pending["matched_count"]) == (35, 1)
    assert matched(client, uncategorized=True) == {'IOF de "Cloud"'}


@pytest.mark.parametrize(
    ("params", "expected"),
    [
        ({"month": "2025-01"}, "unknown_statement"),
        ({"month": "2026-13"}, "invalid_month"),
        ({"category": "Inventada"}, "unknown_category"),
        ({"category": ""}, "unknown_category"),
        ({"tag": "inventada"}, "unknown_tag"),
        ({"tag": " "}, "invalid_tag"),
        ({"uncategorized": "talvez"}, "invalid_request"),
    ],
)
def test_filters_that_do_not_exist_are_refused(mixed, params, expected):
    response = mixed.get(TRANSACTIONS, params=params)

    assert response.status_code in (404, 422)
    assert response.json()["code"] == expected


def test_an_unknown_month_has_a_clear_message(client):
    assert_error(
        client.get(TRANSACTIONS, params={"month": DECEMBER}),
        (404, "unknown_statement", "Não há fatura importada neste mês."),
    )


def test_statements_are_listed_newest_first(mixed):
    january, december = mixed.get("/api/statements").json()

    assert january == {
        "month": JANUARY,
        "period_start": "2026-12-18",
        "period_end": "2027-01-18",
        "total_cents": 100,
        "transaction_count": 1,
        "payment_count": 0,
        "categorized_count": 0,
        "uncategorized_count": 1,
        "pending_count": 1,
    }
    assert december["month"] == DECEMBER


def test_nothing_imported_is_an_empty_list(client):
    assert client.get("/api/statements").json() == []
    assert client.get("/api/tags").json() == []
    assert listing(client) == {
        "total_cents": 0,
        "matched_count": 0,
        "transactions": [],
    }


def test_categories_are_listed_by_name(client):
    names = [category["name"] for category in client.get("/api/categories").json()]

    assert len(names) == 13
    assert names[:3] == ["Ajustes", "Alimentação", "Assinaturas e software"]


def pending(client) -> int:
    [statement] = client.get("/api/statements").json()
    count = statement["pending_count"]
    groups = listing(client, month=DECEMBER, uncategorized=True)["transactions"]
    assert len(groups) == count
    return count


def test_pending_count_agrees_with_the_uncategorized_filter(client, engine):
    import_file(
        client,
        make_ofx(CLOUD, IOF, IOF_REFUND, LONE_IOF, LONE_REFUND, ADJUSTMENT, PAYMENT),
    )
    # The purchase and its IOF count once. The payment never does.
    assert pending(client) == 3
    set_category(client, refs(client, "Ajuste a crédito"), None)
    assert pending(client) == 4
    set_category(client, refs(client, "Cloud"), "Pets")
    assert pending(client) == 3
    run(
        engine,
        "UPDATE transactions SET category_id = NULL "
        "WHERE type = 'iof' AND iof_source_id IS NOT NULL",
    )
    assert pending(client) == 4

    # Whatever the filter shows can be categorized.
    groups = listing(client, uncategorized=True)["transactions"]
    set_category(client, [group["ref"] for group in groups], "Outros")
    assert pending(client) == 0


# Category


def test_one_transaction_gets_a_category(client, engine):
    import_file(client, make_ofx(buy("Loja"), buy("Outra", fitid="2")))

    result = set_category(client, refs(client, "Loja"), "Pets")

    assert result == {
        "changed_count": 1,
        "older": {"uncategorized": [], "other_category": []},
    }
    assert categories(client) == {"Loja": "Pets", "Outra": None}
    assert remembered(engine) == {"Loja": "Pets", "Outra": None}


def test_batch_category_across_merchants(client, engine):
    import_file(
        client,
        make_ofx(buy("A", fitid="1"), buy("B", "5.00", "2"), LONE_IOF, ADJUSTMENT),
    )
    chosen = refs(client, "A", "B", 'IOF de "Ninguém"', "Ajuste a crédito")

    assert set_category(client, chosen, "Mercado")["changed_count"] == 4

    assert set(categories(client).values()) == {"Mercado"}
    # B is a store refund: it counts as any purchase. The others have no merchant.
    assert remembered(engine) == {"A": "Mercado", "B": "Mercado"}


def test_iof_and_refund_follow_the_purchase(client):
    import_file(client, make_ofx(IOF_REFUND, IOF, CLOUD, LONE_IOF))

    assert set_category(client, refs(client, "Cloud"), "Pets")["changed_count"] == 3

    assert categories(client) == dict.fromkeys(CLOUD_GROUP, "Pets") | {
        'IOF de "Ninguém"': None
    }


def test_setting_the_same_category_fixes_the_iof_and_the_memory(client, engine):
    import_file(client, make_ofx(CLOUD, IOF, IOF_REFUND))
    chosen = refs(client, "Cloud")
    set_category(client, chosen, "Pets")
    run(engine, "UPDATE transactions SET category_id = NULL WHERE type = 'iof'")
    run(engine, "UPDATE merchants SET category_id = NULL")

    # Only the IOF really changes.
    assert set_category(client, chosen, "Pets")["changed_count"] == 1
    assert set(categories(client).values()) == {"Pets"}
    assert remembered(engine) == {"Cloud": "Pets"}
    assert set_category(client, chosen, "Pets")["changed_count"] == 0


def test_category_change_updates_the_memory_used_by_the_next_import(client):
    import_file(client, make_ofx(buy("Loja")))
    set_category(client, refs(client, "Loja"), "Pets")

    import_file(client, january(buy("Loja", "-3.00")), JANUARY)

    assert categories(client, month=JANUARY) == {"Loja": "Pets"}


def test_removing_a_category_clears_the_memory(client, engine):
    import_file(client, make_ofx(CLOUD, IOF))
    chosen = refs(client, "Cloud")
    set_category(client, chosen, "Pets")

    assert set_category(client, chosen, None)["changed_count"] == 2

    assert remembered(engine) == {"Cloud": None}
    import_file(client, january(buy("Cloud")), JANUARY)
    assert set(categories(client).values()) == {None}


# Refunds and discounts follow their purchase


REFUND = buy("Estorno de Loja", "4.00", "shop")


def shop(memo: str = "Loja", amount: str = "-10.00") -> str:
    return buy(memo, amount, "shop")


def test_a_refund_follows_its_purchase(client, engine):
    import_file(client, make_ofx(shop(), REFUND))
    import_file(client, january(REFUND), JANUARY)
    chosen = refs(client, "Loja")

    for category in ("Pets", "Mercado", None):
        # In both statements.
        assert set_category(client, chosen, category)["changed_count"] == 3
        for month in (DECEMBER, JANUARY):
            assert categories(client, month=month)["Estorno de Loja"] == category
    # Only the purchase's merchant is remembered.
    set_category(client, chosen, "Pets")
    assert remembered(engine) == {"Loja": "Pets", "Estorno de Loja": None}


def test_a_refund_with_its_own_category_does_not_follow(client):
    import_file(client, make_ofx(shop(), REFUND))
    [purchase, refund] = refs(client, "Loja", "Estorno de Loja")
    set_category(client, [purchase], "Pets")

    assert set_category(client, [refund], "Outros")["changed_count"] == 1
    assert categories(client) == {"Loja": "Pets", "Estorno de Loja": "Outros"}

    for category in ("Mercado", None):
        assert set_category(client, [purchase], category)["changed_count"] == 1
        assert categories(client) == {"Loja": category, "Estorno de Loja": "Outros"}


@pytest.mark.parametrize("own", [None, "Outros"])
def test_a_purchase_and_its_refund_edited_together(client, engine, own):
    import_file(client, make_ofx(shop(), REFUND))
    [purchase, refund] = refs(client, "Loja", "Estorno de Loja")
    set_category(client, [refund], own)

    result = set_category(client, [refund, purchase], "Pets")

    assert result["changed_count"] == 2
    assert set(categories(client).values()) == {"Pets"}
    assert remembered(engine) == {"Loja": "Pets", "Estorno de Loja": "Pets"}


def test_a_refund_that_followed_is_not_an_older_one(client):
    # With the name of the merchant, unlike the others.
    import_file(client, make_ofx(shop(), shop("Loja", "4.00"), buy("Loja")))
    everything = lines(client)
    [purchase] = [x["ref"] for x in everything if x["amount_cents"] == 1000][:1]
    [other] = [x["ref"] for x in everything if x["amount_cents"] == 1000][1:]

    assert set_category(client, [purchase], "Pets") == {
        "changed_count": 2,
        "older": {"uncategorized": [other], "other_category": []},
    }


def test_a_discount_follows_the_lowest_installment_only(client):
    second, third = shop("Loja - Parcela 2/3"), shop("Loja - Parcela 3/3", "-9.98")
    import_file(client, make_ofx(third, REFUND, second))
    [low, high] = refs(client, "Loja - Parcela 2/3", "Loja - Parcela 3/3")

    set_category(client, [high], "Pets")
    assert categories(client)["Estorno de Loja"] is None
    assert set_category(client, [high, low], "Mercado")["changed_count"] == 3
    assert set(categories(client).values()) == {"Mercado"}
    # The refund has the category of the one edited, but follows the other.
    assert set_category(client, [high], "Pets")["changed_count"] == 1
    assert categories(client)["Estorno de Loja"] == "Mercado"


@pytest.mark.parametrize(
    "others",
    [
        [shop()],
        [shop("Outra")],
        [shop("Loja - Parcela 1/3")],
    ],
    ids=["equal", "merchants", "plain and installment"],
)
def test_a_refund_of_an_ambiguous_purchase_follows_none(client, others):
    import_file(client, make_ofx(shop(), *others, REFUND))

    set_category(client, refs(client, "Loja"), "Pets")

    assert categories(client)["Estorno de Loja"] is None


def test_a_refund_without_a_category_takes_the_purchases_next_one(client):
    import_file(client, make_ofx(shop(), REFUND))
    [purchase, refund] = refs(client, "Loja", "Estorno de Loja")
    set_category(client, [purchase], "Pets")
    set_category(client, [refund], None)

    assert set_category(client, [purchase], "Mercado")["changed_count"] == 2
    assert set(categories(client).values()) == {"Mercado"}


def test_a_refund_does_not_follow_the_purchase_of_another_card(client, engine):
    import_file(client, make_ofx(shop()))
    import_file(client, january(REFUND), JANUARY)
    run(engine, "INSERT INTO cards (id, user_id, name) VALUES (99, 1, 'Outro cartão')")
    run(engine, "UPDATE statements SET card_id = 99 WHERE month = '2027-01-01'")

    set_category(client, refs(client, "Loja"), "Pets")

    assert categories(client, month=JANUARY) == {"Estorno de Loja": None}


def test_a_refund_of_installments_of_two_merchants_follows_none(client):
    first, second = shop("Loja - Parcela 1/3"), shop("Outra - Parcela 2/3")
    import_file(client, make_ofx(first, second, REFUND))

    result = set_category(client, refs(client, "Loja - Parcela 1/3"), "Pets")

    assert result["changed_count"] == 1
    assert categories(client)["Estorno de Loja"] is None


def test_a_later_installment_is_asked_about_instead_of_following(client):
    first, second = shop("Loja - Parcela 1/3"), shop("Loja - Parcela 2/3")
    import_file(client, make_ofx(first, second))
    [low, high] = refs(client, "Loja - Parcela 1/3", "Loja - Parcela 2/3")

    assert set_category(client, [low], "Pets") == {
        "changed_count": 1,
        "older": {"uncategorized": [high], "other_category": []},
    }
    assert categories(client)["Loja - Parcela 2/3"] is None


def test_a_refund_does_not_follow_a_later_purchase(client):
    import_file(client, make_ofx(REFUND))
    import_file(client, january(shop()), JANUARY)

    set_category(client, refs(client, "Loja"), "Pets")

    assert categories(client, month=DECEMBER) == {"Estorno de Loja": None}


def test_a_refund_follows_a_purchase_imported_after_it(client):
    """The import changes nothing already stored; the next edit does."""
    import_file(client, january(REFUND), JANUARY)
    import_file(client, make_ofx(shop()))
    assert categories(client, month=JANUARY) == {"Estorno de Loja": None}

    set_category(client, refs(client, "Loja"), "Pets")

    assert categories(client, month=JANUARY) == {"Estorno de Loja": "Pets"}


# Older transactions


@pytest.fixture
def older(client, engine) -> TestClient:
    """The merchant is in December, twice, and in January; Loja is another one."""
    import_file(
        client,
        make_ofx(
            CLOUD, IOF, buy("Cloud - Parcela 1/2", fitid="i"), buy("Loja", fitid="l")
        ),
    )
    set_category(client, refs(client, "Cloud"), "Pets")
    import_file(client, january(buy("Cloud", "-8.00", "j")), JANUARY)
    return client


def test_older_transactions_stay_intact_by_default(older):
    set_category(older, refs(older, "Cloud", month=JANUARY), "Educação")

    assert categories(older, month=JANUARY) == {"Cloud": "Educação"}
    assert categories(older, month=DECEMBER) == {
        "Cloud": "Pets",
        'IOF de "Cloud"': "Pets",
        "Cloud - Parcela 1/2": None,
        "Loja": None,
    }


def test_older_transactions_change_when_their_refs_are_sent(older):
    edited = refs(older, "Cloud", month=JANUARY)
    installment, cloud = refs(older, "Cloud - Parcela 1/2", "Cloud", month=DECEMBER)

    listed = set_category(older, edited, "Educação")["older"]

    # Neither what was just edited, nor the IOF, nor another merchant.
    assert listed == {"uncategorized": [installment], "other_category": [cloud]}

    result = set_category(older, [installment, cloud], "Educação")
    assert result == {
        "changed_count": 3,
        "older": {"uncategorized": [], "other_category": []},
    }
    assert categories(older, month=DECEMBER) == {
        "Cloud": "Educação",
        'IOF de "Cloud"': "Educação",
        "Cloud - Parcela 1/2": "Educação",
        "Loja": None,
    }


def test_older_includes_the_same_statement_and_later_months(older):
    [installment] = refs(older, "Cloud - Parcela 1/2")
    [cloud] = refs(older, "Cloud", month=DECEMBER)
    [later] = refs(older, "Cloud", month=JANUARY)

    result = set_category(older, [installment], "Educação")

    assert result["older"] == {"uncategorized": [], "other_category": [later, cloud]}


def test_older_when_a_category_is_removed(older):
    [cloud] = refs(older, "Cloud", month=DECEMBER)
    [later] = refs(older, "Cloud", month=JANUARY)

    result = set_category(older, [cloud], None)

    assert result["older"] == {"uncategorized": [], "other_category": [later]}


def test_older_ignores_a_purchase_whose_iof_alone_differs(older, engine):
    [later] = refs(older, "Cloud", month=JANUARY)
    run(engine, "UPDATE transactions SET category_id = NULL WHERE type = 'iof'")
    [installment] = refs(older, "Cloud - Parcela 1/2")

    result = set_category(older, [later], "Pets")

    assert result["older"] == {"uncategorized": [installment], "other_category": []}


OLDER = json.loads((Path(__file__).parent / "older_cases.json").read_text("utf-8"))


@pytest.mark.parametrize("case", OLDER["cases"], ids=lambda case: case["name"])
def test_older_follows_the_table_shared_with_the_page(client, engine, case):
    """The page repeats this rule when the answer was lost: change both together."""
    ref_of: dict[str, str] = {}
    for month, rows in OLDER["statements"].items():
        files = {DECEMBER: make_ofx, JANUARY: january}
        content = files[month](
            *(buy(row["memo"], row["amount"], row["fitid"]) for row in rows)
        )
        import_file(client, content, month)
        listed = sorted(
            lines(client, month=month),
            key=lambda line: int(line["ref"].rsplit(".")[-1]),
        )
        ref_of |= {
            row["id"]: line["ref"] for row, line in zip(rows, listed, strict=True)
        }
        # What the page's test takes as given is what the API really makes of it.
        assert [(line["type"], line["merchant"]) for line in listed] == [
            (row["type"], row["merchant"]) for row in rows
        ]
        for group in listing(client, month=month)["transactions"]:
            assert [iof["ref"] for iof in group["iofs"]] == [
                ref_of[row["id"]]
                for row in rows
                if ref_of.get(row.get("iof_of")) == group["ref"]
            ]
    everything = [row for rows in OLDER["statements"].values() for row in rows]
    for id_, row in enumerate(everything, start=1):
        run(
            engine,
            "UPDATE transactions SET category_id = "
            "(SELECT id FROM categories WHERE name = :name) WHERE id = :id",
            name=row["category"],
            id=id_,
        )

    older = set_category(
        client, [ref_of[id_] for id_ in case["edit"]], case["category"]
    )

    names = {ref: id_ for id_, ref in ref_of.items()}
    assert {
        key: sorted(names[ref] for ref in found)
        for key, found in older["older"].items()
    } == {key: sorted(case[key]) for key in ("uncategorized", "other_category")}


# Tags


def test_one_transaction_gets_and_loses_tags(client):
    import_file(client, make_ofx(CLOUD, IOF))
    chosen = refs(client, "Cloud")

    assert set_tags(client, chosen, ["  casa \t nova ", "café"]) == 1
    assert tags(client) == {"Cloud": ["café", "casa nova"], 'IOF de "Cloud"': []}
    assert set_tags(client, chosen, ["trabalho"], ["CAFÉ"]) == 1
    assert tags(client)["Cloud"] == ["casa nova", "trabalho"]


def test_batch_tags_keep_the_other_tags(client):
    import_file(
        client, make_ofx(buy("A", fitid="1"), buy("B", fitid="2"), buy("C", fitid="3"))
    )
    set_tags(client, refs(client, "A"), ["férias"])
    set_tags(client, refs(client, "B"), ["trabalho", "velha"])
    set_tags(client, refs(client, "C"), ["trabalho"])

    changed = set_tags(client, refs(client, "A", "B", "C"), ["trabalho"], ["velha"])

    assert tags(client) == {
        "A": ["férias", "trabalho"],
        "B": ["trabalho"],
        "C": ["trabalho"],
    }
    # C already had it, and removing what is not there does nothing.
    assert changed == 2


def test_tag_equality(client):
    import_file(client, make_ofx(buy("A", fitid="1"), buy("B", fitid="2")))
    first, second = refs(client, "A", "B")

    # Composed or not, in any case, it is one tag: the first spelling stays.
    set_tags(client, [first], ["Café", "CAFÉ", "cafe\u0301"])
    set_tags(client, [second], ["cAFÉ"])
    assert tags(client) == {"A": ["Café"], "B": ["Café"]}

    # Without the accent, it is another.
    set_tags(client, [second], ["cafe"])
    assert tags(client)["B"] == ["cafe", "Café"]
    assert client.get("/api/tags").json() == [{"name": "cafe"}, {"name": "Café"}]


def test_an_unused_tag_leaves_the_menu_and_takes_the_new_spelling(client):
    import_file(client, make_ofx(buy("A")))
    chosen = refs(client, "A")
    set_tags(client, chosen, ["VIAGEM"])
    set_tags(client, chosen, remove=["viagem"])

    assert client.get("/api/tags").json() == []
    assert listing(client, tag="viagem")["transactions"] == []
    assert set_tags(client, chosen, remove=["viagem"]) == 0

    set_tags(client, chosen, ["Viagem"])
    assert client.get("/api/tags").json() == [{"name": "Viagem"}]


def test_a_tag_left_on_an_iof_is_removed_through_its_purchase(client):
    import_file(client, make_ofx(IOF, IOF_REFUND))
    alone = refs(client, 'IOF de "Cloud"', "IOF de compra de Cloud")
    set_tags(client, alone, ["viagem", "casa"])

    # The replacement keeps the tags and links both to the purchase.
    import_file(client, make_ofx(CLOUD, IOF, IOF_REFUND), replace=True)
    [group] = listing(client)["transactions"]
    assert [iof["tags"] for iof in group["iofs"]] == [["casa", "viagem"]] * 2
    [cloud] = refs(client, "Cloud")
    linked = refs(client, 'IOF de "Cloud"')
    assert_error(patch_tags(client, linked, remove=["viagem"]), IOF_REFUSED)

    # Adding does not copy to the IOF lines, nor touches what they have.
    assert set_tags(client, [cloud], ["viagem"]) == 1
    assert set_tags(client, [cloud], ["trabalho"], ["viagem"]) == 3
    assert tags(client) == {
        "Cloud": ["trabalho"],
        'IOF de "Cloud"': ["casa"],
        "IOF de compra de Cloud": ["casa"],
    }
    # Only the IOF lines have this one.
    assert set_tags(client, [cloud], remove=["casa"]) == 2

    assert client.get("/api/tags").json() == [{"name": "trabalho"}]
    for gone in ("viagem", "casa"):
        assert listing(client, tag=gone)["transactions"] == []


@pytest.mark.parametrize("name", ["a", "é" * 50, "e\u0301" * 50, "casa/praia 2027 🏖"])
def test_valid_tags(client, name):
    import_file(client, make_ofx(buy("A")))
    assert set_tags(client, refs(client, "A"), [name]) == 1


@pytest.mark.parametrize(
    "name", ["", " \n", "a" * 51, "a\u200bb", "a\x00b", "👨\u200d👩"]
)
@pytest.mark.parametrize("field", ["add", "remove"])
def test_invalid_tags_are_refused(client, engine, name, field):
    import_file(client, make_ofx(buy("A")))
    before = dump(engine)

    response = patch_tags(client, refs(client, "A"), **{field: [name]})

    assert_error(response, INVALID_TAG)
    assert dump(engine) == before


# Refusals: a batch is applied whole or not at all


def edits(client, chosen: list[str]) -> list:
    return [
        put_category(client, chosen, "Mercado"),
        patch_tags(client, chosen, ["nova"], ["velha"]),
    ]


@pytest.fixture
def batch(client) -> TestClient:
    import_file(client, make_ofx(buy("A", fitid="a"), CLOUD, IOF, IOF_REFUND, PAYMENT))
    set_tags(client, refs(client, "A"), ["velha"])
    return client


@pytest.mark.parametrize(
    ("description", "expected"),
    [
        ("Pagamento recebido", PAYMENT_REFUSED),
        ('IOF de "Cloud"', IOF_REFUSED),
        ("IOF de compra de Cloud", IOF_REFUSED),
    ],
)
def test_one_invalid_item_changes_nothing(batch, engine, description, expected):
    before = dump(engine)

    # Even with its purchase in the batch.
    for response in edits(batch, refs(batch, "A", "Cloud", description)):
        assert_error(response, expected)

    assert dump(engine) == before


def bad_refs(ref: str) -> dict[str, tuple[str, tuple]]:
    month, file_hash, position = ref.split(".")
    return {
        "past the end": (f"{month}.{file_hash}.5", STALE),
        "largest": (f"{month}.{file_hash}.999999", STALE),
        "wrong month": (f"2027-01.{file_hash}.0", STALE),
        "impossible month": (f"2026-99.{file_hash}.0", STALE),
        "another file": (f"{month}.{'0' * 64}.0", STALE),
        "huge": (f"{month}.{file_hash}.{'9' * 5000}", INVALID),
        "negative": (f"{month}.{file_hash}.-1", INVALID),
        "leading zero": (f"{month}.{file_hash}.00", INVALID),
        "letters": (f"{month}.{file_hash}.x", INVALID),
        "other digits": (f"{month}.{file_hash}.\u0661", INVALID),
        "line break": (f"{ref}\n", INVALID),
        "uppercase": (f"{month}.{'A' * 64}.0", INVALID),
        "empty": ("", INVALID),
        "id": ("1", INVALID),
    }


def test_tampered_refs_are_refused(batch, engine):
    [good, other] = refs(batch, "A", "Cloud")
    before = dump(engine)

    for name, (bad, expected) in bad_refs(good).items():
        for response in edits(batch, [other, bad]):
            assert response.status_code == expected[0], name
            assert_error(response, expected)

    assert dump(engine) == before


def test_malformed_edits_are_refused(batch, engine):
    [ref] = refs(batch, "A")
    before = dump(engine)
    too_many = [f"2026-12.{'0' * 64}.{n}" for n in range(MAX_REFS + 1)]
    bodies = [
        (CATEGORY, {"refs": [], "category": "Pets"}),
        (CATEGORY, {"refs": [ref, ref], "category": "Pets"}),
        (CATEGORY, {"refs": too_many, "category": "Pets"}),
        # Absent is not the same as null, which removes it.
        (CATEGORY, {"refs": [ref]}),
        (CATEGORY, {"refs": [ref], "category": 1}),
        (CATEGORY, {"refs": [ref], "category": "Pets", "older": True}),
        (TAGS, {"refs": [], "add": ["x"]}),
        (TAGS, {"refs": [ref, ref], "add": ["x"]}),
        (TAGS, {"refs": [ref]}),
        (TAGS, {"refs": [ref], "add": [], "remove": []}),
        (TAGS, {"refs": [ref], "add": ["Velha"], "remove": ["vELHA "]}),
        (TAGS, {"refs": ["\ud800"], "add": ["x"]}),
    ]
    for path, body in bodies:
        method = "PUT" if path == CATEGORY else "PATCH"
        assert_error(client_request(batch, method, path, body), INVALID)

    assert dump(engine) == before


@pytest.mark.parametrize(
    "body",
    [
        b'{"refs": ["\xff"]}',
        b'{"refs": ' + b"9" * 5000 + b"}",
        b'{"refs": [',
        b"[" * 200_000,
    ],
    ids=["encoding", "huge number", "truncated", "too deep"],
)
@pytest.mark.parametrize(("method", "path"), [("PUT", CATEGORY), ("PATCH", TAGS)])
def test_unreadable_bodies_are_refused_like_any_other(client, method, path, body):
    headers = {"Content-Type": "application/json"}

    response = client.request(method, path, content=body, headers=headers)

    assert_error(response, INVALID)


def test_unknown_routes_and_methods_keep_their_answers(client):
    unknown, wrong_method = client.get("/api/nothing"), client.post(CATEGORY)

    assert (unknown.status_code, unknown.json()) == (404, {"detail": "Not Found"})
    assert (wrong_method.status_code, wrong_method.json()) == (
        405,
        {"detail": "Method Not Allowed"},
    )
    assert wrong_method.headers["allow"] == "PUT"


def client_request(client, method: str, path: str, body: dict):
    return client.request(
        method,
        path,
        content=json.dumps(body),
        headers={"Content-Type": "application/json"},
    )


def test_the_largest_batch_is_accepted(client):
    import_file(
        client,
        make_ofx(*(buy(f"Loja {n % 7}", fitid=f"f{n}") for n in range(MAX_REFS))),
    )
    chosen = [line["ref"] for line in lines(client)]

    assert set_category(client, chosen, "Pets")["changed_count"] == MAX_REFS
    assert set_tags(client, chosen, ["x"]) == MAX_REFS
    assert set_tags(client, chosen, ["y"], ["x"]) == MAX_REFS


def test_an_unknown_category_or_tag_changes_nothing(batch, engine):
    chosen = refs(batch, "A", "Cloud")
    before = dump(engine)

    assert_error(put_category(batch, chosen, "Inventada"), UNKNOWN_CATEGORY)
    assert_error(patch_tags(batch, chosen, ["nova"], ["inventada"]), UNKNOWN_TAG)
    # JSON can carry half a character, which the database cannot even look for.
    half = {"refs": chosen, "category": "\ud800"}
    assert_error(client_request(batch, "PUT", CATEGORY, half), UNKNOWN_CATEGORY)
    half = {"refs": chosen, "add": ["\ud800"]}
    assert_error(client_request(batch, "PATCH", TAGS, half), INVALID_TAG)

    assert dump(engine) == before


@pytest.mark.parametrize(
    ("trigger", "edit"),
    [
        (
            "BEFORE UPDATE OF category_id ON merchants",
            lambda client, chosen: put_category(client, chosen, "Pets"),
        ),
        (
            "BEFORE UPDATE OF category_id ON transactions WHEN OLD.type = 'iof'",
            lambda client, chosen: put_category(client, chosen, "Pets"),
        ),
        (
            "BEFORE DELETE ON transaction_tags",
            lambda client, chosen: patch_tags(client, chosen, ["nova"], ["velha"]),
        ),
        (
            "BEFORE INSERT ON transaction_tags",
            lambda client, chosen: patch_tags(client, chosen, ["nova"], ["velha"]),
        ),
    ],
)
def test_failure_in_the_middle_of_an_edit_changes_nothing(batch, engine, trigger, edit):
    chosen = refs(batch, "A", "Cloud")
    run(engine, f"CREATE TRIGGER fail {trigger} BEGIN SELECT RAISE(ABORT, 'x'); END")
    before = dump(engine)

    assert edit(batch, chosen).status_code == 500

    assert dump(engine) == before


# Stale screens


def test_edit_after_replacement_is_refused(client, engine):
    first = make_ofx(buy("A", fitid="1"), buy("B", fitid="2"))
    import_file(client, first)
    seen = refs(client, "A", "B")
    import_file(client, make_ofx(buy("C", fitid="1"), buy("A")), replace=True)
    before = dump(engine)

    for chosen in (seen, [seen[0]], [*refs(client, "A"), seen[1]]):
        for response in edits_without_removal(client, chosen):
            assert_error(response, STALE)

    assert dump(engine) == before


def edits_without_removal(client, chosen: list[str]) -> list:
    return [
        put_category(client, chosen, "Mercado"),
        patch_tags(client, chosen, ["nova"]),
    ]


def test_the_same_file_in_another_month_is_refused(client):
    content = make_ofx(buy("A"))
    import_file(client, content)
    seen = refs(client, "A")
    import_file(client, make_ofx(buy("B")), replace=True)
    import_file(client, content, JANUARY)

    assert_error(put_category(client, seen, "Pets"), STALE)


def test_a_b_a_with_shifted_ids_edits_the_same_line(client, engine):
    first = make_ofx(buy("A", fitid="1"), buy("B", fitid="2"), buy("C", fitid="3"))
    import_file(client, first)
    seen = refs(client, "B")
    with engine.connect() as connection:
        query = text("SELECT id FROM transactions WHERE description = 'B'")
        old_id = connection.execute(query).scalar_one()

    import_file(client, make_ofx(buy("X")), replace=True)
    import_file(client, january(buy("Y")), JANUARY)
    import_file(client, first, replace=True)

    with engine.connect() as connection:
        # The id the client could have kept is another transaction's now.
        reused = text("SELECT description FROM transactions WHERE id = :id")
        assert connection.execute(reused, {"id": old_id}).scalar_one() != "B"
    assert refs(client, "B") == seen
    set_category(client, seen, "Pets")
    assert categories(client) == {"A": None, "B": "Pets", "C": None, "Y": None}


def test_twin_lines_stay_distinct(client):
    import_file(client, make_ofx(buy("A"), buy("A"), buy("A")))
    twins = [line["ref"] for line in lines(client)]
    assert len(set(twins)) == 3

    set_tags(client, [twins[1]], ["segunda"])

    assert [line["tags"] for line in lines(client)] == [[], ["segunda"], []]


def test_refs_follow_the_order_of_a_file_larger_than_an_insert_batch(client):
    # Refs depend on it. SQLAlchemy inserts at most 1,000 rows at a time.
    names = [f"Loja {n * 7919 % 2503}" for n in range(2503)]
    import_file(client, make_ofx(*(buy(name, fitid=name) for name in names)))

    found = lines(client)

    assert [line["description"] for line in found] == names
    positions = [int(line["ref"].rpartition(".")[2]) for line in found]
    assert positions == list(range(2503))
    assert all(
        re.fullmatch(r"2026-12\.[0-9a-f]{64}\.[0-9]+", line["ref"]) for line in found
    )


# Concurrency


def do_not_wait_for_the_lock() -> None:
    @event.listens_for(app.state.engine, "connect")
    def do_not_wait(connection, _record):
        connection.execute("PRAGMA busy_timeout=20")


def test_edit_during_another_write_is_a_clear_error(batch, engine):
    chosen = refs(batch, "A")
    app.state.engine.dispose()
    do_not_wait_for_the_lock()
    before = dump(engine)

    with engine.connect() as other:
        other.execute(text("UPDATE cards SET name = name"))
        responses = edits(batch, chosen)
        # Reading does not need the lock.
        assert batch.get(TRANSACTIONS).status_code == 200

    for response in responses:
        assert_error(
            response,
            (503, "database_busy", "O banco de dados está ocupado. Tente de novo."),
        )
    assert dump(engine) == before


def together(*calls) -> list:
    barrier = Barrier(len(calls))

    def start(call):
        barrier.wait()
        return call()

    with ThreadPoolExecutor(len(calls)) as pool:
        return list(pool.map(start, calls))


def test_edit_waits_for_a_running_replacement(client, engine):
    """The replacement holds the lock before the edit starts, and commits later."""
    import_file(client, make_ofx(buy("A")))
    seen = refs(client, "A")
    with ThreadPoolExecutor(1) as pool:
        with engine.begin() as connection:
            connection.execute(text("UPDATE cards SET name = name"))
            waiting = pool.submit(put_category, client, seen, "Pets")
            with pytest.raises(TimeoutError):
                waiting.result(timeout=0.3)
            connection.execute(text("UPDATE statements SET file_hash = 'new'"))
        response = waiting.result(timeout=10)

    assert_error(response, STALE)
    assert categories(client) == {"A": None}
    assert remembered(engine) == {"A": None}


def test_simultaneous_edits_both_succeed(client):
    names = [f"Loja {n}" for n in range(30)]
    import_file(client, make_ofx(*(buy(name, fitid=name) for name in names)))
    chosen = refs(client, *names)

    responses = together(
        *(
            lambda n=n: patch_tags(client, chosen, ["comum", f"tag {n}"])
            for n in range(4)
        ),
        *(lambda c=c: put_category(client, chosen, c) for c in ("Pets", "Outros")),
    )

    assert [r.status_code for r in responses] == [200] * 6
    assert set(map(tuple, tags(client).values())) == {
        ("comum", "tag 0", "tag 1", "tag 2", "tag 3")
    }
    # The last one wins for the whole batch.
    assert len(set(categories(client).values())) == 1


@pytest.mark.parametrize("attempt", range(5))
def test_an_edit_during_a_replacement_is_whole_or_refused(client, attempt):
    names = [f"Loja {n}" for n in range(200)]
    old = [buy(name, fitid=name) for name in names]
    import_file(client, make_ofx(*old))
    chosen = refs(client, *names)

    edit, _ = together(
        lambda: put_category(client, chosen, "Pets"),
        lambda: import_file(client, make_ofx(*old, buy("Nova")), replace=True),
    )

    after = categories(client)
    assert after.pop("Nova") is None
    if edit.status_code == 200:
        # The replacement kept the work on equal transactions.
        assert set(after.values()) == {"Pets"}
    else:
        assert_error(edit, STALE)
        assert set(after.values()) == {None}


# Browser safety


@pytest.mark.parametrize("path", [CATEGORY, TAGS])
def test_cross_site_requests_cannot_edit(batch, engine, path):
    before = dump(engine)
    origin = {"Origin": "https://example.com"}

    # What a website can send without the browser asking first.
    for content_type in ("text/plain", "application/x-www-form-urlencoded"):
        response = batch.post(
            path, content=b"{}", headers=origin | {"Content-Type": content_type}
        )
        assert response.status_code == 405
    assert batch.get(path, headers=origin).status_code == 405
    # What the browser asks before sending a PUT or a PATCH.
    for method in ("PUT", "PATCH"):
        asked = batch.options(
            path, headers=origin | {"Access-Control-Request-Method": method}
        )
        assert asked.status_code == 405
        assert "access-control-allow-origin" not in asked.headers

    assert dump(engine) == before
