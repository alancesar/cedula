"""The users, what each one starts with, and who is signed in.

Nothing here has a user's filter.
"""

import hashlib
import secrets
import time

from sqlalchemy import Engine, delete, func, or_, select
from sqlalchemy.orm import Session

from app.database import AccountSession, take_write_lock
from app.models import (
    ADJUSTMENTS_KEY,
    LOCAL_USER_ID,
    Card,
    Category,
    LoginSession,
    User,
)
from app.oidc import Identity

SESSION_SECONDS = 7 * 24 * 60 * 60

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


def sign_in(
    engine: Engine, identity: Identity, *, replaces: str | None
) -> tuple[str, bool]:
    """The token of a new session, and whether this login created the account."""
    now = int(time.time())
    token = secrets.token_urlsafe(32)
    with AccountSession(engine) as session, session.begin():
        # Two first logins at the same time are one account.
        take_write_lock(session)
        user = session.scalars(
            select(User).where(
                User.issuer == identity.issuer, User.subject == identity.subject
            )
        ).one_or_none()
        is_new = user is None
        if user is None:
            user = add_user(
                session,
                issuer=identity.issuer,
                subject=identity.subject,
                username=identity.username,
                name=identity.name,
            )
        else:
            user.username = identity.username
            user.name = identity.name
        session.execute(
            delete(LoginSession).where(
                or_(
                    LoginSession.expires_at <= now,
                    LoginSession.token_hash == _hash(replaces or ""),
                )
            )
        )
        session.add(
            LoginSession(
                token_hash=_hash(token),
                user_id=user.id,
                expires_at=now + SESSION_SECONDS,
            )
        )
    return token, is_new


def signed_in_user(engine: Engine, token: str, issuer: str) -> int | None:
    """Who the cookie belongs to, while its session and its provider are the same."""
    with AccountSession(engine) as session, session.begin():
        return session.scalar(
            select(User.id)
            .join(LoginSession, LoginSession.user_id == User.id)
            .where(
                LoginSession.token_hash == _hash(token),
                LoginSession.expires_at > int(time.time()),
                User.issuer == issuer,
            )
        )


def account_of(engine: Engine, issuer: str, subject: str) -> int | None:
    """The user of this identity, if it has signed in before."""
    with AccountSession(engine) as session, session.begin():
        return session.scalar(
            select(User.id).where(User.issuer == issuer, User.subject == subject)
        )


def sign_out(engine: Engine, token: str) -> None:
    with AccountSession(engine) as session, session.begin():
        session.execute(
            delete(LoginSession).where(LoginSession.token_hash == _hash(token))
        )


def count_other_accounts(engine: Engine) -> int:
    """The accounts that nobody can reach while there is no login."""
    with AccountSession(engine) as session, session.begin():
        return session.scalar(select(func.count()).where(User.id != LOCAL_USER_ID)) or 0


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode(errors="replace")).hexdigest()
