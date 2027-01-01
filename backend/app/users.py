"""The users, and what each one starts with. Nothing here has a user's filter."""

from sqlalchemy.orm import Session

from app.models import ADJUSTMENTS_KEY, Card, Category, User

# The only card in V1.
CARD_NAME = "Nubank"

# Name and system_key. The first migration has its own copy, for the local user.
DEFAULT_CATEGORIES = (
    ("Alimentação", None),
    ("Mercado", None),
    ("Transporte", None),
    ("Moradia e casa", None),
    ("Saúde e beleza", None),
    ("Vestuário", None),
    ("Lazer e viagem", None),
    ("Assinaturas e software", None),
    ("Educação", None),
    ("Pets", None),
    ("Presentes", None),
    ("Outros", None),
    ("Ajustes", ADJUSTMENTS_KEY),
)


def add_user(
    session: Session,
    *,
    issuer: str,
    subject: str,
    username: str | None = None,
    name: str | None = None,
) -> User:
    """A new account, with its card and categories. The caller owns the transaction."""
    user = User(
        issuer=issuer,
        subject=subject,
        username=username,
        name=name,
        is_onboarded=False,
    )
    session.add(user)
    session.flush()
    session.add(Card(user_id=user.id, name=CARD_NAME))
    session.add_all(
        Category(user_id=user.id, name=category, system_key=system_key)
        for category, system_key in DEFAULT_CATEGORIES
    )
    session.flush()
    return user
