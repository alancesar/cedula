import unicodedata
from collections import Counter, defaultdict
from collections.abc import Collection, Sequence
from dataclasses import dataclass, field
from datetime import date

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.errors import ApiError
from app.importing import Counts, count_transactions
from app.models import (
    Category,
    Merchant,
    Statement,
    Tag,
    Transaction,
    TransactionType,
    transaction_tags,
)
from app.refs import make_ref
from app.tags import clean_tag, tag_key, unknown_tag


@dataclass(frozen=True, slots=True)
class Filters:
    """They combine with AND. None, a blank search and False filter nothing."""

    month: date | None = None
    search: str | None = None
    # The exact name, unlike the search.
    merchant: str | None = None
    category: str | None = None
    tag: str | None = None
    uncategorized: bool = False


@dataclass(slots=True)
class Line:
    ref: str
    month: date
    posted_on: date
    type: TransactionType
    description: str
    merchant: str | None
    installment: tuple[int, int] | None
    category: str | None
    amount_cents: int
    tags: list[str] = field(default_factory=list)
    matched: bool = True


@dataclass(slots=True)
class Group:
    """A line of the table: a transaction and, for a purchase, its IOF lines."""

    main: Line
    iofs: list[Line] = field(default_factory=list)

    @property
    def lines(self) -> list[Line]:
        return [self.main, *self.iofs]


@dataclass(frozen=True, slots=True)
class StatementSummary:
    month: date
    period_start: date
    period_end: date
    counts: Counts
    # Groups with something to categorize: what the uncategorized filter shows.
    pending_count: int


@dataclass(frozen=True, slots=True)
class CategorySummary:
    name: str
    is_system: bool
    # Merchants whose remembered category is this one.
    merchant_count: int
    # In every statement, IOF lines included.
    transaction_count: int
    # In the newest statement, as the category filter counts and sums them.
    month_count: int
    month_total_cents: int


def list_statements(session: Session) -> list[StatementSummary]:
    """Every statement, the newest first."""
    groups: defaultdict[date, list[Group]] = defaultdict(list)
    for group in _groups(session, None):
        groups[group.main.month].append(group)
    return [
        StatementSummary(
            month,
            period_start,
            period_end,
            count_transactions(
                (line.type, line.amount_cents, line.category)
                for group in groups[month]
                for line in group.lines
            ),
            sum(any(map(is_uncategorized, group.lines)) for group in groups[month]),
        )
        for month, period_start, period_end in session.execute(
            select(
                Statement.month, Statement.period_start, Statement.period_end
            ).order_by(Statement.month.desc())
        )
    ]


def category_names(session: Session) -> list[str]:
    return sorted(session.scalars(select(Category.name)), key=_folded)


def merchant_names(session: Session) -> list[str]:
    """Those with a transaction: a replacement can leave a merchant with none."""
    names = session.scalars(
        select(Merchant.name).where(Merchant.id.in_(select(Transaction.merchant_id)))
    )
    return sorted(names, key=name_order)


def summarize_categories(
    session: Session,
) -> tuple[date | None, list[CategorySummary]]:
    """The newest statement's month and every category.

    The largest total of that month comes first, and Ajustes always last.
    """
    month = session.scalars(select(func.max(Statement.month))).one()
    everywhere: Counter[str | None] = Counter()
    in_month: defaultdict[str | None, list[Line]] = defaultdict(list)
    for group in _groups(session, None):
        for line in group.lines:
            everywhere[line.category] += 1
            if line.month == month:
                in_month[line.category].append(line)

    summaries = []
    for name, system_key, merchant_count in session.execute(
        select(Category.name, Category.system_key, func.count(Merchant.id))
        .outerjoin(Merchant, Merchant.category_id == Category.id)
        .group_by(Category.id)
    ):
        counts = count_transactions(
            (line.type, line.amount_cents, line.category) for line in in_month[name]
        )
        summaries.append(
            CategorySummary(
                name=name,
                is_system=system_key is not None,
                merchant_count=merchant_count,
                transaction_count=everywhere[name],
                month_count=counts.transaction_count,
                month_total_cents=counts.total_cents,
            )
        )
    summaries.sort(
        key=lambda each: (each.is_system, -each.month_total_cents, _folded(each.name))
    )
    return month, summaries


def list_transactions(session: Session, filters: Filters) -> list[Group]:
    """The groups with at least one line that matches, and which lines do."""
    if filters.month is not None:
        same_month = select(Statement.id).where(Statement.month == filters.month)
        if session.scalars(same_month).first() is None:
            raise unknown_statement()
    months = None if filters.month is None else [filters.month]
    return matching_groups(session, filters, months)


@dataclass(frozen=True, slots=True)
class MultiFilters:
    """OR within each list, AND across dimensions. Empty values filter nothing."""

    search: str | None = None
    merchants: tuple[str, ...] = ()
    categories: tuple[str, ...] = ()
    tags: tuple[str, ...] = ()
    uncategorized: bool = False


def matching_groups(
    session: Session, filters: Filters, months: Collection[date] | None
) -> list[Group]:
    """Like list_transactions, in these months, or in all of them, instead of one."""
    return matching_groups_multi(
        session,
        MultiFilters(
            search=filters.search,
            merchants=() if filters.merchant is None else (filters.merchant,),
            categories=() if filters.category is None else (filters.category,),
            tags=() if filters.tag is None else (filters.tag,),
            uncategorized=filters.uncategorized,
        ),
        months,
    )


def matching_groups_multi(
    session: Session, filters: MultiFilters, months: Collection[date] | None
) -> list[Group]:
    """Multi-select variant of matching_groups sharing its IOF and tag rules."""
    wanted_categories = set(filters.categories)
    if wanted_categories:
        existing_categories = set(session.scalars(select(Category.name)))
        for name in filters.categories:
            if name not in existing_categories:
                raise ApiError(
                    404,
                    "unknown_category",
                    "Esta categoria não existe mais. Atualize a página.",
                )
    wanted_merchants = set(filters.merchants)
    if wanted_merchants:
        existing_merchants = set(session.scalars(select(Merchant.name)))
        for name in filters.merchants:
            if name not in existing_merchants:
                raise ApiError(
                    404,
                    "unknown_merchant",
                    "Este estabelecimento não foi encontrado nas faturas importadas.",
                )
    wanted_tags: set[str] = set()
    if filters.tags:
        existing_tags = set(map(tag_key, session.scalars(select(Tag.name))))
        for name in filters.tags:
            key = tag_key(clean_tag(name))
            if key not in existing_tags:
                raise unknown_tag()
            wanted_tags.add(key)
    is_searching = bool(filters.search and filters.search.strip())
    search = _folded(filters.search or "")
    if is_searching and not search:
        # Only loose accents: every text would contain what is left of it.
        return []

    def matches(line: Line, main: Line) -> bool:
        # The IOF is found through its purchase too, except by category: it has
        # its own, and each amount must count in only one.
        related = (line, main)
        return (
            (not wanted_categories or line.category in wanted_categories)
            and (not wanted_merchants or main.merchant in wanted_merchants)
            and (not filters.uncategorized or is_uncategorized(line))
            and (
                not wanted_tags
                or any(tag_key(tag) in wanted_tags for x in related for tag in x.tags)
            )
            and (
                not search
                or any(search in _folded(x.merchant or x.description) for x in related)
            )
        )

    found = []
    for group in _groups(session, months):
        for line in group.lines:
            line.matched = matches(line, group.main)
        if any(line.matched for line in group.lines):
            found.append(group)
    # Both sorts are stable, so the file order remains within a day.
    found.sort(key=lambda group: (group.main.month, group.main.posted_on), reverse=True)
    return found


def matched_counts(groups: Sequence[Group]) -> Counts:
    return count_transactions(
        (line.type, line.amount_cents, line.category)
        for group in groups
        for line in group.lines
        if line.matched
    )


def find_category(session: Session, name: str) -> int:
    # Compared here because a query fails on text that is not valid Unicode.
    ids = {each.name: each.id for each in session.scalars(select(Category))}
    category_id = ids.get(name)
    if category_id is None:
        raise ApiError(
            404,
            "unknown_category",
            "Esta categoria não existe mais. Atualize a página.",
        )
    return category_id


def is_uncategorized(line: Line) -> bool:
    return line.category is None and line.type is not TransactionType.PAYMENT


def unknown_statement() -> ApiError:
    return ApiError(404, "unknown_statement", "Não há fatura importada neste mês.")


def name_order(name: str) -> tuple[str, str]:
    """Sorts like the menus, with a fixed order for names that fold to the same."""
    return _folded(name), name


def _folded(text: str) -> str:
    """Ignores case, accents and repeated spaces."""
    decomposed = unicodedata.normalize("NFKD", text.casefold())
    plain = "".join(c for c in decomposed if not unicodedata.combining(c))
    # Last, because a loose accent can leave a space behind.
    return " ".join(plain.split())


def _groups(session: Session, months: Collection[date] | None) -> list[Group]:
    """The months' transactions, or all of them, in file order."""
    query = (
        select(
            Transaction.id,
            Transaction.statement_id,
            Transaction.iof_source_id,
            Statement.month,
            Statement.file_hash,
            Transaction.posted_on,
            Transaction.type,
            Transaction.description,
            Merchant.name,
            Transaction.installment_number,
            Transaction.installment_count,
            Category.name,
            Transaction.amount_cents,
        )
        .select_from(Transaction)
        .join(Statement, Transaction.statement_id == Statement.id)
        .outerjoin(Merchant, Transaction.merchant_id == Merchant.id)
        .outerjoin(Category, Transaction.category_id == Category.id)
        .order_by(Transaction.id)
    )
    links = (
        select(transaction_tags.c.transaction_id, Tag.name)
        .join(Tag, transaction_tags.c.tag_id == Tag.id)
        .join(Transaction, transaction_tags.c.transaction_id == Transaction.id)
        .join(Statement, Transaction.statement_id == Statement.id)
    )
    if months is not None:
        query = query.where(Statement.month.in_(months))
        links = links.where(Statement.month.in_(months))

    lines: dict[int, Line] = {}
    sources: dict[int, int | None] = {}
    positions: defaultdict[int, int] = defaultdict(int)
    for (
        id_,
        statement_id,
        source_id,
        statement_month,
        file_hash,
        posted_on,
        type_,
        description,
        merchant,
        number,
        count,
        category,
        amount_cents,
    ) in session.execute(query):
        lines[id_] = Line(
            ref=make_ref(statement_month, file_hash, positions[statement_id]),
            month=statement_month,
            posted_on=posted_on,
            type=type_,
            description=description,
            merchant=merchant,
            installment=None if number is None else (number, count),
            category=category,
            amount_cents=amount_cents,
        )
        sources[id_] = source_id
        positions[statement_id] += 1

    for id_, tag in session.execute(links):
        lines[id_].tags.append(tag)
    for line in lines.values():
        line.tags.sort(key=tag_key)

    groups = {id_: Group(lines[id_]) for id_ in lines if sources[id_] is None}
    for id_, source_id in sources.items():
        if source_id is not None:
            # The purchase is always in the same statement.
            groups[source_id].iofs.append(lines[id_])
    return list(groups.values())
