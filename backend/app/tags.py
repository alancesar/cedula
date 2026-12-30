"""The rules for tag names. The database only refuses exact repeats."""

import unicodedata
from collections.abc import Iterable

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.errors import ApiError
from app.models import Tag, transaction_tags

MAX_TAG_LENGTH = 50


def clean_tag(text: str) -> str:
    name = unicodedata.normalize("NFC", " ".join(text.split()))
    # Control and zero-width characters would make tags that only look equal.
    if not 1 <= len(name) <= MAX_TAG_LENGTH or not name.isprintable():
        raise ApiError(
            422,
            "invalid_tag",
            f"A tag deve ter de 1 a {MAX_TAG_LENGTH} caracteres, "
            "sem caracteres invisíveis.",
        )
    return name


def tag_key(name: str) -> str:
    """Equal for the names that are the same tag: case differs, accents do not."""
    return unicodedata.normalize("NFC", name.casefold())


def clean_tags(texts: Iterable[str]) -> dict[str, str]:
    """Names by key, keeping the first spelling of each."""
    names: dict[str, str] = {}
    for text in texts:
        name = clean_tag(text)
        names.setdefault(tag_key(name), name)
    return names


def unknown_tag() -> ApiError:
    return ApiError(404, "unknown_tag", "Esta tag não existe mais. Atualize a página.")


def tag_names_in_use(session: Session) -> list[str]:
    names = session.scalars(
        select(Tag.name).where(Tag.id.in_(select(transaction_tags.c.tag_id)))
    )
    return sorted(names, key=tag_key)
