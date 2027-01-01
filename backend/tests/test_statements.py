import asyncio
import logging
import traceback
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from datetime import date

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, event, select, text
from sqlalchemy.orm import Session

from app.database import UserSession
from app.interpretation import interpret_transactions
from app.main import app
from app.models import (
    ADJUSTMENTS_KEY,
    LOCAL_USER_ID,
    Base,
    Card,
    Category,
    Merchant,
    Statement,
    Tag,
    Transaction,
    TransactionType,
)
from app.ofx import MAX_FILE_BYTES, parse_ofx
from tests.ofx_files import make_ofx, make_transaction

DECEMBER = "2026-12"
JANUARY = "2027-01"
LOCAL = "http://127.0.0.1:8000"
PREVIEW = "/api/statements/preview"
IMPORT = "/api/statements"
OCTET_STREAM = {"Content-Type": "application/octet-stream"}
COUNTS = (
    "total_cents",
    "transaction_count",
    "payment_count",
    "categorized_count",
    "uncategorized_count",
)
PAYMENT = make_transaction(amount="900.00", fitid="pay", memo="Pagamento recebido")
ADJUSTMENT = make_transaction(amount="5.00", fitid="adj", memo="Ajuste a crédito")


@pytest.fixture
def client(engine: Engine) -> Iterator[TestClient]:
    with TestClient(app, LOCAL, raise_server_exceptions=False) as client:
        yield client


def buy(memo: str, amount: str = "-10.00", fitid: str = "fit-1") -> str:
    return make_transaction(amount=amount, fitid=fitid, memo=memo)


def january(*transactions: str) -> bytes:
    return make_ofx(*transactions, start="20261218", end="20270118")


def post(client: TestClient, path: str, content: bytes, **params):
    return client.post(path, content=content, params=params, headers=OCTET_STREAM)


def preview(client: TestClient, content: bytes, **params) -> dict:
    response = post(client, PREVIEW, content, **params)
    assert response.status_code == 200, response.text
    return response.json()


def import_file(
    client: TestClient, engine: Engine, content: bytes, month: str = DECEMBER, **params
) -> dict:
    response = post(client, IMPORT, content, month=month, **params)
    assert response.status_code == 201, response.text
    assert_stored_like_the_file(engine, month, content)
    return response.json()


def assert_error(response, status: int, code: str, detail: str) -> None:
    assert response.status_code == status, response.text
    assert response.json() == {"code": code, "detail": detail}


def stored(engine: Engine, month: str = DECEMBER) -> list[Transaction]:
    """The month's transactions, in the order they were inserted."""
    with UserSession(engine, LOCAL_USER_ID) as session:
        return list(
            session.scalars(
                select(Transaction)
                .join(Statement)
                .where(Statement.month == date.fromisoformat(f"{month}-01"))
                .order_by(Transaction.id)
            )
        )


def assert_stored_like_the_file(engine: Engine, month: str, content: bytes) -> None:
    parsed = parse_ofx(content)
    expected = interpret_transactions(parsed.transactions)
    rows = stored(engine, month)
    positions = {row.id: position for position, row in enumerate(rows)}
    with UserSession(engine, LOCAL_USER_ID) as session:
        merchants = {m.id: m.name for m in session.scalars(select(Merchant))}
        statement = session.scalars(
            select(Statement).where(Statement.file_hash == parsed.file_hash)
        ).one()
    assert (statement.period_start, statement.period_end) == (
        parsed.period_start,
        parsed.period_end,
    )
    assert statement.month.isoformat() == f"{month}-01"
    assert {row.statement_id for row in rows} == {statement.id}

    def installment(row: Transaction) -> tuple[int, int] | None:
        if row.installment_number is None:
            return None
        return row.installment_number, row.installment_count

    # A link to another statement would be a KeyError here.
    assert [
        (
            row.fitid,
            row.posted_on,
            row.description,
            row.amount_cents,
            row.type,
            row.merchant_id and merchants[row.merchant_id],
            installment(row),
            None if row.iof_source_id is None else positions[row.iof_source_id],
        )
        for row in rows
    ] == [
        (
            item.raw.fitid,
            item.raw.posted_on,
            item.raw.description,
            item.raw.amount_cents,
            item.type,
            item.merchant_name,
            item.installment and (item.installment.number, item.installment.count),
            item.iof_source,
        )
        for item in expected
    ]


def dump(engine: Engine) -> dict[str, list[tuple]]:
    with engine.connect() as connection:
        return {
            table.name: sorted(map(tuple, connection.execute(select(table))), key=repr)
            for table in Base.metadata.sorted_tables
        }


def category_id(session: Session, name: str | None) -> int | None:
    if name is None:
        return None
    return session.scalars(select(Category.id).where(Category.name == name)).one()


def categorize(
    engine: Engine,
    description: str,
    category: str | None,
    tags: tuple[str, ...] = (),
    fitid: str | None = None,
    position: int = 0,
) -> None:
    """Edits one stored transaction, as item 9's screen will."""
    query = select(Transaction).where(Transaction.description == description)
    if fitid is not None:
        query = query.where(Transaction.fitid == fitid)
    with UserSession(engine, LOCAL_USER_ID) as session, session.begin():
        row = session.scalars(query.order_by(Transaction.id)).all()[position]
        row.category_id = category_id(session, category)
        for name in tags:
            tag = session.scalars(select(Tag).where(Tag.name == name)).one_or_none()
            row.tags.append(tag or Tag(name=name))


def remember(engine: Engine, merchant: str, category: str) -> None:
    with UserSession(engine, LOCAL_USER_ID) as session, session.begin():
        row = session.scalars(
            select(Merchant).where(Merchant.name == merchant)
        ).one_or_none()
        if row is None:
            row = Merchant(name=merchant)
            session.add(row)
        row.category_id = category_id(session, category)


def categories(engine: Engine, month: str = DECEMBER) -> list[str | None]:
    """Category names of the month's transactions, in file order."""
    with UserSession(engine, LOCAL_USER_ID) as session:
        names = {c.id: c.name for c in session.scalars(select(Category))}
    return [
        None if row.category_id is None else names[row.category_id]
        for row in stored(engine, month)
    ]


def tags(engine: Engine, month: str = DECEMBER) -> list[list[str]]:
    ids = [row.id for row in stored(engine, month)]
    with UserSession(engine, LOCAL_USER_ID) as session:
        return [
            sorted(tag.name for tag in session.get_one(Transaction, id_).tags)
            for id_ in ids
        ]


def assert_counts_match_the_database(engine: Engine, body: dict) -> None:
    rows = stored(engine)
    spending = [row for row in rows if row.type is not TransactionType.PAYMENT]
    assert [body[name] for name in COUNTS] == [
        sum(row.amount_cents for row in spending),
        len(rows),
        len(rows) - len(spending),
        sum(row.category_id is not None for row in spending),
        sum(row.category_id is None for row in spending),
    ]


# The three situations


def test_a_new_statement_is_previewed_and_imported(client, engine):
    remember(engine, "Padaria", "Alimentação")
    content = make_ofx(
        buy("Padaria", "-12.34"),
        buy("Loja", "-100.00", "fit-2"),
        buy("Loja", "30.00", "fit-3"),
        ADJUSTMENT,
        PAYMENT,
    )
    before = dump(engine)

    previewed = preview(client, content)

    assert previewed == {
        "situation": "new",
        "suggested_month": DECEMBER,
        "month": DECEMBER,
        "period_start": "2026-11-18",
        "period_end": "2026-12-18",
        # 12.34 + 100 - 30 - 5: the 900 payment stays out.
        "total_cents": 7734,
        "transaction_count": 5,
        "payment_count": 1,
        "categorized_count": 2,
        "uncategorized_count": 2,
        "current_statement": None,
    }
    assert dump(engine) == before

    imported = import_file(client, engine, content)

    assert imported == {
        "id": imported["id"],
        "month": DECEMBER,
        "period_start": "2026-11-18",
        "period_end": "2026-12-18",
        **{name: previewed[name] for name in COUNTS},
    }
    assert_counts_match_the_database(engine, imported)


@pytest.mark.parametrize("month", [DECEMBER, JANUARY])
@pytest.mark.parametrize("replace", [False, True])
def test_a_repeated_file_is_always_refused(client, engine, month, replace):
    content = make_ofx(buy("Loja"), PAYMENT)
    imported = import_file(client, engine, content)
    categorize(engine, "Loja", "Mercado")
    before = dump(engine)

    previewed = preview(client, content, month=month)
    response = post(client, IMPORT, content, month=month, replace=replace)

    assert previewed["situation"] == "repeated_file"
    assert previewed["month"] == month
    assert previewed["current_statement"] == {
        "id": imported["id"],
        "month": DECEMBER,
        "period_start": "2026-11-18",
        "period_end": "2026-12-18",
        "total_cents": 1000,
        "transaction_count": 2,
    }
    assert_counts_match_the_database(engine, previewed)
    assert_error(
        response,
        409,
        "repeated_file",
        "Este arquivo já foi importado na fatura de dezembro de 2026.",
    )
    assert dump(engine) == before


def test_an_imported_month_is_refused_without_the_flag(client, engine):
    imported = import_file(client, engine, make_ofx(buy("Antiga", "-7.00"), PAYMENT))
    content = make_ofx(buy("Nova"), buy("Outra"))
    before = dump(engine)

    previewed = preview(client, content)
    response = post(client, IMPORT, content, month=DECEMBER)

    assert previewed["situation"] == "month_imported"
    assert previewed["total_cents"] == 2000
    assert previewed["current_statement"] == {
        "id": imported["id"],
        "month": DECEMBER,
        "period_start": "2026-11-18",
        "period_end": "2026-12-18",
        "total_cents": 700,
        "transaction_count": 2,
    }
    assert_error(response, 409, "month_imported", "Dezembro de 2026 já tem uma fatura.")
    assert dump(engine) == before


def test_changing_the_month_changes_the_situation(client, engine):
    import_file(client, engine, make_ofx(buy("Antiga")))
    content = make_ofx(buy("Nova"))

    assert preview(client, content)["situation"] == "month_imported"
    in_january = preview(client, content, month=JANUARY)
    assert in_january["situation"] == "new"
    assert in_january["month"] == JANUARY
    assert in_january["suggested_month"] == DECEMBER
    assert in_january["current_statement"] is None


def test_the_flag_on_a_free_month_imports(client, engine):
    import_file(client, engine, make_ofx(buy("Loja")), replace=True)

    assert len(stored(engine)) == 1


def add_other_card_statement(engine: Engine, *transactions: Transaction) -> None:
    with UserSession(engine, LOCAL_USER_ID) as session, session.begin():
        card = Card(name="Outro cartão")
        session.add(card)
        session.flush()
        statement = Statement(
            card_id=card.id,
            month=date(2026, 12, 1),
            period_start=date(2026, 11, 18),
            period_end=date(2026, 12, 18),
            file_hash="f" * 64,
        )
        session.add(statement)
        session.flush()
        for transaction in transactions:
            transaction.statement_id = statement.id
            session.add(transaction)


def test_the_same_month_on_another_card_is_not_a_conflict(client, engine):
    add_other_card_statement(engine)
    content = make_ofx(buy("Loja"))

    assert preview(client, content)["situation"] == "new"
    # The flag must not reach the other card's statement either.
    response = post(client, IMPORT, content, month=DECEMBER, replace=True)

    assert response.status_code == 201
    assert len(dump(engine)["statements"]) == 2


# Category rules on import


def test_new_merchants_are_created_once_by_exact_name(client, engine):
    remember(engine, "Loja", "Mercado")

    import_file(client, engine, make_ofx(buy("Loja"), buy("LOJA"), buy("LOJA")))

    assert categories(engine) == ["Mercado", None, None]
    with UserSession(engine, LOCAL_USER_ID) as session:
        names = session.scalars(select(Merchant.name).order_by(Merchant.id)).all()
        assert names == ["Loja", "LOJA"]


def test_adjustments_category_is_found_after_a_rename(client, engine):
    with UserSession(engine, LOCAL_USER_ID) as session, session.begin():
        session.scalars(
            select(Category).where(Category.system_key == ADJUSTMENTS_KEY)
        ).one().name = "Créditos"

    import_file(client, engine, make_ofx(ADJUSTMENT))

    assert categories(engine) == ["Créditos"]


def test_iof_and_its_refund_inherit_the_category_wherever_they_are(client, engine):
    remember(engine, "Loja", "Educação")
    content = make_ofx(
        make_transaction(amount="0.35", fitid="fit-9", memo="IOF de volta de Loja"),
        make_transaction(amount="-0.35", memo='IOF de "Loja"'),
        buy("Loja"),
        make_transaction(amount="-0.99", fitid="solto", memo='IOF de "Loja"'),
    )

    import_file(client, engine, content)

    assert categories(engine) == ["Educação", "Educação", "Educação", None]


def test_a_payment_never_gets_a_category(client, engine):
    remember(engine, "Pagamento recebido", "Outros")

    body = import_file(client, engine, make_ofx(PAYMENT))

    assert categories(engine) == [None]
    assert [body[name] for name in COUNTS] == [0, 1, 1, 0, 0]


def first_installment(engine, client, *extra: str) -> None:
    import_file(client, engine, make_ofx(buy("Loja - Parcela 1/3"), *extra))
    categorize(engine, "Loja - Parcela 1/3", "Vestuário")
    remember(engine, "Loja", "Mercado")


@pytest.mark.parametrize(
    "later",
    [
        buy("Loja - NuPay - 2/3"),
        buy("Loja - Parcela 2/3", "-9.98"),
        buy("Loja - Parcela 3/3"),
    ],
    ids=["same amount", "other cents", "paid early"],
)
def test_later_installment_prefers_the_first_ones_category(client, engine, later):
    first_installment(engine, client)

    import_file(client, engine, january(later), JANUARY)

    assert categories(engine, JANUARY) == ["Vestuário"]


def test_third_installment_looks_two_statements_back(client, engine):
    first_installment(engine, client)
    february = make_ofx(buy("Loja - Parcela 3/3"), start="20270118", end="20270218")

    import_file(client, engine, february, "2027-02")

    assert categories(engine, "2027-02") == ["Vestuário"]


@pytest.mark.parametrize(
    "later",
    [
        buy("Loja - Parcela 2/3", fitid="outro"),
        buy("Loja - Parcela 2/4"),
        buy("Loja - Parcela 1/3"),
        buy("Loja"),
    ],
    ids=["fitid", "count", "another first", "no installment"],
)
def test_what_is_not_a_later_installment_uses_the_memory(client, engine, later):
    first_installment(engine, client)

    import_file(client, engine, january(later), JANUARY)

    assert categories(engine, JANUARY) == ["Mercado"]


def test_installment_of_another_merchant_is_not_inherited(client, engine):
    first_installment(engine, client)

    import_file(client, engine, january(buy("Outra - Parcela 2/3")), JANUARY)

    assert categories(engine, JANUARY) == [None]


def test_only_the_first_installment_is_inherited(client, engine):
    import_file(client, engine, make_ofx(buy("Loja - Parcela 2/3")))
    categorize(engine, "Loja - Parcela 2/3", "Vestuário")
    february = make_ofx(buy("Loja - Parcela 3/3"), start="20270118", end="20270218")

    import_file(client, engine, february, "2027-02")

    assert categories(engine, "2027-02") == [None]


def test_first_installment_on_another_card_is_not_inherited(client, engine):
    remember(engine, "Loja", "Mercado")
    with UserSession(engine, LOCAL_USER_ID) as session:
        merchant_id = session.scalars(select(Merchant.id)).one()
        clothes_id = category_id(session, "Vestuário")
    add_other_card_statement(
        engine,
        Transaction(
            merchant_id=merchant_id,
            category_id=clothes_id,
            fitid="fit-1",
            posted_on=date(2026, 12, 1),
            description="Loja - Parcela 1/3",
            amount_cents=1000,
            type=TransactionType.PURCHASE,
            installment_number=1,
            installment_count=3,
        ),
    )

    import_file(client, engine, january(buy("Loja - Parcela 2/3")), JANUARY)

    assert categories(engine, JANUARY) == ["Mercado"]


def test_two_possible_first_installments_are_ambiguous(client, engine):
    first_installment(engine, client, buy("Loja - Parcela 1/3"))
    categorize(engine, "Loja - Parcela 1/3", "Vestuário", position=1)

    import_file(client, engine, january(buy("Loja - Parcela 2/3")), JANUARY)

    assert categories(engine, JANUARY) == ["Mercado"]


def test_two_later_installments_of_one_first_are_ambiguous(client, engine):
    first_installment(engine, client)
    later = buy("Loja - Parcela 2/3")

    import_file(client, engine, january(later, later), JANUARY)

    assert categories(engine, JANUARY) == ["Mercado", "Mercado"]


def test_uncategorized_first_installment_falls_back_to_the_memory(client, engine):
    first_installment(engine, client)
    categorize(engine, "Loja - Parcela 1/3", None)

    import_file(client, engine, january(buy("Loja - Parcela 2/3")), JANUARY)

    assert categories(engine, JANUARY) == ["Mercado"]


def test_installments_of_one_file_follow_its_first(client, engine):
    """The first one is kept, and only then can the others know its category."""
    first = buy("Loja - Parcela 1/3", "-10.02")
    import_file(client, engine, make_ofx(first))
    categorize(engine, "Loja - Parcela 1/3", "Vestuário")
    remember(engine, "Loja", "Mercado")

    content = make_ofx(buy("Loja - Parcela 3/3"), first, buy("Loja - Parcela 2/3"))
    import_file(client, engine, content, replace=True)

    assert categories(engine) == ["Vestuário"] * 3


def test_the_iof_of_a_later_installment_gets_what_it_inherits(client, engine):
    first_installment(engine, client)
    iof = make_transaction(amount="-0.35", fitid="fit-1", memo='IOF de "Loja"')

    import_file(client, engine, january(iof, buy("Loja - Parcela 2/3")), JANUARY)

    assert categories(engine, JANUARY) == ["Vestuário", "Vestuário"]


def test_a_first_installment_left_out_by_the_replacement_is_gone(client, engine):
    first_installment(engine, client)

    content = make_ofx(buy("Loja - Parcela 2/3"))
    import_file(client, engine, content, replace=True)

    assert categories(engine) == ["Mercado"]


# Refunds and discounts


REFUND = buy("Estorno de Loja", "4.00")


@pytest.mark.parametrize("memo", ["Loja", "Loja - Parcela 1/3", "Loja - Parcela 2/3"])
def test_a_refund_inherits_from_an_earlier_purchase(client, engine, memo):
    import_file(client, engine, make_ofx(buy(memo)))
    categorize(engine, memo, "Vestuário")
    remember(engine, "Estorno de Loja", "Mercado")

    import_file(client, engine, january(REFUND), JANUARY)

    assert categories(engine, JANUARY) == ["Vestuário"]


def test_a_discount_follows_the_lowest_installment_imported(client, engine):
    import_file(client, engine, make_ofx(buy("Loja - Parcela 2/4")))
    categorize(engine, "Loja - Parcela 2/4", "Vestuário")
    remember(engine, "Loja", "Mercado")

    content = january(REFUND, buy("Loja - Parcela 4/4"), buy("Loja - Parcela 3/4"))
    import_file(client, engine, content, JANUARY)

    assert categories(engine, JANUARY) == ["Vestuário", "Mercado", "Mercado"]


def test_a_discount_follows_what_the_installment_of_its_file_inherits(client, engine):
    first_installment(engine, client)
    content = make_ofx(
        REFUND, buy("Loja - Parcela 2/3"), start="20261018", end="20261118"
    )

    # The first one is in a later statement, so the source is the second.
    import_file(client, engine, content, "2026-11")

    assert categories(engine, "2026-11") == ["Vestuário", "Vestuário"]


@pytest.mark.parametrize(
    "purchases",
    [
        [buy("Loja", fitid="outro")],
        [buy("Loja"), buy("Loja")],
        [buy("Loja"), buy("Outra")],
        [buy("Loja"), buy("Loja - Parcela 1/3")],
        [buy("Loja - Parcela 1/3"), buy("Outra - Parcela 2/3")],
        [buy("Loja - Parcela 1/3"), buy("Loja - Parcela 2/4")],
        [buy("Loja - Parcela 1/3"), buy("Loja - Parcela 1/3")],
        [buy("Loja", "0.00")],
        [buy("Loja", "1.00")],
    ],
    ids=[
        "fitid",
        "equal",
        "merchants",
        "plain and installment",
        "installments of two merchants",
        "counts",
        "repeated number",
        "zero",
        "another refund",
    ],
)
def test_a_refund_without_exactly_one_purchase_uses_the_memory(
    client, engine, purchases
):
    for name in ("Loja", "Outra"):
        remember(engine, name, "Vestuário")
    remember(engine, "Estorno de Loja", "Mercado")

    import_file(client, engine, make_ofx(REFUND, *purchases))

    assert categories(engine)[0] == "Mercado"


def test_an_earlier_refund_does_not_make_the_purchase_ambiguous(client, engine):
    import_file(client, engine, make_ofx(buy("Loja"), REFUND))
    categorize(engine, "Loja", "Vestuário")

    import_file(client, engine, january(REFUND), JANUARY)

    assert categories(engine, JANUARY) == ["Vestuário"]


def test_a_zero_amount_is_not_a_refund(client, engine):
    import_file(client, engine, make_ofx(buy("Loja")))
    categorize(engine, "Loja", "Vestuário")

    import_file(client, engine, january(buy("Estorno de Loja", "0.00")), JANUARY)

    assert categories(engine, JANUARY) == [None]


def test_a_refund_ignores_a_purchase_of_a_later_statement(client, engine):
    import_file(client, engine, january(buy("Loja")), JANUARY)
    categorize(engine, "Loja", "Vestuário")

    import_file(client, engine, make_ofx(REFUND))

    assert categories(engine) == [None]


def test_a_refund_ignores_the_purchase_of_another_card(client, engine):
    with UserSession(engine, LOCAL_USER_ID) as session:
        clothes_id = category_id(session, "Vestuário")
    add_other_card_statement(
        engine,
        Transaction(
            category_id=clothes_id,
            fitid="fit-1",
            posted_on=date(2026, 12, 1),
            description="Loja",
            amount_cents=1000,
            type=TransactionType.PURCHASE,
        ),
    )

    import_file(client, engine, january(REFUND), JANUARY)

    assert categories(engine, JANUARY) == [None]


def test_a_refund_of_an_uncategorized_purchase_uses_the_memory(client, engine):
    remember(engine, "Estorno de Loja", "Mercado")

    import_file(client, engine, make_ofx(buy("Loja"), REFUND))

    assert categories(engine) == [None, "Mercado"]


def test_a_replacement_keeps_refunds_and_links_the_new_ones(client, engine):
    import_file(client, engine, make_ofx(buy("Loja"), REFUND))
    categorize(engine, "Loja", "Vestuário")
    categorize(engine, "Estorno de Loja", "Pets")
    other = buy("Estorno de Loja", "1.00")

    # The purchase of the replaced statement must not count beside the new one.
    import_file(client, engine, make_ofx(other, REFUND, buy("Loja")), replace=True)

    assert categories(engine) == ["Vestuário", "Pets", "Vestuário"]


def test_the_preview_counts_what_is_inherited(client, engine):
    import_file(client, engine, make_ofx(buy("Loja - Parcela 1/3")))
    categorize(engine, "Loja - Parcela 1/3", "Vestuário")
    content = january(REFUND, buy("Loja - Parcela 2/3"), buy("Nova", fitid="n"))

    counts = preview(client, content)
    import_file(client, engine, content, JANUARY)

    assert categories(engine, JANUARY) == ["Vestuário", "Vestuário", None]
    assert (counts["categorized_count"], counts["uncategorized_count"]) == (2, 1)


# Replacement


def test_replacement_keeps_the_work_on_equal_transactions(client, engine):
    old = [
        buy("Loja", fitid="a"),
        buy("Removida", fitid="b"),
        buy("Some", fitid="c"),
        ADJUSTMENT,
        buy("Valor", "-1.00", "d"),
        buy("Fitid", fitid="e"),
    ]
    import_file(client, engine, make_ofx(*old))
    categorize(engine, "Loja", "Pets", ("viagem", "casa"))
    categorize(engine, "Removida", None, ("sem",))
    categorize(engine, "Some", "Pets", ("perdida",))
    categorize(engine, "Ajuste a crédito", "Outros")
    categorize(engine, "Valor", "Pets", ("valor",))
    categorize(engine, "Fitid", "Pets", ("fitid",))
    for merchant in ("Loja", "Removida", "Valor", "Fitid"):
        remember(engine, merchant, "Mercado")
    content = make_ofx(
        buy("Valor", "-1.01", "d"),
        buy("Fitid", fitid="f"),
        ADJUSTMENT,
        buy("Removida", fitid="b"),
        buy("Loja", fitid="a"),
        PAYMENT,
    )
    before = dump(engine)

    previewed = preview(client, content)
    assert dump(engine) == before
    replaced = import_file(client, engine, content, replace=True)

    assert categories(engine) == ["Mercado", "Mercado", "Outros", None, "Pets", None]
    assert tags(engine) == [[], [], [], ["sem"], ["casa", "viagem"], []]
    assert {name: previewed[name] for name in COUNTS} == {
        name: replaced[name] for name in COUNTS
    }
    assert_counts_match_the_database(engine, replaced)
    after = dump(engine)
    assert len(after["statements"]) == 1
    assert len(after["transactions"]) == 6
    # The merchant that lost its transactions stays, and so do the tags.
    assert after["merchants"] == before["merchants"]
    assert after["tags"] == before["tags"]


def test_replacement_does_not_categorize_a_payment(client, engine):
    import_file(client, engine, make_ofx(PAYMENT))
    categorize(engine, "Pagamento recebido", "Outros")

    import_file(client, engine, make_ofx(PAYMENT, buy("Nova")), replace=True)

    assert categories(engine) == [None, None]


def test_equal_transactions_of_another_month_are_not_the_replaced_ones(client, engine):
    import_file(client, engine, january(buy("Loja")), JANUARY)
    categorize(engine, "Loja", "Pets", ("casa",))
    import_file(client, engine, make_ofx(buy("Outra")))

    import_file(client, engine, make_ofx(buy("Loja")), replace=True)

    assert categories(engine) == [None]
    assert tags(engine) == [[]]


def test_replacement_leaves_the_other_months_alone(client, engine):
    import_file(client, engine, make_ofx(buy("Loja")))
    other = january(buy("Loja"))
    import_file(client, engine, other, JANUARY)
    categorize(engine, "Loja", "Pets", ("casa",), position=1)

    import_file(client, engine, make_ofx(buy("Loja"), buy("Nova")), replace=True)

    assert_stored_like_the_file(engine, JANUARY, other)
    assert categories(engine, JANUARY) == ["Pets"]
    assert tags(engine, JANUARY) == [["casa"]]


def test_repeated_equal_transactions_pair_in_file_order(client, engine):
    import_file(client, engine, make_ofx(buy("Loja"), buy("Loja")))
    categorize(engine, "Loja", "Pets", ("um",), position=0)
    categorize(engine, "Loja", None, ("dois",), position=1)
    remember(engine, "Loja", "Mercado")

    three = make_ofx(buy("Loja"), buy("Loja"), buy("Loja"))
    import_file(client, engine, three, replace=True)

    # The third one is new, so it follows the import rules.
    assert categories(engine) == ["Pets", None, "Mercado"]
    assert tags(engine) == [["um"], ["dois"], []]

    import_file(client, engine, make_ofx(buy("Loja")), replace=True)

    assert categories(engine) == ["Pets"]
    assert tags(engine) == [["um"]]


def test_kept_category_wins_over_the_first_installment(client, engine):
    first_installment(engine, client)
    later = buy("Loja - Parcela 2/3")
    import_file(client, engine, january(later), JANUARY)
    categorize(engine, "Loja - Parcela 2/3", "Pets")

    import_file(client, engine, january(later, buy("Nova")), JANUARY, replace=True)

    assert categories(engine, JANUARY) == ["Pets", None]


def test_iof_on_replacement_is_kept_or_follows_the_kept_purchase(client, engine):
    old_iof = make_transaction(amount="-0.35", memo='IOF de "Loja"')
    new_iof = make_transaction(amount="-0.20", memo='IOF de "Loja"')
    import_file(client, engine, make_ofx(buy("Loja"), old_iof))
    categorize(engine, "Loja", "Pets")
    categorize(engine, 'IOF de "Loja"', "Outros", ("imposto",))
    remember(engine, "Loja", "Mercado")

    import_file(client, engine, make_ofx(new_iof, buy("Loja"), old_iof), replace=True)

    assert categories(engine) == ["Pets", "Pets", "Outros"]
    assert tags(engine) == [[], [], ["imposto"]]


FAILURES = {
    "late transaction": (
        "BEFORE INSERT ON transactions WHEN NEW.description = 'Última'"
    ),
    "tags": "BEFORE INSERT ON transaction_tags",
    "iof link": "BEFORE UPDATE OF iof_source_id ON transactions",
}


@pytest.mark.parametrize("trigger", FAILURES.values(), ids=FAILURES.keys())
def test_failure_in_the_middle_of_a_replacement_changes_nothing(
    client, engine, trigger
):
    iof = make_transaction(amount="-0.35", memo='IOF de "Loja"')
    old = make_ofx(buy("Loja"), iof, buy("Some", fitid="s"))
    import_file(client, engine, old)
    categorize(engine, "Loja", "Pets", ("casa",))
    remember(engine, "Some", "Mercado")
    before = dump(engine)
    with engine.begin() as connection:
        connection.execute(
            text(f"CREATE TRIGGER fail {trigger} BEGIN SELECT RAISE(ABORT, 'x'); END")
        )
    content = make_ofx(buy("Loja"), iof, buy("Nova", fitid="n"), buy("Última"))

    response = post(client, IMPORT, content, month=DECEMBER, replace=True)

    # An unexpected failure is still a 500, not disguised as a user error.
    assert response.status_code == 500
    assert dump(engine) == before

    with engine.begin() as connection:
        connection.execute(text("DROP TRIGGER fail"))
    import_file(client, engine, content, replace=True)
    assert categories(engine) == ["Pets", None, None, None]


# Concurrency and database state


def test_simultaneous_imports_of_one_month_store_one(client, engine):
    files = [make_ofx(buy(f"Loja {number}")) for number in range(4)]

    with ThreadPoolExecutor(len(files)) as pool:
        responses = list(
            pool.map(lambda f: post(client, IMPORT, f, month=DECEMBER), files)
        )

    assert sorted(r.status_code for r in responses) == [201, 409, 409, 409]
    assert {r.json()["code"] for r in responses if r.status_code == 409} == {
        "month_imported"
    }
    assert len(stored(engine)) == 1


def test_simultaneous_replacements_run_one_after_the_other(client, engine):
    import_file(client, engine, make_ofx(buy("Loja")))
    categorize(engine, "Loja", "Pets")
    files = [make_ofx(buy("Loja"), buy(f"Loja {number}")) for number in range(4)]

    with ThreadPoolExecutor(len(files)) as pool:
        responses = list(
            pool.map(
                lambda f: post(client, IMPORT, f, month=DECEMBER, replace=True), files
            )
        )

    assert [r.status_code for r in responses] == [201] * 4
    assert categories(engine) == ["Pets", None]


def test_unique_conflict_is_a_clear_error(client, engine):
    # Stands for a writer that does not take the lock first.
    with engine.begin() as connection:
        connection.execute(
            text(
                "CREATE TRIGGER other BEFORE INSERT ON statements BEGIN "
                "INSERT INTO statements "
                "(user_id, card_id, month, period_start, period_end, file_hash) "
                "VALUES (NEW.user_id, NEW.card_id, NEW.month, NEW.period_start, "
                "NEW.period_end, 'x'); END"
            )
        )
    before = dump(engine)

    response = post(client, IMPORT, make_ofx(buy("Loja")), month=DECEMBER)

    assert_error(
        response,
        409,
        "import_conflict",
        "Outra importação terminou antes desta. Envie o arquivo de novo.",
    )
    assert dump(engine) == before


def test_preview_does_not_need_the_write_lock(client, engine):
    with engine.connect() as other:
        other.execute(text("UPDATE cards SET name = name"))

        assert preview(client, make_ofx(buy("Loja")))["situation"] == "new"


def test_locked_database_is_a_clear_error(client, engine):
    @event.listens_for(app.state.engine, "connect")
    def do_not_wait(connection, _record):
        connection.execute("PRAGMA busy_timeout=20")

    with engine.connect() as other:
        other.execute(text("UPDATE cards SET name = name"))
        response = post(client, IMPORT, make_ofx(buy("Loja")), month=DECEMBER)

    assert_error(
        response,
        503,
        "database_busy",
        "O banco de dados está ocupado. Tente de novo.",
    )


@pytest.mark.parametrize("path", [PREVIEW, IMPORT])
def test_database_without_migrations_is_a_clear_error(path):
    with TestClient(app, LOCAL, raise_server_exceptions=False) as client:
        response = post(client, path, make_ofx(buy("Loja")), month=DECEMBER)

    assert_error(
        response,
        503,
        "database_not_ready",
        "O banco de dados não está pronto. Rode make migrate.",
    )


def test_statement_content_stays_out_of_responses_and_logs(client, engine, caplog):
    with engine.begin() as connection:
        connection.execute(
            text(
                "CREATE TRIGGER fail BEFORE INSERT ON transactions "
                "BEGIN SELECT RAISE(ABORT, 'x'); END"
            )
        )
    errors = []
    content = make_ofx(buy("Loja Secreta", "-98765.43", "fit-secreto"))

    with (
        caplog.at_level(logging.DEBUG),
        TestClient(app, LOCAL) as raising_client,
        pytest.raises(Exception) as raised,  # noqa: B017 - any type may leak
    ):
        post(raising_client, IMPORT, content, month=DECEMBER)
    errors.extend(traceback.format_exception(raised.value))
    errors.append(post(client, IMPORT, content, month=DECEMBER).text)
    errors.append(caplog.text)

    for secret in ("Secreta", "9876543", "98765.43", "secreto"):
        assert not any(secret in error for error in errors)


# What is accepted


@pytest.mark.parametrize("path", [PREVIEW, IMPORT])
@pytest.mark.parametrize(
    ("content", "detail"),
    [
        (b"", "O arquivo está vazio."),
        (b"nada", "O arquivo não é um OFX no formato esperado."),
        (make_ofx(), "A fatura não tem lançamentos."),
    ],
)
def test_unusable_files_are_refused(client, engine, path, content, detail):
    before = dump(engine)

    response = post(client, path, content, month=DECEMBER)

    assert_error(response, 422, "invalid_file", detail)
    assert dump(engine) == before


@pytest.mark.parametrize("path", [PREVIEW, IMPORT])
@pytest.mark.parametrize(
    "month",
    [
        "",
        "2026",
        "202612",
        "2026-W01",
        "2026-13",
        "0000-01",
        "2026-1",
        "2026-12-01",
        "２０２６-12",
    ],
)
def test_malformed_months_are_refused(client, path, month):
    response = post(client, path, make_ofx(buy("Loja")), month=month)

    assert_error(response, 422, "invalid_month", "Informe o mês no formato AAAA-MM.")


def test_the_import_requires_a_month(client):
    response = post(client, IMPORT, make_ofx(buy("Loja")))

    assert_error(response, 422, "invalid_month", "Informe o mês no formato AAAA-MM.")


@pytest.mark.parametrize("replace", ["talvez", ""])
def test_an_invalid_flag_is_refused_without_echoing_it(client, engine, replace):
    before = dump(engine)

    response = post(
        client, IMPORT, make_ofx(buy("Loja")), month=DECEMBER, replace=replace
    )

    assert_error(
        response,
        422,
        "invalid_request",
        "A requisição tem um campo ausente ou inválido.",
    )
    assert dump(engine) == before


@pytest.mark.parametrize("path", [PREVIEW, IMPORT])
@pytest.mark.parametrize("month", ["2026-10", "2027-02", "2025-12"])
def test_months_away_from_the_period_are_refused(client, path, month):
    response = post(client, path, make_ofx(buy("Loja")), month=month)

    assert_error(
        response,
        422,
        "invalid_month",
        "O mês não combina com o período da fatura.",
    )


@pytest.mark.parametrize("month", ["2026-11", DECEMBER, JANUARY])
def test_months_around_the_period_are_accepted(client, engine, month):
    import_file(client, engine, make_ofx(buy("Loja")), month)


def test_a_period_at_the_end_of_the_calendar_is_not_an_error(client):
    content = make_ofx(buy("Loja"), start="99991120", end="99991220")

    assert preview(client, content)["suggested_month"] == "9999-12"


@pytest.mark.parametrize("path", [PREVIEW, IMPORT])
@pytest.mark.parametrize("content_type", [None, "text/plain", "multipart/form-data"])
def test_other_content_types_are_refused(client, path, content_type):
    """Without this, another website could post a file with a simple request."""
    headers = {} if content_type is None else {"Content-Type": content_type}
    response = client.post(
        path,
        content=make_ofx(buy("Loja")),
        params={"month": DECEMBER},
        headers=headers,
    )

    assert_error(
        response,
        415,
        "invalid_content_type",
        "Envie o arquivo OFX no corpo da requisição.",
    )


@pytest.mark.parametrize("path", [PREVIEW, IMPORT])
@pytest.mark.parametrize("declared", [None, b"10"], ids=["absent", "lying"])
def test_reading_stops_at_the_limit_whatever_the_declared_length(path, declared):
    chunk = b"x" * (1024 * 1024)
    received = 0
    sent = []

    async def receive() -> dict:
        nonlocal received
        received += 1
        # Endless: only the limit makes it stop.
        assert received < 20
        return {"type": "http.request", "body": chunk, "more_body": True}

    async def send(message: dict) -> None:
        sent.append(message)

    headers = [
        (b"host", b"127.0.0.1:8000"),
        (b"content-type", b"application/octet-stream"),
    ]
    if declared is not None:
        headers.append((b"content-length", declared))
    scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": "POST",
        "scheme": "http",
        "path": path,
        "raw_path": path.encode(),
        "root_path": "",
        "query_string": b"month=2026-12",
        "headers": headers,
        "client": ("127.0.0.1", 1),
        "server": ("127.0.0.1", 8000),
    }

    asyncio.run(app(scope, receive, send))

    assert sent[0]["status"] == 413
    assert received == MAX_FILE_BYTES // len(chunk) + 1


def test_a_file_at_the_limit_is_read_and_one_byte_more_is_not(client):
    at_limit = post(client, PREVIEW, b"x" * MAX_FILE_BYTES)
    over = post(client, PREVIEW, b"x" * (MAX_FILE_BYTES + 1))

    assert at_limit.json()["code"] == "invalid_file"
    assert at_limit.json()["detail"] == "O arquivo não é um OFX no formato esperado."
    assert_error(over, 413, "file_too_large", "O arquivo passa do limite de 5 MB.")
