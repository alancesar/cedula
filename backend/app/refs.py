"""Refs: how the API names a transaction, instead of by its database id.

SQLite reuses ids after a statement is replaced, so an outdated screen could edit
another transaction. A ref says which line of which file it is: the statement's
month, the file's hash and the position in the file, which is the order of the
ids. It would break if a transaction could be deleted alone.

Agents get short refs, with only the start of the hash: copying hundreds of whole
ones is slow, and one wrong digit would refuse the batch. A month has one statement,
so the start only has to tell it from the ones that it replaced.
"""

from collections.abc import Sequence
from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.errors import ApiError
from app.models import Statement
from app.months import month_text

SHORT_HASH_LENGTH = 12

# At most one way to write each position, and ASCII digits only.
REF_PATTERN = r"^[0-9]{4}-[0-9]{2}\.[0-9a-f]{64}\.(0|[1-9][0-9]{0,5})$"
SHORT_REF_PATTERN = REF_PATTERN.replace("{64}", f"{{{SHORT_HASH_LENGTH}}}")


def make_ref(month: date, file_hash: str, position: int) -> str:
    return f"{month_text(month)}.{file_hash}.{position}"


def stale_transactions() -> ApiError:
    return ApiError(
        409,
        "stale_transactions",
        "Os lançamentos mudaram desde que a página foi carregada. "
        "Atualize a página e tente de novo.",
    )


def short_hash(file_hash: str) -> str:
    return file_hash[:SHORT_HASH_LENGTH]


def short_ref(ref: str) -> str:
    month, file_hash, position = ref.split(".")
    return f"{month}.{short_hash(file_hash)}.{position}"


def expand_refs(session: Session, refs: Sequence[str]) -> list[str]:
    """The whole refs. The edits still check that each position exists."""
    hashes = {
        (month_text(month), short_hash(file_hash)): file_hash
        for month, file_hash in session.execute(
            select(Statement.month, Statement.file_hash)
        )
    }
    whole = []
    for ref in refs:
        month, start, position = ref.split(".")
        file_hash = hashes.get((month, start))
        if file_hash is None:
            raise stale_transactions()
        whole.append(f"{month}.{file_hash}.{position}")
    return whole
