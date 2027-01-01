from collections import defaultdict
from collections.abc import Mapping, Sequence, Set
from dataclasses import dataclass, replace
from datetime import date

from sqlalchemy import bindparam, delete, insert, select, update
from sqlalchemy.orm import Session

from app.database import take_write_lock
from app.errors import ApiError, invalid_request
from app.interpretation import Charge, Installment, first_charge
from app.listing import find_category
from app.models import (
    Merchant,
    Statement,
    Tag,
    Transaction,
    TransactionType,
    transaction_tags,
)
from app.refs import make_ref, stale_transactions
from app.tags import clean_tags, tag_key, unknown_tag


@dataclass(frozen=True, slots=True)
class _Stored:
    id: int
    ref: str
    type: TransactionType
    merchant_id: int | None
    category_id: int | None
    iof_source_id: int | None
    fitid: str
    amount_cents: int
    installment_number: int | None
    installment_count: int | None
    card_id: int
    month: date


@dataclass(frozen=True, slots=True)
class CategoryChange:
    # Transactions whose category is now another one, with the IOF lines and refunds
    # that followed their purchase.
    changed_count: int
    # Refs of the same merchants' other purchases, left as they were.
    older_uncategorized: list[str]
    older_other_category: list[str]


@dataclass(frozen=True, slots=True)
class OlderTransaction:
    """Another purchase of a merchant that was changed, left as it was."""

    ref: str
    merchant: str
    # What the merchant's next imports will get, and not what this one has.
    remembered: str | None
    is_uncategorized: bool


@dataclass(frozen=True, slots=True)
class CategoryChanges:
    # In the order of the changes.
    changed_counts: list[int]
    older: list[OlderTransaction]


def change_category(
    session: Session, refs: Sequence[str], category: str | None
) -> CategoryChange:
    """One change, by the rules of `change_categories`."""
    done = change_categories(session, [(refs, category)])
    [changed_count] = done.changed_counts
    return CategoryChange(
        changed_count=changed_count,
        older_uncategorized=[each.ref for each in done.older if each.is_uncategorized],
        older_other_category=[
            each.ref for each in done.older if not each.is_uncategorized
        ],
    )


def change_categories(
    session: Session, changes: Sequence[tuple[Sequence[str], str | None]]
) -> CategoryChanges:
    """Sets or, with None, removes the category of the transactions of each change.

    The purchases' IOF lines and the merchants' memory follow; between two changes of
    a merchant, the last one is remembered. So do the refunds without a category or
    with the one that their purchase had: another one was the user's choice, and so
    is the one that these changes give. No ref can be in two changes. The caller owns
    the transaction, which must be new.
    """
    take_write_lock(session)
    stored = _load(session)
    chosen_ids = [{each.id for each in _choose(stored, refs)} for refs, _ in changes]
    all_chosen = set().union(*chosen_ids)

    handled = set(all_chosen)
    remembered: dict[int, tuple[str | None, int | None]] = {}
    changed_counts = []
    for ids, (_, category) in zip(chosen_ids, changes, strict=True):
        category_id = None if category is None else find_category(session, category)
        followers = _following_refunds(stored, ids) - all_chosen
        handled |= followers
        changed = {
            transaction.id
            for transaction in stored
            if (
                transaction.id in ids
                or transaction.iof_source_id in ids
                or transaction.id in followers
            )
            and transaction.category_id != category_id
        }
        if changed:
            session.execute(
                update(Transaction),
                [{"id": id_, "category_id": category_id} for id_ in changed],
            )
            stored = [
                replace(each, category_id=category_id) if each.id in changed else each
                for each in stored
            ]
        for each in stored:
            if each.id in ids and each.merchant_id is not None:
                remembered[each.merchant_id] = category, category_id
        changed_counts.append(len(changed))

    if remembered:
        session.execute(
            update(Merchant),
            [
                {"id": id_, "category_id": category_id}
                for id_, (_, category_id) in remembered.items()
            ],
        )
    return CategoryChanges(changed_counts, _older(session, stored, remembered, handled))


def _older(
    session: Session,
    stored: Sequence[_Stored],
    remembered: Mapping[int, tuple[str | None, int | None]],
    handled: Set[int],
) -> list[OlderTransaction]:
    """The same merchants' others whose category is not the remembered one."""
    names = dict(session.execute(select(Merchant.id, Merchant.name)).all())
    older = []
    for each in reversed(stored):
        if each.merchant_id not in remembered or each.id in handled:
            continue
        category, category_id = remembered[each.merchant_id]
        if each.category_id != category_id:
            older.append(
                OlderTransaction(
                    each.ref,
                    names[each.merchant_id],
                    category,
                    each.category_id is None,
                )
            )
    return older


def _following_refunds(stored: Sequence[_Stored], chosen_ids: set[int]) -> set[int]:
    """The refunds, and discounts, that take the new category of a chosen purchase."""
    purchases: defaultdict[tuple[int, str], list[_Stored]] = defaultdict(list)
    for each in stored:
        if each.type is TransactionType.PURCHASE and each.amount_cents > 0:
            purchases[each.card_id, each.fitid].append(each)
    chosen_keys = {
        key
        for key, theirs in purchases.items()
        if any(each.id in chosen_ids for each in theirs)
    }

    followers = set()
    for refund in stored:
        key = refund.card_id, refund.fitid
        if (
            refund.type is not TransactionType.PURCHASE
            or refund.amount_cents >= 0
            or key not in chosen_keys
        ):
            continue
        source = first_charge(
            Charge(each, each.merchant_id or 0, _installment(each))
            for each in purchases[key]
            if each.month <= refund.month
        )
        if (
            source is not None
            and source.key.id in chosen_ids
            and refund.category_id in (None, source.key.category_id)
        ):
            followers.add(refund.id)
    return followers


def _installment(stored: _Stored) -> Installment | None:
    if stored.installment_number is None or stored.installment_count is None:
        return None
    return Installment(stored.installment_number, stored.installment_count)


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
    for transaction_id, tag_id in session.execute(
        # Only through Transaction does the session's filter reach them.
        select(transaction_tags).join(Transaction)
    ):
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
            Transaction.fitid,
            Transaction.amount_cents,
            Transaction.installment_number,
            Transaction.installment_count,
            Statement.card_id,
            Statement.month,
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
        raise stale_transactions()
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
