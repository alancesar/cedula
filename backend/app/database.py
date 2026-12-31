import os
from collections.abc import Iterator
from pathlib import Path
from typing import Annotated

from fastapi import Depends, Request
from sqlalchemy import Engine, create_engine, event, make_url, update
from sqlalchemy.orm import Session

from app.models import Card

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


def get_session(request: Request) -> Iterator[Session]:
    """A session on the app's engine. The route opens and commits transactions."""
    with Session(request.app.state.engine) as session:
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
