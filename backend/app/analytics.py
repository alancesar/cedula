"""Multi-month analytical views over a period of statements.

Every number comes from the same line-matching rules as the Extrato and the single-month
analysis, read in one transaction so totals, category shares, monthly series, tags and
merchants never disagree with each other.
"""

from collections import defaultdict
from collections.abc import Sequence
from datetime import date
from typing import Annotated, Literal

from fastapi import APIRouter, Query
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.analysis import FilterOptions, MonthTotal, _divide, _percent
from app.database import SessionDep
from app.errors import ApiError
from app.listing import (
    Group,
    MultiFilters,
    is_uncategorized,
    matched_counts,
    matching_groups_multi,
    name_order,
)
from app.models import ADJUSTMENTS_KEY, Category, Statement, TransactionType
from app.months import month_number, month_text
from app.months import to_month as parse_month
from app.spending import MAX_PERIOD_MONTHS, _missing
from app.tags import tag_key

MAX_EVOLUTION_SERIES = 5
TOP_CONCENTRATION = 10

router = APIRouter(prefix="/api/analytics")


class AnalyzedPeriod(BaseModel):
    from_month: str
    to_month: str
    imported_months: list[str]
    # Calendar months in [from_month, to_month] without an imported statement.
    missing_months: list[str]


class MonthSeriesPoint(BaseModel):
    month: str
    total_cents: int
    # Non-payment matched transactions in this month.
    transaction_count: int


class PeriodCategoryShare(BaseModel):
    name: str
    total_cents: int
    average_cents: int | None
    percent: int | None
    transaction_count: int


class PeriodUncategorizedShare(BaseModel):
    total_cents: int
    average_cents: int | None
    percent: int | None
    transaction_count: int
    pending_count: int


class CategorySeries(BaseModel):
    key: str
    name: str
    kind: Literal["category", "other", "uncategorized"]
    total_cents: int
    # Aligned with CategoryEvolution.months; each entry is >= 0.
    points: list[int]
    # Number of categories grouped when kind == "other".
    category_count: int = 1


class CategoryEvolution(BaseModel):
    months: list[str]
    series: list[CategorySeries]
    # Sum of Ajustes and any negative monthly category net amounts excluded from
    # positive stacked bars, so nothing disappears silently.
    negative_total_cents: int


class TagShare(BaseModel):
    name: str
    total_cents: int
    percent: int | None
    transaction_count: int
    month_count: int


class UntaggedShare(BaseModel):
    total_cents: int
    percent: int | None
    transaction_count: int


class PeriodMerchantTotal(BaseModel):
    name: str
    total_cents: int
    purchase_count: int
    average_ticket_cents: int | None
    month_count: int
    percent: int | None


class PeriodAnalytics(BaseModel):
    period: AnalyzedPeriod | None
    total_cents: int
    average_cents: int | None
    matched_count: int
    payment_count: int
    highest_month: MonthTotal | None
    lowest_month: MonthTotal | None
    months: list[MonthSeriesPoint]
    # Largest first. categories + uncategorized + adjustments == total_cents.
    categories: list[PeriodCategoryShare]
    uncategorized: PeriodUncategorizedShare
    adjustments: PeriodCategoryShare | None
    category_evolution: CategoryEvolution
    # Non-additive: a transaction with multiple tags counts in each of them.
    tags: list[TagShare]
    untagged: UntaggedShare
    merchants: list[PeriodMerchantTotal]
    top10_percent: int | None


@router.get("")
def read_period_analytics(
    session: SessionDep,
    from_month: str | None = None,
    to_month: str | None = None,
    merchant: Annotated[list[str] | None, Query()] = None,
    category: Annotated[list[str] | None, Query()] = None,
    tag: Annotated[list[str] | None, Query()] = None,
    uncategorized: bool = False,
) -> PeriodAnalytics:
    first = None if from_month is None else parse_month(from_month)
    last = None if to_month is None else parse_month(to_month)
    filters = MultiFilters(
        merchants=tuple(dict.fromkeys(merchant or ())),
        categories=tuple(dict.fromkeys(category or ())),
        tags=tuple(dict.fromkeys(tag or ())),
        uncategorized=uncategorized,
    )
    with session.begin():
        return analyze_period(session, filters, first, last)


@router.get("/filters")
def read_period_filter_options(
    session: SessionDep,
    from_month: str | None = None,
    to_month: str | None = None,
) -> FilterOptions:
    """Apart from /api/analytics, which refuses unknown filter names: the menus let
    the user recover from stale URLs."""
    first = None if from_month is None else parse_month(from_month)
    last = None if to_month is None else parse_month(to_month)
    with session.begin():
        return period_filter_options(session, first, last)


def period_filter_options(
    session: Session, first: date | None, last: date | None
) -> FilterOptions:
    _, _, _, selected = _resolve_period(session, first, last)
    if not selected:
        return FilterOptions(merchants=[], categories=[], tags=[])
    groups = matching_groups_multi(session, MultiFilters(), selected)
    lines = [line for group in groups for line in group.lines]
    merchants = {group.main.merchant for group in groups} - {None}
    categories = {line.category for line in lines} - {None}
    return FilterOptions(
        merchants=sorted(merchants, key=name_order),
        categories=sorted(categories, key=name_order),
        tags=sorted({tag for line in lines for tag in line.tags}, key=tag_key),
    )


def analyze_period(
    session: Session,
    filters: MultiFilters,
    first: date | None,
    last: date | None,
) -> PeriodAnalytics:
    imported, resolved_first, resolved_last, selected = _resolve_period(
        session, first, last
    )
    # Run even without statements so unknown filter names still return 404.
    groups = matching_groups_multi(session, filters, selected if imported else [])

    if not imported or resolved_first is None or resolved_last is None:
        return PeriodAnalytics(
            period=None,
            total_cents=0,
            average_cents=None,
            matched_count=0,
            payment_count=0,
            highest_month=None,
            lowest_month=None,
            months=[],
            categories=[],
            uncategorized=PeriodUncategorizedShare(
                total_cents=0,
                average_cents=None,
                percent=None,
                transaction_count=0,
                pending_count=0,
            ),
            adjustments=None,
            category_evolution=CategoryEvolution(
                months=[], series=[], negative_total_cents=0
            ),
            tags=[],
            untagged=UntaggedShare(total_cents=0, percent=None, transaction_count=0),
            merchants=[],
            top10_percent=None,
        )

    by_month: defaultdict[date, list[Group]] = defaultdict(list)
    for group in groups:
        by_month[group.main.month].append(group)

    counts = matched_counts(groups)
    total = counts.total_cents
    month_count = len(selected)
    average = _divide(total, month_count) if month_count > 0 else None

    month_points: list[MonthSeriesPoint] = []
    for month in selected:
        m_counts = matched_counts(by_month[month])
        month_points.append(
            MonthSeriesPoint(
                month=month_text(month),
                total_cents=m_counts.total_cents,
                transaction_count=m_counts.transaction_count - m_counts.payment_count,
            )
        )

    highest_month = None
    lowest_month = None
    if len(month_points) >= 2:
        hi = max(month_points, key=lambda each: (each.total_cents, each.month))
        lo = min(month_points, key=lambda each: (each.total_cents, each.month))
        highest_month = MonthTotal(month=hi.month, total_cents=hi.total_cents)
        lowest_month = MonthTotal(month=lo.month, total_cents=lo.total_cents)

    system_name = session.scalars(
        select(Category.name).where(Category.system_key == ADJUSTMENTS_KEY)
    ).one()
    categories, uncategorized, adjustments = _category_shares(
        groups, total, month_count, system_name
    )
    evolution = _category_evolution(
        selected, by_month, explicit_categories=filters.categories
    )
    tags, untagged = _tag_shares(groups, total)
    merchants, top10_percent = _period_merchants(groups, total)

    return PeriodAnalytics(
        period=AnalyzedPeriod(
            from_month=month_text(resolved_first),
            to_month=month_text(resolved_last),
            imported_months=[month_text(month) for month in selected],
            missing_months=_missing(selected, resolved_first, resolved_last),
        ),
        total_cents=total,
        average_cents=average,
        matched_count=counts.transaction_count,
        payment_count=counts.payment_count,
        highest_month=highest_month,
        lowest_month=lowest_month,
        months=month_points,
        categories=categories,
        uncategorized=uncategorized,
        adjustments=adjustments,
        category_evolution=evolution,
        tags=tags,
        untagged=untagged,
        merchants=merchants,
        top10_percent=top10_percent,
    )


def _resolve_period(
    session: Session, first: date | None, last: date | None
) -> tuple[list[date], date | None, date | None, list[date]]:
    imported = list(session.scalars(select(Statement.month).order_by(Statement.month)))
    resolved_first = first or (imported[0] if imported else None)
    resolved_last = last or (imported[-1] if imported else None)
    if resolved_first is not None and resolved_last is not None:
        length = month_number(resolved_last) - month_number(resolved_first) + 1
        if not 1 <= length <= MAX_PERIOD_MONTHS:
            raise ApiError(
                422,
                "invalid_period",
                "O mês inicial não pode vir depois do final, "
                f"e o período tem no máximo {MAX_PERIOD_MONTHS} meses.",
            )
    selected = [
        month
        for month in imported
        if resolved_first is not None
        and resolved_last is not None
        and resolved_first <= month <= resolved_last
    ]
    return imported, resolved_first, resolved_last, selected


def _category_shares(
    groups: Sequence[Group],
    total: int,
    month_count: int,
    system_name: str,
) -> tuple[
    list[PeriodCategoryShare], PeriodUncategorizedShare, PeriodCategoryShare | None
]:
    totals: defaultdict[str, int] = defaultdict(int)
    counts: defaultdict[str, int] = defaultdict(int)
    for group in groups:
        for line in group.lines:
            if (
                line.matched
                and line.type is not TransactionType.PAYMENT
                and line.category is not None
            ):
                totals[line.category] += line.amount_cents
                counts[line.category] += 1

    shares = {
        name: PeriodCategoryShare(
            name=name,
            total_cents=cents,
            average_cents=_divide(cents, month_count) if month_count > 0 else None,
            percent=_percent(cents, total),
            transaction_count=counts[name],
        )
        for name, cents in totals.items()
    }
    adjustments = shares.pop(system_name, None)
    categories = sorted(
        shares.values(), key=lambda each: (-each.total_cents, name_order(each.name))
    )

    pending_lines = [
        [line for line in group.lines if line.matched and is_uncategorized(line)]
        for group in groups
    ]
    pending_cents = sum(line.amount_cents for lines in pending_lines for line in lines)
    uncategorized = PeriodUncategorizedShare(
        total_cents=pending_cents,
        average_cents=_divide(pending_cents, month_count) if month_count > 0 else None,
        percent=_percent(pending_cents, total),
        transaction_count=sum(map(len, pending_lines)),
        pending_count=sum(map(bool, pending_lines)),
    )
    return categories, uncategorized, adjustments


def _category_evolution(
    selected: Sequence[date],
    by_month: dict[date, list[Group]],
    *,
    explicit_categories: tuple[str, ...],
) -> CategoryEvolution:
    month_labels = [month_text(month) for month in selected]
    if not selected:
        return CategoryEvolution(months=[], series=[], negative_total_cents=0)

    # Track monthly net cents per category (None = uncategorized). Any negative monthly
    # cell (including Ajustes credits or net store refunds) is accumulated into
    # negative_total_cents so sum(series) + negative_total_cents == total_cents always.
    monthly: defaultdict[str | None, list[int]] = defaultdict(
        lambda: [0] * len(selected)
    )
    negative_total_cents = 0

    for idx, month in enumerate(selected):
        for group in by_month[month]:
            for line in group.lines:
                if line.matched and line.type is not TransactionType.PAYMENT:
                    monthly[line.category][idx] += line.amount_cents

    uncategorized_points = monthly.pop(None, None)
    positive_by_cat: dict[str, list[int]] = {}
    for name, points in monthly.items():
        if name is None:
            continue
        clamped = []
        for cents in points:
            if cents < 0:
                negative_total_cents += cents
                clamped.append(0)
            else:
                clamped.append(cents)
        if sum(clamped) > 0:
            positive_by_cat[name] = clamped

    ranked = sorted(
        positive_by_cat.items(),
        key=lambda item: (-sum(item[1]), name_order(item[0])),
    )

    series: list[CategorySeries] = []
    # When filtering up to 6 explicit categories, show them directly without "Outras".
    if explicit_categories and len(ranked) <= MAX_EVOLUTION_SERIES + 1:
        top, rest = ranked, []
    else:
        top, rest = ranked[:MAX_EVOLUTION_SERIES], ranked[MAX_EVOLUTION_SERIES:]

    for name, points in top:
        series.append(
            CategorySeries(
                key=f"={name}",
                name=name,
                kind="category",
                total_cents=sum(points),
                points=points,
            )
        )

    if rest:
        other_points = [
            sum(points[idx] for _, points in rest) for idx in range(len(selected))
        ]
        series.append(
            CategorySeries(
                key="other",
                name="Outras",
                kind="other",
                total_cents=sum(other_points),
                points=other_points,
                category_count=len(rest),
            )
        )

    if uncategorized_points is not None:
        clamped_uncat = []
        for cents in uncategorized_points:
            if cents < 0:
                negative_total_cents += cents
                clamped_uncat.append(0)
            else:
                clamped_uncat.append(cents)
        if sum(clamped_uncat) > 0:
            series.append(
                CategorySeries(
                    key="uncategorized",
                    name="Sem categoria",
                    kind="uncategorized",
                    total_cents=sum(clamped_uncat),
                    points=clamped_uncat,
                )
            )

    return CategoryEvolution(
        months=month_labels,
        series=series,
        negative_total_cents=negative_total_cents,
    )


def _tag_shares(
    groups: Sequence[Group], total: int
) -> tuple[list[TagShare], UntaggedShare]:
    totals: defaultdict[str, int] = defaultdict(int)
    counts: defaultdict[str, int] = defaultdict(int)
    months_seen: defaultdict[str, set[date]] = defaultdict(set)
    display_name: dict[str, str] = {}
    untagged_cents = 0
    untagged_count = 0

    for group in groups:
        main_tags = group.main.tags
        for line in group.lines:
            if not line.matched or line.type is TransactionType.PAYMENT:
                continue
            # Same inheritance as filtering (T42): IOF carries its purchase's tags too.
            effective = {tag_key(tag): tag for tag in (*main_tags, *line.tags)}
            if not effective:
                untagged_cents += line.amount_cents
                untagged_count += 1
                continue
            for key, name in effective.items():
                display_name.setdefault(key, name)
                totals[key] += line.amount_cents
                counts[key] += 1
                months_seen[key].add(line.month)

    tags = [
        TagShare(
            name=display_name[key],
            total_cents=cents,
            percent=_percent(cents, total),
            transaction_count=counts[key],
            month_count=len(months_seen[key]),
        )
        for key, cents in totals.items()
    ]
    tags.sort(key=lambda each: (-each.total_cents, tag_key(each.name)))

    untagged = UntaggedShare(
        total_cents=untagged_cents,
        percent=_percent(untagged_cents, total),
        transaction_count=untagged_count,
    )
    return tags, untagged


def _period_merchants(
    groups: Sequence[Group], total: int
) -> tuple[list[PeriodMerchantTotal], int | None]:
    by_name: defaultdict[str, list[Group]] = defaultdict(list)
    for group in groups:
        if group.main.merchant is not None:
            by_name[group.main.merchant].append(group)

    merchants: list[PeriodMerchantTotal] = []
    for name, theirs in by_name.items():
        merchant_total = matched_counts(theirs).total_cents
        if merchant_total <= 0:
            continue
        purchases = [group.main for group in theirs if group.main.amount_cents > 0]
        purchase_count = len(purchases)
        months_seen = {
            group.main.month
            for group in theirs
            if any(
                line.matched and line.type is not TransactionType.PAYMENT
                for line in group.lines
            )
        }
        merchants.append(
            PeriodMerchantTotal(
                name=name,
                total_cents=merchant_total,
                purchase_count=purchase_count,
                average_ticket_cents=_divide(merchant_total, purchase_count)
                if purchase_count > 0
                else None,
                month_count=len(months_seen),
                percent=_percent(merchant_total, total),
            )
        )

    merchants.sort(key=lambda each: (-each.total_cents, name_order(each.name)))
    top10_percent = (
        _percent(sum(each.total_cents for each in merchants[:TOP_CONCENTRATION]), total)
        if merchants
        else None
    )
    return merchants, top10_percent
