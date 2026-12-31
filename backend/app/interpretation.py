import re
from collections import Counter, defaultdict
from collections.abc import Iterable, Iterator, Sequence
from dataclasses import dataclass

from app.models import TransactionType
from app.ofx import RawTransaction

# Wording in the real Nubank file, known from a listing with the names masked:
#   Pagamento recebido              credit, the whole text
#   Ajuste a crédito                credit, the whole text
#   IOF de "<name>"                 charge
#   IOF de <words> de <name>        refund, a credit; the words are unknown
#   <name> - Parcela 2/3            purchase
#   <name> - NuPay - 3/3            purchase
PAYMENT = "pagamento recebido"
CREDIT_ADJUSTMENT = "ajuste a crédito"
IOF_PREFIX = "iof de "
NAME_SEPARATOR = " de "
INSTALLMENT = re.compile(
    r"(.*\S) - (?:Parcela|NuPay -) ([0-9]{1,3})/([0-9]{1,3})",
    re.IGNORECASE | re.DOTALL,
)

# What a charge and its refund have in common: the name and the absolute amount.
type IofKey = tuple[str, int]


@dataclass(frozen=True, slots=True)
class Installment:
    number: int
    count: int


@dataclass(frozen=True, slots=True)
class InterpretedTransaction:
    raw: RawTransaction
    type: TransactionType
    # Only purchases have a merchant and installments.
    merchant_name: str | None
    installment: Installment | None
    # Position, in the same result, of the purchase that this IOF, or IOF refund,
    # came from. The FITID cannot be used because it is not unique.
    iof_source: int | None


@dataclass(frozen=True, slots=True)
class Charge[T]:
    """A purchase above zero, one of those with the same card and FITID."""

    # How the caller knows it.
    key: T
    merchant: str | int
    installment: Installment | None


def first_charge[T](charges: Iterable[Charge[T]]) -> Charge[T] | None:
    """The one that stands for the purchase, if all of them are a single purchase.

    It is the only one, or the lowest of a purchase's installments. The import and
    the edits both use this rule, so that they cannot disagree.
    """
    by_number: dict[int, Charge[T]] = {}
    purchases = set()
    total = 0
    for charge in charges:
        total += 1
        number, count = 0, 0
        if charge.installment is not None:
            number, count = charge.installment.number, charge.installment.count
        by_number[number] = charge
        purchases.add((charge.merchant, count))
    if len(purchases) != 1 or len(by_number) != total:
        return None
    return by_number[min(by_number)]


def interpret_transactions(
    transactions: Sequence[RawTransaction],
) -> tuple[InterpretedTransaction, ...]:
    """Interprets each transaction, keeping the order and the original data."""
    types = [_type_of(transaction) for transaction in transactions]
    sources = _link_iofs(transactions, types)

    interpreted = []
    for position, (raw, type_) in enumerate(zip(transactions, types, strict=True)):
        merchant_name, installment = None, None
        if type_ is TransactionType.PURCHASE:
            merchant_name, installment = _split_installment(raw.description)
        interpreted.append(
            InterpretedTransaction(
                raw, type_, merchant_name, installment, sources.get(position)
            )
        )
    return tuple(interpreted)


def _type_of(transaction: RawTransaction) -> TransactionType:
    """Whatever is not clearly another type is a purchase.

    That includes store refunds, which are negative, and zero amounts, which are
    neither a charge nor a credit.
    """
    text = transaction.description.casefold()
    if transaction.amount_cents < 0:
        # Payments are left out of the month's total, so nothing similar will do.
        if text == PAYMENT:
            return TransactionType.PAYMENT
        if text == CREDIT_ADJUSTMENT:
            return TransactionType.CREDIT_ADJUSTMENT
        if text.startswith(IOF_PREFIX):
            return TransactionType.IOF_REFUND
    elif transaction.amount_cents > 0 and text.startswith(IOF_PREFIX):
        return TransactionType.IOF
    return TransactionType.PURCHASE


def _split_installment(description: str) -> tuple[str, Installment | None]:
    match = INSTALLMENT.fullmatch(description)
    if match is not None:
        installment = Installment(int(match[2]), int(match[3]))
        if 1 <= installment.number <= installment.count:
            return match[1], installment
    return description, None


def _link_iofs(
    transactions: Sequence[RawTransaction], types: Sequence[TransactionType]
) -> dict[int, int]:
    """Maps the position of each IOF and IOF refund to its purchase's.

    Whatever has no match, or more than one possible purchase, is left out.
    """
    purchases: defaultdict[str, list[int]] = defaultdict(list)
    for position, (raw, type_) in enumerate(zip(transactions, types, strict=True)):
        if type_ is TransactionType.PURCHASE and raw.amount_cents > 0:
            purchases[raw.fitid].append(position)

    links: dict[int, int] = {}
    # For each key, the purchase of each charge, or None if it is not linked.
    charges: defaultdict[IofKey, list[int | None]] = defaultdict(list)
    for position, (raw, type_) in enumerate(zip(transactions, types, strict=True)):
        if type_ is TransactionType.IOF:
            source = _only(purchases.get(raw.fitid, []))
            if source is not None:
                links[position] = source
            name = _charge_name(raw.description)
            if name is not None:
                charges[name, raw.amount_cents].append(source)

    refunds = {
        position: [key for key in _refund_keys(raw) if key in charges]
        for position, (raw, type_) in enumerate(zip(transactions, types, strict=True))
        if type_ is TransactionType.IOF_REFUND
    }
    claims = Counter(key for keys in refunds.values() for key in keys)
    # Identical charges are not ambiguous when they share the purchase, as long as
    # there is one for each refund.
    key_sources = {
        key: _only(set(charges[key])) if count <= len(charges[key]) else None
        for key, count in claims.items()
    }
    for position, keys in refunds.items():
        source = _only({key_sources[key] for key in keys})
        if source is not None:
            links[position] = source
    return links


def _only[T](values: list[T] | set[T]) -> T | None:
    return next(iter(values)) if len(values) == 1 else None


def _charge_name(description: str) -> str | None:
    quoted = description[len(IOF_PREFIX) :]
    if len(quoted) > 2 and quoted[0] == quoted[-1] == '"':
        return quoted[1:-1]
    return None


def _refund_keys(refund: RawTransaction) -> Iterator[IofKey]:
    """One key per separator, because the name can contain it too."""
    text = refund.description[len(IOF_PREFIX) :]
    # From 1: at least one character comes before the name.
    start = text.find(NAME_SEPARATOR, 1)
    while start != -1:
        yield text[start + len(NAME_SEPARATOR) :], -refund.amount_cents
        start = text.find(NAME_SEPARATOR, start + 1)
