"""Totals of a period, for the agent's `summarize_spending`.

Like the analysis, every number comes from the lines that the Extrato shows with
the same filters. The groups always add up to the total.
"""

from collections import defaultdict
from collections.abc import Sequence
from datetime import date
from enum import StrEnum

from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.errors import ApiError
from app.listing import Filters, Group, Line, matched_counts, matching_groups
from app.models import Statement, TransactionType
from app.months import month_number, month_text

# Ten years. It also bounds the list of missing months.
MAX_PERIOD_MONTHS = 120


class GroupBy(StrEnum):
    # Not by tag: a transaction with two of them would count twice.
    CATEGORY = "category"
    MERCHANT = "merchant"
    MONTH = "month"


class GroupTotal(BaseModel):
    # None is what has no category, or no merchant.
    name: str | None
    total_cents: int
    transaction_count: int


class SpendingSummary(BaseModel):
    imported_months: list[str]
    # Those of the period without a statement: their spending is not known.
    missing_months: list[str]
    # Of every group, also the ones that did not fit.
    total_cents: int
    # Without the payments, which are in no total and in no group.
    transaction_count: int
    payment_count: int
    # Months in order; the others, the largest total first.
    groups: list[GroupTotal]
    remaining_count: int
    remaining_total_cents: int


def summarize_spending(
    session: Session,
    filters: Filters,
    group_by: GroupBy,
    first: date | None,
    last: date | None,
    limit: int,
) -> SpendingSummary:
    """Both ends are included, and without one the imported months decide.

    The month of the filters is not used. The caller owns the transaction.
    """
    imported = list(session.scalars(select(Statement.month).order_by(Statement.month)))
    first = first or (imported[0] if imported else None)
    last = last or (imported[-1] if imported else None)
    if first is not None and last is not None:
        length = month_number(last) - month_number(first) + 1
        if not 1 <= length <= MAX_PERIOD_MONTHS:
            raise ApiError(
                422,
                "invalid_period",
                "O mês inicial não pode vir depois do final, "
                f"e o período tem no máximo {MAX_PERIOD_MONTHS} meses.",
            )
    months = [
        month
        for month in imported
        if first is not None and last is not None and first <= month <= last
    ]

    groups = matching_groups(session, filters, months)
    counts = matched_counts(groups)
    totals = _totals(groups, group_by, months)
    shown, hidden = totals[:limit], totals[limit:]
    return SpendingSummary(
        imported_months=[month_text(month) for month in months],
        missing_months=_missing(months, first, last),
        total_cents=counts.total_cents,
        transaction_count=counts.transaction_count - counts.payment_count,
        payment_count=counts.payment_count,
        groups=shown,
        remaining_count=len(hidden),
        remaining_total_cents=sum(each.total_cents for each in hidden),
    )


def _totals(
    groups: Sequence[Group], group_by: GroupBy, months: Sequence[date]
) -> list[GroupTotal]:
    lines: defaultdict[str | None, list[Line]] = defaultdict(list)
    if group_by is GroupBy.MONTH:
        # A month where nothing matches is a zero, not an absence.
        lines.update({month_text(month): [] for month in months})
    for group in groups:
        for line in group.lines:
            if line.matched and line.type is not TransactionType.PAYMENT:
                lines[_name(line, group, group_by)].append(line)

    totals = [
        GroupTotal(
            name=name,
            total_cents=sum(line.amount_cents for line in theirs),
            transaction_count=len(theirs),
        )
        for name, theirs in lines.items()
    ]
    if group_by is GroupBy.MONTH:
        totals.sort(key=lambda each: each.name or "")
    else:
        totals.sort(key=lambda each: (-each.total_cents, each.name or ""))
    return totals


def _name(line: Line, group: Group, group_by: GroupBy) -> str | None:
    match group_by:
        case GroupBy.CATEGORY:
            return line.category
        case GroupBy.MERCHANT:
            # The IOF goes with its purchase, as in the analysis.
            return group.main.merchant
        case GroupBy.MONTH:
            return month_text(line.month)


def _missing(
    months: Sequence[date], first: date | None, last: date | None
) -> list[str]:
    if first is None or last is None:
        return []
    known = {month_number(month) for month in months}
    return [
        f"{(number - 1) // 12:04}-{(number - 1) % 12 + 1:02}"
        for number in range(month_number(first), month_number(last) + 1)
        if number not in known
    ]
