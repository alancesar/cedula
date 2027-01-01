import os
from collections.abc import Iterator
from pathlib import Path
from typing import Annotated

from fastapi import Depends, Request
from sqlalchemy import Engine, create_engine, event, make_url, select, update
from sqlalchemy.orm import ORMExecuteState, Session, with_loader_criteria

from app.models import LOCAL_USER_ID, Card, Owned, Statement, Transaction

DEFAULT_DATABASE_PATH = Path(__file__).resolve().parents[2] / "data" / "cedula.db"


def database_url() -> str:
    return os.environ.get("CEDULA_DATABASE_URL", f"sqlite:///{DEFAULT_DATABASE_PATH}")


def create_db_engine(url: str, *, enforce_foreign_keys: bool = True) -> Engine:
    if make_url(url).get_backend_name() != "sqlite":
        return create_engine(url, hide_parameters=True)

    if make_url(url).database == str(DEFAULT_DATABASE_PATH):
        # Git ignores this folder, and SQLite does not create it.
        DEFAULT_DATABASE_PATH.parent.mkdir(exist_ok=True)

    # Without autocommit=False, sqlite3 leaves CREATE TABLE out of the transaction.
    # Error messages carry the parameters by default: statement data in the logs.
    engine = create_engine(
        url, connect_args={"autocommit": False}, hide_parameters=True
    )

    if enforce_foreign_keys:

        @event.listens_for(engine, "connect")
        def enable_foreign_keys(dbapi_connection, _connection_record):
            # SQLite ignores this PRAGMA inside a transaction.
            dbapi_connection.autocommit = True
            dbapi_connection.execute("PRAGMA foreign_keys=ON")
            dbapi_connection.autocommit = False

    return engine


class UserSession(Session):
    """A session that only reaches what belongs to one user.

    The filter is added to every query on the models, so none of them needs its own.
    An update that gives a list of ids, and `transaction_tags` without `Transaction`,
    are not filtered: they must start from ids that a filtered query gave. Neither
    are `User`, `LoginSession`, a model's `__table__` and the bare connection.
    """

    def __init__(self, engine: Engine, user_id: int) -> None:
        super().__init__(engine)
        self.user_id = user_id


@event.listens_for(UserSession, "do_orm_execute")
def _only_the_users_rows(state: ORMExecuteState) -> None:
    if not (state.is_select or state.is_update or state.is_delete):
        return
    user_id = state.session.user_id
    statements = Statement.__table__
    theirs = select(statements.c.id).where(statements.c.user_id == user_id)
    state.statement = state.statement.options(
        with_loader_criteria(
            Owned, lambda model: model.user_id == user_id, include_aliases=True
        ),
        with_loader_criteria(
            Transaction, Transaction.statement_id.in_(theirs), include_aliases=True
        ),
    )


@event.listens_for(UserSession, "before_flush")
def _new_rows_are_the_users(session: UserSession, *_: object) -> None:
    for row in session.new:
        if isinstance(row, Owned):
            if row.user_id is None:
                row.user_id = session.user_id
            elif row.user_id != session.user_id:
                raise ValueError("The row belongs to another user.")


class AccountSession(Session):
    """A session on the accounts themselves, without the filter of `UserSession`.

    Only for signing in and linking. Every query on what belongs to a user must say
    which one.
    """


def current_user_id(request: Request) -> int:
    """Whose data the request can reach. Without a login, always the local user's."""
    if request.app.state.auth is None:
        return LOCAL_USER_ID
    # LoginGate found it. It refuses who did not sign in before any route runs.
    return request.state.user_id


UserDep = Annotated[int, Depends(current_user_id)]


def get_session(request: Request, user_id: UserDep) -> Iterator[Session]:
    """A session on the app's engine. The route opens and commits transactions."""
    with UserSession(request.app.state.engine, user_id) as session:
        yield session


def take_write_lock(session: Session) -> None:
    """Makes any other writer wait. Call it before reading, in a new transaction.

    If two of them read first, SQLite would refuse one of them later, or let it
    decide on outdated data. The update changes nothing.
    """
    session.execute(
        update(Card).values(name=Card.name),
        execution_options={"synchronize_session": False},
    )


SessionDep = Annotated[Session, Depends(get_session)]
