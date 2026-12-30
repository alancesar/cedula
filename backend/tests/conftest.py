from collections.abc import Iterator
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import Engine
from sqlalchemy.orm import Session

from app.database import create_db_engine, database_url

PYPROJECT = Path(__file__).resolve().parents[1] / "pyproject.toml"


@pytest.fixture(autouse=True)
def temporary_database_url(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> str:
    """No test sees the real database, not even those that do not ask for one."""
    url = f"sqlite:///{tmp_path / 'test.db'}"
    monkeypatch.setenv("FINANCE_DATABASE_URL", url)
    return url


@pytest.fixture
def alembic_config() -> Config:
    return Config(toml_file=PYPROJECT)


@pytest.fixture
def engine(alembic_config: Config) -> Iterator[Engine]:
    """Migrated temporary database, opened the way the app opens its own."""
    command.upgrade(alembic_config, "head")
    engine = create_db_engine(database_url())
    yield engine
    engine.dispose()


@pytest.fixture
def session(engine: Engine) -> Iterator[Session]:
    with Session(engine) as session:
        yield session
