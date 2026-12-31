from collections import defaultdict, deque
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import date
from enum import StrEnum

from sqlalchemy import delete, insert, select
from sqlalchemy.orm import Session

from app.database import take_write_lock
from app.errors import ApiError
from app.interpretation import (
    Charge,
    Installment,
    InterpretedTransaction,
    first_charge,
    interpret_transactions,
)
from app.models import (
    ADJUSTMENTS_KEY,
    Card,
    Category,
    Merchant,
    Statement,
    Transaction,
    TransactionType,
    transaction_tags,
)
from app.months import month_number
from app.ofx import InvalidOfxError, ParsedStatement

# The only card in V1, created by the first migration.
CARD_NAME = "Nubank"

MONTH_NAMES = (
    "janeiro",
    "fevereiro",
    "março",
    "abril",
    "maio",
    "junho",
    "julho",
    "agosto",
    "setembro",
    "outubro",
    "novembro",
    "dezembro",
)

# What makes two transactions equal: FITID, amount and description.
type EqualityKey = tuple[str, int, str]


class Situation(StrEnum):
    NEW = "new"
    REPEATED_FILE = "repeated_file"
    MONTH_IMPORTED = "month_imported"


@dataclass(frozen=True, slots=True)
class Counts:
    # Everything but payments, which are not spending.
    total_cents: int
    transaction_count: int
    payment_count: int
    # Payments have no category, so they are in neither of these.
    categorized_count: int
    uncategorized_count: int


@dataclass(frozen=True, slots=True)
class StoredStatement:
    id: int
    month: date
    period_start: date
    period_end: date
    counts: Counts


@dataclass(frozen=True, slots=True)
class Preview:
    situation: Situation
    counts: Counts
    # The one with the same file, or the one that would be replaced.
    current: StoredStatement | None


@dataclass(frozen=True, slots=True)
class _Kept:
    """What the user did to a transaction of the replaced statement."""

    category_id: int | None
    tag_ids: tuple[int, ...]


@dataclass(frozen=True, slots=True)
class _Planned:
    transaction: InterpretedTransaction
    category_id: int | None
    tag_ids: tuple[int, ...]


@dataclass(frozen=True, slots=True)
class _StoredCharge:
    """A purchase of another statement."""

    category_id: int | None
    month: date


# A position in the new file, or a purchase already imported.
type _Source = int | _StoredCharge


def suggested_month(parsed: ParsedStatement) -> date:
    return parsed.period_end.replace(day=1)


def preview_statement(
    session: Session, parsed: ParsedStatement, month: date
) -> Preview:
    """Says what importing would do, without writing or locking anything."""
    _check(parsed, month)
    card_id = _card_id(session)
    situation, current = _situation(session, card_id, parsed, month)
    if situation is Situation.REPEATED_FILE and current is not None:
        return Preview(situation, current.counts, current)
    plan = _plan(session, card_id, parsed, month, current)
    counts = count_transactions(
        (item.transaction.type, item.transaction.raw.amount_cents, item.category_id)
        for item in plan
    )
    return Preview(situation, counts, current)


def import_statement(
    session: Session, parsed: ParsedStatement, month: date, *, replace: bool
) -> StoredStatement:
    """Stores the statement. The caller owns the transaction, which must be new."""
    _check(parsed, month)
    take_write_lock(session)
    card_id = _card_id(session)
    situation, current = _situation(session, card_id, parsed, month)
    if current is not None:
        if situation is Situation.REPEATED_FILE:
            raise ApiError(
                409,
                situation,
                f"Este arquivo já foi importado na fatura de {_name(current.month)}.",
            )
        if not replace:
            raise ApiError(
                409, situation, f"{_name(month).capitalize()} já tem uma fatura."
            )

    plan = _plan(session, card_id, parsed, month, current)
    if current is not None:
        # Before the insert, because of the unique month. The transactions and
        # their tags go in cascade.
        session.execute(
            delete(Statement).where(Statement.id == current.id),
            execution_options={"synchronize_session": False},
        )
    statement_id = _store(session, card_id, parsed, month, plan)
    return _stored_statement(session, statement_id)


def _check(parsed: ParsedStatement, month: date) -> None:
    if not parsed.transactions:
        # Replacing a month with it would erase everything.
        raise InvalidOfxError("A fatura não tem lançamentos.")
    # Mirrored by monthOptions in frontend/src/lib/statement-text.ts, which offers
    # these months: change both together.
    first, last = month_number(parsed.period_start), month_number(parsed.period_end)
    if not first <= month_number(month) <= last + 1:
        raise ApiError(
            422, "invalid_month", "O mês não combina com o período da fatura."
        )


def _name(month: date) -> str:
    return f"{MONTH_NAMES[month.month - 1]} de {month.year}"


def _card_id(session: Session) -> int:
    return session.scalars(select(Card.id).where(Card.name == CARD_NAME)).one()


def _situation(
    session: Session, card_id: int, parsed: ParsedStatement, month: date
) -> tuple[Situation, StoredStatement | None]:
    same_file = select(Statement.id).where(Statement.file_hash == parsed.file_hash)
    same_month = select(Statement.id).where(
        Statement.card_id == card_id, Statement.month == month
    )
    for situation, query in (
        (Situation.REPEATED_FILE, same_file),
        (Situation.MONTH_IMPORTED, same_month),
    ):
        statement_id = session.scalars(query).one_or_none()
        if statement_id is not None:
            return situation, _stored_statement(session, statement_id)
    return Situation.NEW, None


def _stored_statement(session: Session, statement_id: int) -> StoredStatement:
    row = session.execute(
        select(
            Statement.id, Statement.month, Statement.period_start, Statement.period_end
        ).where(Statement.id == statement_id)
    ).one()
    transactions = session.execute(
        select(
            Transaction.type, Transaction.amount_cents, Transaction.category_id
        ).where(Transaction.statement_id == statement_id)
    )
    return StoredStatement(*row, counts=count_transactions(map(tuple, transactions)))


def count_transactions(
    transactions: Iterable[tuple[TransactionType, int, int | str | None]],
) -> Counts:
    total = payments = categorized = uncategorized = 0
    for type_, amount_cents, category in transactions:
        if type_ is TransactionType.PAYMENT:
            payments += 1
            continue
        total += amount_cents
        if category is None:
            uncategorized += 1
        else:
            categorized += 1
    return Counts(
        total_cents=total,
        transaction_count=payments + categorized + uncategorized,
        payment_count=payments,
        categorized_count=categorized,
        uncategorized_count=uncategorized,
    )


def _plan(
    session: Session,
    card_id: int,
    parsed: ParsedStatement,
    month: date,
    replaced: StoredStatement | None,
) -> list[_Planned]:
    """Decides each transaction's category and tags. Only reads the database."""
    transactions = interpret_transactions(parsed.transactions)
    kept = _match_kept(session, transactions, replaced)
    sources = _purchase_sources(session, card_id, transactions, month, replaced)
    remembered = dict(
        session.execute(select(Merchant.name, Merchant.category_id)).all()
    )
    adjustments_id = session.scalars(
        select(Category.id).where(Category.system_key == ADJUSTMENTS_KEY)
    ).one()

    categories: list[int | None] = []
    for position, transaction in enumerate(transactions):
        category_id = None
        if transaction.type is TransactionType.PAYMENT:
            pass
        elif position in kept:
            # Also when it is None: the user may have removed it on purpose.
            category_id = kept[position].category_id
        elif transaction.type is TransactionType.CREDIT_ADJUSTMENT:
            category_id = adjustments_id
        elif transaction.merchant_name is not None:
            category_id = remembered.get(transaction.merchant_name)
        categories.append(category_id)

    for position, source in sources.items():
        if position not in kept:
            category_id = (
                source.category_id
                if isinstance(source, _StoredCharge)
                else categories[source]
            )
            # Without one, the merchant's memory stays.
            if category_id is not None:
                categories[position] = category_id

    # Last, because the purchase can come after its IOF in the file.
    for position, transaction in enumerate(transactions):
        if transaction.iof_source is not None and position not in kept:
            categories[position] = categories[transaction.iof_source]

    return [
        _Planned(
            transaction,
            category_id,
            kept[position].tag_ids if position in kept else (),
        )
        for position, (transaction, category_id) in enumerate(
            zip(transactions, categories, strict=True)
        )
    ]


def _match_kept(
    session: Session,
    transactions: Sequence[InterpretedTransaction],
    replaced: StoredStatement | None,
) -> dict[int, _Kept]:
    """Maps positions in the new file to the equal transaction being replaced.

    Repeated ones pair in file order. The new file's extra ones are left out.
    """
    if replaced is None:
        return {}
    tag_ids: defaultdict[int, list[int]] = defaultdict(list)
    for transaction_id, tag_id in session.execute(
        select(transaction_tags)
        .join(Transaction)
        .where(Transaction.statement_id == replaced.id)
    ):
        tag_ids[transaction_id].append(tag_id)

    equal: defaultdict[EqualityKey, deque[_Kept]] = defaultdict(deque)
    for id_, fitid, amount_cents, description, category_id in session.execute(
        select(
            Transaction.id,
            Transaction.fitid,
            Transaction.amount_cents,
            Transaction.description,
            Transaction.category_id,
        )
        .where(Transaction.statement_id == replaced.id)
        .order_by(Transaction.id)
    ):
        equal[fitid, amount_cents, description].append(
            _Kept(category_id, tuple(tag_ids[id_]))
        )

    kept = {}
    for position, transaction in enumerate(transactions):
        raw = transaction.raw
        candidates = equal.get((raw.fitid, raw.amount_cents, raw.description))
        if candidates:
            kept[position] = candidates.popleft()
    return kept


def _purchase_sources(
    session: Session,
    card_id: int,
    transactions: Sequence[InterpretedTransaction],
    month: date,
    replaced: StoredStatement | None,
) -> dict[int, _Source]:
    """Maps later installments and refunds to the charge whose category they take.

    That is the first installment, and for a refund, or a discount for paying early,
    its purchase in the same or an earlier statement. The installments come first,
    because a refund can take what one of them inherited.
    """
    charges: defaultdict[str, list[Charge[_Source]]] = defaultdict(list)
    later: list[int] = []
    refunds: list[int] = []
    for position, transaction in enumerate(transactions):
        name, installment = transaction.merchant_name, transaction.installment
        if name is None:
            continue
        if transaction.raw.amount_cents > 0:
            charges[transaction.raw.fitid].append(Charge(position, name, installment))
            if installment is not None and installment.number > 1:
                later.append(position)
        elif transaction.raw.amount_cents < 0:
            refunds.append(position)
    if not later and not refunds:
        return {}

    fitids = {transactions[position].raw.fitid for position in later + refunds}
    query = (
        select(
            Transaction.fitid,
            Transaction.category_id,
            Statement.month,
            Merchant.name,
            Transaction.installment_number,
            Transaction.installment_count,
        )
        .select_from(Transaction)
        .join(Merchant, Transaction.merchant_id == Merchant.id)
        .join(Statement, Transaction.statement_id == Statement.id)
        .where(Statement.card_id == card_id, Transaction.amount_cents > 0)
    )
    if replaced is not None:
        # Its purchases are the ones in the file, or no longer exist.
        query = query.where(Statement.id != replaced.id)
    # The FITIDs are compared here: a file can have more than a query accepts.
    for fitid, category_id, stored_month, name, number, count in session.execute(query):
        if fitid in fitids:
            charges[fitid].append(
                Charge(
                    _StoredCharge(category_id, stored_month),
                    name,
                    None if number is None else Installment(number, count),
                )
            )

    firsts = {fitid: first_charge(charges[fitid]) for fitid in fitids}
    purchases = {
        fitid: first_charge(
            charge
            for charge in charges[fitid]
            if not isinstance(charge.key, _StoredCharge) or charge.key.month <= month
        )
        for fitid in fitids
    }
    sources: dict[int, _Source] = {}
    for position in later:
        first = firsts[transactions[position].raw.fitid]
        if first is not None and first.installment is not None:
            # Without the first one, the others have nothing to inherit.
            if first.installment.number == 1:
                sources[position] = first.key
    for position in refunds:
        purchase = purchases[transactions[position].raw.fitid]
        if purchase is not None:
            sources[position] = purchase.key
    return sources


def _store(
    session: Session,
    card_id: int,
    parsed: ParsedStatement,
    month: date,
    plan: Sequence[_Planned],
) -> int:
    statement = Statement(
        card_id=card_id,
        month=month,
        period_start=parsed.period_start,
        period_end=parsed.period_end,
        file_hash=parsed.file_hash,
    )
    session.add(statement)
    session.flush()

    merchant_ids = _merchant_ids(session, plan)
    rows = []
    for item in plan:
        raw, installment = item.transaction.raw, item.transaction.installment
        rows.append(
            Transaction(
                statement_id=statement.id,
                merchant_id=merchant_ids.get(item.transaction.merchant_name),
                category_id=item.category_id,
                fitid=raw.fitid,
                posted_on=raw.posted_on,
                description=raw.description,
                amount_cents=raw.amount_cents,
                type=item.transaction.type,
                installment_number=installment.number if installment else None,
                installment_count=installment.count if installment else None,
            )
        )
    session.add_all(rows)
    session.flush()

    # Only now does every purchase have an id.
    for row, item in zip(rows, plan, strict=True):
        if item.transaction.iof_source is not None:
            row.iof_source_id = rows[item.transaction.iof_source].id
    session.flush()

    links = [
        {"transaction_id": row.id, "tag_id": tag_id}
        for row, item in zip(rows, plan, strict=True)
        for tag_id in item.tag_ids
    ]
    if links:
        session.execute(insert(transaction_tags), links)
    return statement.id


def _merchant_ids(session: Session, plan: Sequence[_Planned]) -> dict[str | None, int]:
    """The id of every merchant, by exact name, creating the missing ones."""
    ids: dict[str | None, int] = dict(
        session.execute(select(Merchant.name, Merchant.id)).all()
    )
    # A dict instead of a set, to create them in file order.
    names = dict.fromkeys(item.transaction.merchant_name for item in plan)
    missing = [
        Merchant(name=name) for name in names if name is not None and name not in ids
    ]
    session.add_all(missing)
    session.flush()
    return ids | {merchant.name: merchant.id for merchant in missing}
