"""Where the money of a month went, compared with the other months.

Every number comes from the lines that the Extrato shows with the same filters,
read in one transaction: they cannot disagree with it, nor with each other.
"""

from collections import defaultdict
from dataclasses import replace
from datetime import date

from fastapi import APIRouter
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.database import SessionDep
from app.listing import (
    Filters,
    Group,
    is_uncategorized,
    matched_counts,
    matching_groups,
    name_order,
    unknown_statement,
)
from app.models import ADJUSTMENTS_KEY, Category, Statement, Transaction
from app.months import month_number, month_text, to_month
from app.tags import tag_key
from app.transactions import FiltersDep, InstallmentView

WINDOW_MONTHS = 6
MAX_MERCHANTS = 3

router = APIRouter(prefix="/api/analysis")


class AnalyzedStatement(BaseModel):
    month: str
    period_start: date
    period_end: date
    # Of the whole statement, whatever the filters.
    transaction_count: int


class Comparison(BaseModel):
    """With the calendar month before."""

    month: str
    total_cents: int
    difference_cents: int
    percent: int | None


class Share(BaseModel):
    total_cents: int
    # Of the month's total. None when the total is not above zero.
    percent: int | None


class NamedShare(Share):
    name: str


class UncategorizedShare(Share):
    transaction_count: int
    # Lines of the table: a purchase and its IOF are one.
    pending_count: int


class MonthTotal(BaseModel):
    month: str
    total_cents: int


class MerchantTotal(BaseModel):
    name: str
    # With the IOF of its purchases, and without what was refunded.
    total_cents: int
    # Refunds are not purchases, and do not undo one.
    purchase_count: int
    # Only when there is a single purchase.
    installment: InstallmentView | None


class Analysis(BaseModel):
    # None when nothing was imported yet.
    statement: AnalyzedStatement | None
    total_cents: int
    # Like the Extrato's, it includes the payments, which are not in any total.
    matched_count: int
    payment_count: int
    # Without a comparison, tells "no older month" from "that month is missing".
    is_first_statement: bool
    comparison: Comparison | None
    # The largest first. These three add up to the total.
    categories: list[NamedShare]
    uncategorized: UncategorizedShare
    adjustments: NamedShare | None
    # Only the imported ones, the oldest first.
    months: list[MonthTotal]
    average_cents: int | None
    merchants: list[MerchantTotal]


class FilterOptions(BaseModel):
    """The names that appear in the chosen month."""

    merchants: list[str]
    categories: list[str]
    tags: list[str]


@router.get("")
def read_analysis(session: SessionDep, filters: FiltersDep) -> Analysis:
    with session.begin():
        return analyze(session, filters)


@router.get("/filters")
def read_filter_options(session: SessionDep, month: str | None = None) -> FilterOptions:
    """Apart from the analysis, which refuses a filter that does not exist: the menus
    are how the user gets out of it."""
    with session.begin():
        return filter_options(session, None if month is None else to_month(month))


def filter_options(session: Session, month: date | None) -> FilterOptions:
    """Whatever the other filters are. The caller owns the transaction."""
    _, chosen, _ = _months(session, month)
    if chosen is None:
        return FilterOptions(merchants=[], categories=[], tags=[])
    groups = matching_groups(session, Filters(), [chosen])
    lines = [line for group in groups for line in group.lines]
    # As the filters match: the IOF by its purchase's merchant and its own category.
    merchants = {group.main.merchant for group in groups} - {None}
    categories = {line.category for line in lines} - {None}
    return FilterOptions(
        merchants=sorted(merchants, key=name_order),
        categories=sorted(categories, key=name_order),
        tags=sorted({tag for line in lines for tag in line.tags}, key=tag_key),
    )


def analyze(session: Session, filters: Filters) -> Analysis:
    """The month's analysis, or the newest one's. The caller owns the transaction."""
    imported, chosen, window = _months(session, filters.month)
    previous = next((each for each in imported if _is_next(each, chosen)), None)

    # Also without statements, because it refuses filters that do not exist.
    by_month: defaultdict[date | None, list[Group]] = defaultdict(list)
    for group in matching_groups(
        session, replace(filters, month=None), {*window, previous} - {None}
    ):
        by_month[group.main.month].append(group)
    totals = {
        month: matched_counts(by_month[month]).total_cents
        for month in (*window, previous)
    }

    groups = by_month[chosen]
    counts = matched_counts(groups)
    total = counts.total_cents
    categories, uncategorized, adjustments = _shares(session, groups, total)
    return Analysis(
        statement=None if chosen is None else _statement(session, chosen),
        total_cents=total,
        matched_count=counts.transaction_count,
        payment_count=counts.payment_count,
        is_first_statement=chosen is not None and chosen == imported[0],
        comparison=None
        if previous is None
        else Comparison(
            month=month_text(previous),
            total_cents=totals[previous],
            difference_cents=total - totals[previous],
            percent=_percent(total - totals[previous], totals[previous]),
        ),
        categories=categories,
        uncategorized=uncategorized,
        adjustments=adjustments,
        months=[
            MonthTotal(month=month_text(month), total_cents=totals[month])
            for month in window
        ],
        average_cents=_divide(sum(totals[month] for month in window), len(window))
        if window
        else None,
        merchants=_largest_merchants(groups),
    )


def _months(
    session: Session, asked: date | None
) -> tuple[list[date], date | None, list[date]]:
    """The imported months, the one to analyze and the ones in its chart."""
    imported = list(session.scalars(select(Statement.month).order_by(Statement.month)))
    chosen = asked or (imported[-1] if imported else None)
    if chosen is not None and chosen not in imported:
        raise unknown_statement()
    return imported, chosen, _window(imported, chosen)


def _window(imported: list[date], chosen: date | None) -> list[date]:
    """The imported months among six in a row.

    They end at the newest one, or at the chosen one when it would not fit.
    """
    if chosen is None:
        return []
    last = month_number(imported[-1])
    if month_number(chosen) <= last - WINDOW_MONTHS:
        last = month_number(chosen)
    numbers = range(last - WINDOW_MONTHS + 1, last + 1)
    return [month for month in imported if month_number(month) in numbers]


def _is_next(month: date, chosen: date | None) -> bool:
    return chosen is not None and month_number(month) + 1 == month_number(chosen)


def _statement(session: Session, month: date) -> AnalyzedStatement:
    period_start, period_end, count = session.execute(
        select(Statement.period_start, Statement.period_end, func.count(Transaction.id))
        .outerjoin(Transaction, Transaction.statement_id == Statement.id)
        .where(Statement.month == month)
        .group_by(Statement.id)
    ).one()
    return AnalyzedStatement(
        month=month_text(month),
        period_start=period_start,
        period_end=period_end,
        transaction_count=count,
    )


def _shares(
    session: Session, groups: list[Group], total: int
) -> tuple[list[NamedShare], UncategorizedShare, NamedShare | None]:
    """The categories, what has none, and Ajustes, whatever its name is now."""
    totals: defaultdict[str, int] = defaultdict(int)
    for group in groups:
        for line in group.lines:
            if line.matched and line.category is not None:
                totals[line.category] += line.amount_cents
    system_name = session.scalars(
        select(Category.name).where(Category.system_key == ADJUSTMENTS_KEY)
    ).one()

    shares = {
        name: NamedShare(name=name, total_cents=cents, percent=_percent(cents, total))
        for name, cents in totals.items()
    }
    adjustments = shares.pop(system_name, None)
    categories = sorted(
        shares.values(), key=lambda each: (-each.total_cents, name_order(each.name))
    )

    pending = [
        [line for line in group.lines if line.matched and is_uncategorized(line)]
        for group in groups
    ]
    cents = sum(line.amount_cents for lines in pending for line in lines)
    uncategorized = UncategorizedShare(
        total_cents=cents,
        percent=_percent(cents, total),
        transaction_count=sum(map(len, pending)),
        pending_count=sum(map(bool, pending)),
    )
    return categories, uncategorized, adjustments


def _largest_merchants(groups: list[Group]) -> list[MerchantTotal]:
    by_name: defaultdict[str, list[Group]] = defaultdict(list)
    for group in groups:
        if group.main.merchant is not None:
            by_name[group.main.merchant].append(group)

    found = []
    for name, theirs in by_name.items():
        total = matched_counts(theirs).total_cents
        if total <= 0:
            continue
        # Also a purchase that only its IOF brought here.
        purchases = [group.main for group in theirs if group.main.amount_cents > 0]
        installment = purchases[0].installment if len(purchases) == 1 else None
        found.append(
            MerchantTotal(
                name=name,
                total_cents=total,
                purchase_count=len(purchases),
                installment=None
                if installment is None
                else InstallmentView(number=installment[0], count=installment[1]),
            )
        )
    found.sort(key=lambda each: (-each.total_cents, name_order(each.name)))
    return found[:MAX_MERCHANTS]


def _percent(part: int, whole: int) -> int | None:
    return _divide(part * 100, whole) if whole > 0 else None


def _divide(number: int, divisor: int) -> int:
    """Rounds halves away from zero. The divisor must be above zero."""
    rounded = (2 * abs(number) + divisor) // (2 * divisor)
    return rounded if number >= 0 else -rounded
