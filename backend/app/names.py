"""The rules for the names that the user gives, to tags and to categories."""

import unicodedata

MAX_NAME_LENGTH = 50


def clean_name(text: str) -> str | None:
    """The name as it is stored, or None if it cannot be one."""
    name = unicodedata.normalize("NFC", " ".join(text.split()))
    # Control and zero-width characters would make names that only look equal.
    if not 1 <= len(name) <= MAX_NAME_LENGTH or not name.isprintable():
        return None
    return name


def name_key(name: str) -> str:
    """Equal for the names that are the same one: case differs, accents do not."""
    return unicodedata.normalize("NFC", name.casefold())
