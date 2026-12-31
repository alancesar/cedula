"""The rules for tag names. The database only refuses exact repeats."""

from collections.abc import Iterable

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.errors import ApiError
from app.models import Tag, transaction_tags
from app.names import MAX_NAME_LENGTH, clean_name, name_key


def clean_tag(text: str) -> str:
    name = clean_name(text)
    if name is None:
        raise ApiError(
            422,
            "invalid_tag",
            f"A tag deve ter de 1 a {MAX_NAME_LENGTH} caracteres, "
            "sem caracteres invisíveis.",
        )
    return name


def tag_key(name: str) -> str:
    """Equal for the names that are the same tag: case differs, accents do not."""
    return name_key(name)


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
