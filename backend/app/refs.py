"""Refs: how the API names a transaction, instead of by its database id.

SQLite reuses ids after a statement is replaced, so an outdated screen could edit
another transaction. A ref says which line of which file it is: the statement's
month, the file's hash and the position in the file, which is the order of the
ids. It would break if a transaction could be deleted alone.
"""

from datetime import date

# At most one way to write each position, and ASCII digits only.
REF_PATTERN = r"^[0-9]{4}-[0-9]{2}\.[0-9a-f]{64}\.(0|[1-9][0-9]{0,5})$"


def make_ref(month: date, file_hash: str, position: int) -> str:
    return f"{month.isoformat()[:7]}.{file_hash}.{position}"
