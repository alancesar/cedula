from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass

from sqlalchemy import bindparam, delete, insert, select, update
from sqlalchemy.orm import Session

from app.database import take_write_lock
from app.errors import ApiError, invalid_request
from app.listing import find_category
from app.models import (
    Merchant,
    Statement,
    Tag,
    Transaction,
    TransactionType,
    transaction_tags,
)
from app.refs import make_ref
from app.tags import clean_tags, tag_key, unknown_tag


@dataclass(frozen=True, slots=True)
class _Stored:
    id: int
    ref: str
    type: TransactionType
    merchant_id: int | None
    category_id: int | None
    iof_source_id: int | None


@dataclass(frozen=True, slots=True)
class CategoryChange:
    # Transactions whose category is now another one, IOF lines included.
    changed_count: int
    # Refs of the same merchants' other purchases, left as they were.
    older_uncategorized: list[str]
    older_other_category: list[str]


def change_category(
    session: Session, refs: Sequence[str], category: str | None
) -> CategoryChange:
    """Sets or, with None, removes the category of the transactions.

    The purchases' IOF lines and the merchants' memory follow. The caller owns the
    transaction, which must be new.
    """
    take_write_lock(session)
    stored = _load(session)
    chosen = _choose(stored, refs)
    category_id = None if category is None else find_category(session, category)

    chosen_ids = {transaction.id for transaction in chosen}
    changed = [
        transaction
        for transaction in stored
        if (transaction.id in chosen_ids or transaction.iof_source_id in chosen_ids)
        and transaction.category_id != category_id
    ]
    if changed:
        session.execute(
            update(Transaction),
            [{"id": each.id, "category_id": category_id} for each in changed],
        )
    merchant_ids = {each.merchant_id for each in chosen} - {None}
    if merchant_ids:
        session.execute(
            update(Merchant),
            [{"id": id_, "category_id": category_id} for id_ in merchant_ids],
        )

    older = [
        transaction
        for transaction in reversed(stored)
        if transaction.merchant_id in merchant_ids
        and transaction.id not in chosen_ids
        and transaction.category_id != category_id
    ]
    return CategoryChange(
        changed_count=len(changed),
        older_uncategorized=[each.ref for each in older if each.category_id is None],
        older_other_category=[
            each.ref for each in older if each.category_id is not None
        ],
    )


def change_tags(
    session: Session, refs: Sequence[str], add: Sequence[str], remove: Sequence[str]
) -> int:
    """Adds and removes tags, keeping the others.

    Removing also takes the tag from the purchase's IOF lines, which can have kept
    it from before they were linked and cannot be edited. Adding never reaches them.
    Returns how many transactions really changed, IOF lines included.

    The caller owns the transaction, which must be new.
    """
    added, removed = clean_tags(add), clean_tags(remove)
    if added.keys() & removed.keys():
        raise invalid_request()

    take_write_lock(session)
    stored = _load(session)
    chosen = _choose(stored, refs)
    chosen_ids = {transaction.id for transaction in chosen}
    with_iofs = chosen + [each for each in stored if each.iof_source_id in chosen_ids]
    known: dict[str, Tag] = {
        tag_key(tag.name): tag for tag in session.scalars(select(Tag))
    }
    if not removed.keys() <= known.keys():
        raise unknown_tag()

    current: defaultdict[int, set[int]] = defaultdict(set)
    for transaction_id, tag_id in session.execute(select(transaction_tags)):
        current[transaction_id].add(tag_id)
    used = {tag_id for tag_ids in current.values() for tag_id in tag_ids}

    for key, name in added.items():
        if key not in known:
            known[key] = Tag(name=name)
            session.add(known[key])
        elif known[key].id not in used:
            # No transaction shows the old spelling, so the new one is wanted.
            known[key].name = name
    session.flush()

    added_ids = {known[key].id for key in added}
    removed_ids = {known[key].id for key in removed}
    links = [(t.id, id_) for t in chosen for id_ in added_ids - current[t.id]]
    unlinks = [(t.id, id_) for t in with_iofs for id_ in removed_ids & current[t.id]]
    if unlinks:
        session.connection().execute(
            delete(transaction_tags).where(
                transaction_tags.c.transaction_id == bindparam("transaction"),
                transaction_tags.c.tag_id == bindparam("tag"),
            ),
            [{"transaction": id_, "tag": tag_id} for id_, tag_id in unlinks],
        )
    if links:
        session.execute(
            insert(transaction_tags),
            [{"transaction_id": id_, "tag_id": tag_id} for id_, tag_id in links],
        )
    return len({transaction_id for transaction_id, _ in links + unlinks})


def _load(session: Session) -> list[_Stored]:
    """Every transaction, with the ref that the listing gives it.

    All of them, because the older ones can be in any statement.
    """
    stored = []
    positions: defaultdict[int, int] = defaultdict(int)
    for statement_id, month, file_hash, id_, *values in session.execute(
        select(
            Statement.id,
            Statement.month,
            Statement.file_hash,
            Transaction.id,
            Transaction.type,
            Transaction.merchant_id,
            Transaction.category_id,
            Transaction.iof_source_id,
        )
        .join(Transaction, Transaction.statement_id == Statement.id)
        .order_by(Transaction.id)
    ):
        ref = make_ref(month, file_hash, positions[statement_id])
        stored.append(_Stored(id_, ref, *values))
        positions[statement_id] += 1
    return stored


def _choose(stored: Sequence[_Stored], refs: Sequence[str]) -> list[_Stored]:
    """The transactions of the refs, or an error if any cannot be edited."""
    by_ref = {transaction.ref: transaction for transaction in stored}
    if not all(ref in by_ref for ref in refs):
        raise ApiError(
            409,
            "stale_transactions",
            "Os lançamentos mudaram desde que a página foi carregada. "
            "Atualize a página e tente de novo.",
        )
    chosen = [by_ref[ref] for ref in refs]
    if any(each.type is TransactionType.PAYMENT for each in chosen):
        raise ApiError(
            422, "payment_not_editable", "Pagamentos não recebem categoria nem tags."
        )
    if any(each.iof_source_id is not None for each in chosen):
        raise ApiError(
            422, "iof_follows_purchase", "O IOF acompanha a compra. Edite a compra."
        )
    return chosen
