"""Gives what the app without a login holds to somebody who signs in.

The local user gets the identity, and the account that the login had just created
goes away. So no row of a statement changes, and it can only happen once.
"""

from sqlalchemy import Engine, select, update
from sqlalchemy.orm import Session

from app.database import AccountSession, take_write_lock
from app.errors import ApiError
from app.models import LOCAL_USER_ID, LoginSession, Statement, User


def offers_local_data(session: Session, user_id: int) -> bool:
    return refusal_to_link(session, user_id, needs_username=True) is None


def link_local_data(
    engine: Engine, user_id: int, *, needs_username: bool = True
) -> None:
    """From now on `user_id` is nobody: the same person is the local user.

    `needs_username` is only off for who has the server, who can say whose it is.
    """
    with AccountSession(engine) as session, session.begin():
        take_write_lock(session)
        refusal = refusal_to_link(session, user_id, needs_username=needs_username)
        if refusal is not None:
            raise refusal
        account = session.get_one(User, user_id)
        local = session.get_one(User, LOCAL_USER_ID)
        issuer, subject = account.issuer, account.subject
        username, name = account.username, account.name
        # Who is signed in stays so.
        session.execute(
            update(LoginSession)
            .where(LoginSession.user_id == user_id)
            .values(user_id=LOCAL_USER_ID),
            execution_options={"synchronize_session": False},
        )
        # Its card, categories and tags go too. It has no statement (T113).
        session.delete(account)
        session.flush()
        local.issuer, local.subject = issuer, subject
        local.username, local.name = username, name or local.name


def refusal_to_link(
    session: Session, user_id: int, *, needs_username: bool
) -> ApiError | None:
    """Why this account cannot get the data, if it cannot."""
    account = session.get(User, user_id)
    # Gone: another answer of the same person came first.
    if user_id == LOCAL_USER_ID or account is None:
        return ApiError(409, "already_linked", "Estes dados já são desta conta.")
    local = session.get_one(User, LOCAL_USER_ID)
    if local.issuer is not None:
        return ApiError(
            409, "data_has_owner", "Os dados guardados sem login já são de uma conta."
        )
    if needs_username and not _is_same(account.username, local.username):
        return ApiError(
            409,
            "other_username",
            "O usuário desta conta não é o que foi informado na Cédula sem login.",
        )
    has_statements = select(Statement.id).where(Statement.user_id == user_id).limit(1)
    if session.scalar(has_statements) is not None:
        return ApiError(
            409,
            "account_has_statements",
            "Esta conta já tem faturas, e as duas não podem ser juntadas.",
        )
    return None


def _is_same(one: str | None, other: str | None) -> bool:
    return bool(one and other) and one.casefold() == other.casefold()
