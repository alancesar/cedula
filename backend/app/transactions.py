from datetime import date
from typing import Annotated, Self

from fastapi import APIRouter, Depends
from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    model_validator,
)

from app.categories import Named
from app.database import SessionDep
from app.editing import change_category, change_tags
from app.listing import (
    Filters,
    Group,
    Line,
    list_transactions,
    matched_counts,
    merchant_names,
)
from app.models import TransactionType
from app.months import month_text, to_month
from app.refs import REF_PATTERN
from app.tags import tag_names_in_use

# More than a hundred times a real statement.
MAX_REFS = 10_000
MAX_TAGS = 100

router = APIRouter(prefix="/api")


class InstallmentView(BaseModel):
    number: int
    count: int


class LineView(BaseModel):
    ref: str
    month: str
    posted_on: date
    type: TransactionType
    description: str
    merchant: str | None
    installment: InstallmentView | None
    category: str | None
    tags: list[str]
    amount_cents: int
    matched: bool


class TransactionView(LineView):
    iofs: list[LineView]


class TransactionList(BaseModel):
    # Both count only the lines that match. The total leaves payments out.
    total_cents: int
    matched_count: int
    transactions: list[TransactionView]


def _without_repeats(refs: list[str]) -> list[str]:
    if len(set(refs)) != len(refs):
        raise ValueError("repeated ref")
    return refs


class Edit(BaseModel):
    model_config = ConfigDict(extra="forbid")

    refs: Annotated[
        list[Annotated[str, StringConstraints(pattern=REF_PATTERN)]],
        Field(min_length=1, max_length=MAX_REFS),
        AfterValidator(_without_repeats),
    ]


class CategoryEdit(Edit):
    # Required, so that forgetting it does not remove the category.
    category: str | None


class TagsEdit(Edit):
    add: list[str] = Field(default=[], max_length=MAX_TAGS)
    remove: list[str] = Field(default=[], max_length=MAX_TAGS)

    @model_validator(mode="after")
    def _has_a_tag(self) -> Self:
        if not self.add and not self.remove:
            raise ValueError("no tags")
        return self


class OlderTransactions(BaseModel):
    uncategorized: list[str]
    other_category: list[str]


class CategoryResult(BaseModel):
    changed_count: int
    older: OlderTransactions


class TagsResult(BaseModel):
    changed_count: int


def read_filters(
    month: str | None = None,
    search: str | None = None,
    merchant: str | None = None,
    category: str | None = None,
    tag: str | None = None,
    uncategorized: bool = False,
) -> Filters:
    return Filters(
        month=None if month is None else to_month(month),
        search=search,
        merchant=merchant,
        category=category,
        tag=tag,
        uncategorized=uncategorized,
    )


# The Extrato and the analysis take the same filters.
FiltersDep = Annotated[Filters, Depends(read_filters)]


@router.get("/merchants")
def read_merchants(session: SessionDep) -> list[Named]:
    with session.begin():
        return [Named(name=name) for name in merchant_names(session)]


@router.get("/tags")
def read_tags(session: SessionDep) -> list[Named]:
    with session.begin():
        return [Named(name=name) for name in tag_names_in_use(session)]


@router.get("/transactions")
def read_transactions(session: SessionDep, filters: FiltersDep) -> TransactionList:
    with session.begin():
        groups = list_transactions(session, filters)
    counts = matched_counts(groups)
    return TransactionList(
        total_cents=counts.total_cents,
        matched_count=counts.transaction_count,
        transactions=[view_group(group) for group in groups],
    )


# PUT and PATCH, never POST: a website cannot send them here without the browser
# asking first, and this API never says yes. There is no authentication.
@router.put("/transactions/category")
def update_category(edit: CategoryEdit, session: SessionDep) -> CategoryResult:
    with session.begin():
        change = change_category(session, edit.refs, edit.category)
    return CategoryResult(
        changed_count=change.changed_count,
        older=OlderTransactions(
            uncategorized=change.older_uncategorized,
            other_category=change.older_other_category,
        ),
    )


@router.patch("/transactions/tags")
def update_tags(edit: TagsEdit, session: SessionDep) -> TagsResult:
    with session.begin():
        changed = change_tags(session, edit.refs, edit.add, edit.remove)
    return TagsResult(changed_count=changed)


def view_group(group: Group) -> TransactionView:
    return TransactionView(
        **_line_values(group.main),
        iofs=[LineView(**_line_values(iof)) for iof in group.iofs],
    )


def _line_values(line: Line) -> dict:
    installment = None
    if line.installment is not None:
        number, count = line.installment
        installment = InstallmentView(number=number, count=count)
    return {
        "ref": line.ref,
        "month": month_text(line.month),
        "posted_on": line.posted_on,
        "type": line.type,
        "description": line.description,
        "merchant": line.merchant,
        "installment": installment,
        "category": line.category,
        "tags": line.tags,
        "amount_cents": line.amount_cents,
        "matched": line.matched,
    }
