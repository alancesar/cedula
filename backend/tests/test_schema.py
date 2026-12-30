from datetime import date

import pytest
from sqlalchemy import delete, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models import (
    ADJUSTMENTS_KEY,
    Card,
    Category,
    Merchant,
    Statement,
    Tag,
    Transaction,
    TransactionType,
    transaction_tags,
)


def nubank_id(session: Session) -> int:
    return session.scalars(select(Card.id).where(Card.name == "Nubank")).one()


def make_statement(session: Session, **overrides) -> Statement:
    values = {
        "card_id": nubank_id(session),
        "month": date(2026, 12, 1),
        "period_start": date(2026, 11, 18),
        "period_end": date(2026, 12, 18),
        "file_hash": "a" * 64,
    }
    return Statement(**values | overrides)


def make_transaction(statement: Statement, **overrides) -> Transaction:
    values = {
        "statement_id": statement.id,
        "fitid": "fitid-1",
        "posted_on": date(2026, 12, 5),
        "description": "Loja Exemplo",
        "amount_cents": 1050,
        "type": TransactionType.PURCHASE,
    }
    return Transaction(**values | overrides)


def add(session: Session, entity):
    session.add(entity)
    session.flush()
    return entity


def count(session: Session, table) -> int:
    return session.scalars(select(func.count()).select_from(table)).one()


@pytest.fixture
def statement(session: Session) -> Statement:
    return add(session, make_statement(session))


def test_rejects_second_statement_for_same_card_and_month(session, statement):
    session.add(make_statement(session, file_hash="b" * 64))

    with pytest.raises(IntegrityError, match="statements.card_id, statements.month"):
        session.flush()


def test_accepts_another_month_and_another_card(session, statement):
    other_card = add(session, Card(name="Outro cartão"))
    add(session, make_statement(session, month=date(2027, 1, 1), file_hash="b" * 64))
    add(session, make_statement(session, card_id=other_card.id, file_hash="c" * 64))

    assert count(session, Statement) == 3


def test_rejects_repeated_file_hash(session, statement):
    session.add(make_statement(session, month=date(2027, 1, 1)))

    with pytest.raises(IntegrityError, match="statements.file_hash"):
        session.flush()


@pytest.mark.parametrize(
    ("overrides", "constraint"),
    [
        ({"month": date(2026, 12, 2)}, "ck_statements_month_first_day"),
        ({"period_end": date(2026, 11, 17)}, "ck_statements_period_order"),
    ],
)
def test_rejects_invalid_statement_dates(session, overrides, constraint):
    session.add(make_statement(session, **overrides))

    with pytest.raises(IntegrityError, match=constraint):
        session.flush()


@pytest.mark.parametrize(
    ("number", "total"), [(1, None), (None, 3), (0, 3), (-1, 3), (4, 3)]
)
def test_rejects_invalid_installment(session, statement, number, total):
    session.add(
        make_transaction(statement, installment_number=number, installment_count=total)
    )

    with pytest.raises(IntegrityError, match="ck_transactions_installment"):
        session.flush()


@pytest.mark.parametrize(("number", "total"), [(None, None), (1, 1), (1, 3), (3, 3)])
def test_accepts_valid_installment(session, statement, number, total):
    add(
        session,
        make_transaction(statement, installment_number=number, installment_count=total),
    )


def test_rejects_unknown_transaction_type(session, statement):
    values = {
        column.name: getattr(make_transaction(statement), column.name)
        for column in Transaction.__table__.columns
        if column.name not in {"id", "type"}
    }
    columns = ", ".join([*values, "type"])
    params = ", ".join(["?"] * (len(values) + 1))
    values["posted_on"] = values["posted_on"].isoformat()

    with pytest.raises(IntegrityError, match="ck_transactions_type"):
        session.connection().exec_driver_sql(
            f"INSERT INTO transactions ({columns}) VALUES ({params})",
            (*values.values(), "unknown"),
        )


@pytest.mark.parametrize(
    "kind",
    [
        TransactionType.PURCHASE,
        TransactionType.CREDIT_ADJUSTMENT,
        TransactionType.PAYMENT,
    ],
)
def test_only_iof_can_point_to_a_purchase(session, statement, kind):
    purchase = add(session, make_transaction(statement))
    session.add(make_transaction(statement, type=kind, iof_source_id=purchase.id))

    with pytest.raises(IntegrityError, match="ck_transactions_iof_source"):
        session.flush()


def test_iof_can_repeat_the_fitid_of_its_purchase(session, statement):
    purchase = add(session, make_transaction(statement))
    for kind in (TransactionType.IOF, TransactionType.IOF_REFUND):
        add(session, make_transaction(statement, type=kind, iof_source_id=purchase.id))

    assert count(session, Transaction) == 3


def test_application_connections_enforce_foreign_keys(session, statement):
    session.add(make_transaction(statement, category_id=9999))

    with pytest.raises(IntegrityError, match="FOREIGN KEY"):
        session.flush()


def test_removing_a_category_uncategorizes_transactions_and_merchants(
    session, statement
):
    category = add(session, Category(name="Temporária"))
    merchant = add(session, Merchant(name="Loja Exemplo", category_id=category.id))
    transaction = add(
        session,
        make_transaction(statement, category_id=category.id, merchant_id=merchant.id),
    )

    session.execute(delete(Category).where(Category.id == category.id))
    session.expire_all()

    assert transaction.category_id is None
    assert merchant.category_id is None


def test_ajustes_keeps_its_identity_after_a_rename(session):
    by_key = select(Category).where(Category.system_key == ADJUSTMENTS_KEY)
    category = session.scalars(by_key).one()
    category_id = category.id

    category.name = "Créditos"
    session.commit()
    session.expire_all()

    renamed = session.scalars(by_key).one()
    assert (renamed.id, renamed.name) == (category_id, "Créditos")


def test_statement_can_be_replaced_or_kept_in_one_transaction(session, statement):
    tag = add(session, Tag(name="viagem"))
    purchase = add(session, make_transaction(statement, tags=[tag]))
    iof = make_transaction(
        statement, type=TransactionType.IOF, iof_source_id=purchase.id, tags=[tag]
    )
    add(session, iof)
    session.commit()

    def replace() -> None:
        session.execute(delete(Statement).where(Statement.id == statement.id))
        add(session, make_statement(session, file_hash="b" * 64))

    replace()
    assert count(session, Transaction) == 0
    assert count(session, transaction_tags) == 0

    session.rollback()
    assert session.scalars(select(Statement.file_hash)).all() == ["a" * 64]
    assert count(session, Transaction) == 2
    assert count(session, transaction_tags) == 2

    replace()
    session.commit()
    assert session.scalars(select(Statement.file_hash)).all() == ["b" * 64]
    assert count(session, Tag) == 1
