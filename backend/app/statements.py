from dataclasses import asdict
from datetime import date
from typing import Annotated

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.database import SessionDep
from app.errors import ApiError
from app.importing import (
    Situation,
    StoredStatement,
    import_statement,
    preview_statement,
    suggested_month,
)
from app.listing import list_statements
from app.months import month_text, to_month
from app.ofx import FILE_TOO_LARGE, MAX_FILE_BYTES, parse_ofx

router = APIRouter(prefix="/api/statements")


class StatementCounts(BaseModel):
    total_cents: int
    transaction_count: int
    payment_count: int
    categorized_count: int
    uncategorized_count: int


class CurrentStatement(BaseModel):
    id: int
    month: str
    period_start: date
    period_end: date
    total_cents: int
    transaction_count: int


class StatementPreview(StatementCounts):
    situation: Situation
    suggested_month: str
    month: str
    period_start: date
    period_end: date
    current_statement: CurrentStatement | None


class ImportedStatement(StatementCounts):
    id: int
    month: str
    period_start: date
    period_end: date


class ListedStatement(StatementCounts):
    month: str
    period_start: date
    period_end: date
    # Lines of the table still to categorize: a purchase and its IOF are one.
    pending_count: int


async def read_file(request: Request) -> bytes:
    """Reads the raw body, giving up as soon as it passes the limit.

    The content type is required because browsers let any website post the simple
    ones here without asking first, and there is no authentication.
    """
    content_type = request.headers.get("content-type", "").partition(";")[0]
    if content_type.strip().lower() != "application/octet-stream":
        raise ApiError(
            415, "invalid_content_type", "Envie o arquivo OFX no corpo da requisição."
        )
    content = bytearray()
    async for chunk in request.stream():
        if len(content) + len(chunk) > MAX_FILE_BYTES:
            raise ApiError(413, "file_too_large", FILE_TOO_LARGE)
        content += chunk
    return bytes(content)


FileContent = Annotated[bytes, Depends(read_file)]


@router.get("")
def read_statements(session: SessionDep) -> list[ListedStatement]:
    with session.begin():
        return listed_statements(session)


def listed_statements(session: Session) -> list[ListedStatement]:
    """The caller owns the transaction."""
    return [
        ListedStatement(
            month=month_text(statement.month),
            period_start=statement.period_start,
            period_end=statement.period_end,
            pending_count=statement.pending_count,
            **asdict(statement.counts),
        )
        for statement in list_statements(session)
    ]


# Not async, so that parsing and the database run outside the event loop.
@router.post("/preview")
def preview(
    content: FileContent, session: SessionDep, month: str | None = None
) -> StatementPreview:
    chosen = None if month is None else to_month(month)
    parsed = parse_ofx(content)
    suggested = suggested_month(parsed)
    chosen = chosen or suggested
    with session.begin():
        result = preview_statement(session, parsed, chosen)
    return StatementPreview(
        situation=result.situation,
        suggested_month=month_text(suggested),
        month=month_text(chosen),
        period_start=parsed.period_start,
        period_end=parsed.period_end,
        current_statement=_current(result.current),
        **asdict(result.counts),
    )


@router.post("", status_code=201)
def create(
    content: FileContent,
    session: SessionDep,
    month: str | None = None,
    replace: bool = False,
) -> ImportedStatement:
    chosen = to_month(month)
    parsed = parse_ofx(content)
    with session.begin():
        stored = import_statement(session, parsed, chosen, replace=replace)
    return ImportedStatement(
        id=stored.id,
        month=month_text(stored.month),
        period_start=stored.period_start,
        period_end=stored.period_end,
        **asdict(stored.counts),
    )


def _current(statement: StoredStatement | None) -> CurrentStatement | None:
    if statement is None:
        return None
    return CurrentStatement(
        id=statement.id,
        month=month_text(statement.month),
        period_start=statement.period_start,
        period_end=statement.period_end,
        total_cents=statement.counts.total_cents,
        transaction_count=statement.counts.transaction_count,
    )
