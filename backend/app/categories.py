"""Lists, creates, renames and removes categories. The API names them by name."""

from dataclasses import asdict
from typing import Annotated

from fastapi import APIRouter, Query
from pydantic import BaseModel, ConfigDict
from sqlalchemy import delete, func, select, update
from sqlalchemy.orm import Session

from app.database import SessionDep, take_write_lock
from app.errors import ApiError
from app.listing import category_names, find_category, summarize_categories
from app.models import Category, Merchant, Transaction
from app.months import month_text
from app.names import MAX_NAME_LENGTH, clean_name, name_key

# How the app calls the absence of a category, which is not one.
RESERVED_NAME = "Sem categoria"

router = APIRouter(prefix="/api/categories")


class Named(BaseModel):
    name: str


class CategoryView(BaseModel):
    name: str
    # Ajustes, whatever its name is now: it cannot be removed.
    is_system: bool
    # Merchants that will get this category in the next imports.
    merchant_count: int
    # In every statement; the other two are the newest statement's.
    transaction_count: int
    month_count: int
    month_total_cents: int


class CategoriesView(BaseModel):
    # The newest statement's, or None when there is none.
    month: str | None
    categories: list[CategoryView]


class NewCategory(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str


class NewName(NewCategory):
    new_name: str


class Removed(BaseModel):
    transaction_count: int
    merchant_count: int


@router.get("")
def read_categories(session: SessionDep) -> list[Named]:
    with session.begin():
        return [Named(name=name) for name in category_names(session)]


@router.get("/summary")
def read_summary(session: SessionDep) -> CategoriesView:
    with session.begin():
        month, summaries = summarize_categories(session)
    return CategoriesView(
        month=None if month is None else month_text(month),
        categories=[CategoryView(**asdict(each)) for each in summaries],
    )


# Never POST, for the same reason as the edits in transactions.py. The names are
# not in the path, because they can have a slash.
@router.put("", status_code=201)
def create(new: NewCategory, session: SessionDep) -> Named:
    with session.begin():
        return Named(name=create_category(session, new.name))


@router.patch("")
def rename(change: NewName, session: SessionDep) -> Named:
    with session.begin():
        return Named(name=rename_category(session, change.name, change.new_name))


@router.delete("")
def remove(
    session: SessionDep,
    name: str,
    transaction_count: Annotated[int, Query(ge=0)],
    merchant_count: Annotated[int, Query(ge=0)],
) -> Removed:
    with session.begin():
        remove_category(session, name, transaction_count, merchant_count)
    return Removed(transaction_count=transaction_count, merchant_count=merchant_count)


# In the three below, the caller owns the transaction, which must be new.


def create_category(session: Session, text: str) -> str:
    """Returns the name as it was stored."""
    name = _clean(text)
    take_write_lock(session)
    _refuse_repeated(session, name)
    session.add(Category(name=name))
    return name


def rename_category(session: Session, current: str, text: str) -> str:
    """Returns the name as it was stored."""
    name = _clean(text)
    take_write_lock(session)
    category_id = find_category(session, current)
    _refuse_repeated(session, name, except_id=category_id)
    session.execute(
        update(Category).where(Category.id == category_id).values(name=name)
    )
    return name


def remove_category(
    session: Session, name: str, transaction_count: int, merchant_count: int
) -> None:
    """Removes the category from every transaction and merchant too.

    The counts are what the user was told would lose it. With any other number,
    nothing is removed, because that is not what was confirmed.
    """
    take_write_lock(session)
    category_id = find_category(session, name)
    if session.get_one(Category, category_id).system_key is not None:
        raise ApiError(
            409,
            "system_category",
            "O aplicativo usa esta categoria nos ajustes a crédito. "
            "Ela pode ser renomeada, mas não removida.",
        )
    counts = tuple(
        session.scalars(
            select(func.count())
            .select_from(table)
            .where(table.category_id == category_id)
        ).one()
        for table in (Transaction, Merchant)
    )
    if counts != (transaction_count, merchant_count):
        raise ApiError(
            409,
            "category_changed",
            "Os lançamentos ou estabelecimentos desta categoria mudaram. "
            "Confira de novo.",
        )
    # The foreign keys clear the transactions and the merchants' memory.
    session.execute(
        delete(Category).where(Category.id == category_id),
        execution_options={"synchronize_session": False},
    )


def _clean(text: str) -> str:
    name = clean_name(text)
    if name is None:
        raise ApiError(
            422,
            "invalid_category",
            f"O nome deve ter de 1 a {MAX_NAME_LENGTH} caracteres, "
            "sem caracteres invisíveis.",
        )
    if name_key(name) == name_key(RESERVED_NAME):
        raise ApiError(
            422,
            "reserved_category",
            f"“{RESERVED_NAME}” indica a falta de uma categoria. Escolha outro nome.",
        )
    return name


def _refuse_repeated(
    session: Session, name: str, *, except_id: int | None = None
) -> None:
    """Call it with the write lock: the database only refuses exact repeats."""
    for id_, stored in session.execute(select(Category.id, Category.name)):
        if id_ != except_id and name_key(stored) == name_key(name):
            raise ApiError(409, "category_exists", f"Já existe a categoria “{stored}”.")
