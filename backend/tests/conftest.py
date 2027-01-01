from collections.abc import Iterator
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import Engine
from sqlalchemy.orm import Session

from app.database import UserSession, create_db_engine, database_url
from app.models import LOCAL_USER_ID
from tests.analysis_check import ANALYSIS, check_analysis

PYPROJECT = Path(__file__).resolve().parents[1] / "pyproject.toml"


@pytest.fixture(autouse=True)
def temporary_database_url(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> str:
    """No test sees the real database, not even those that do not ask for one."""
    url = f"sqlite:///{tmp_path / 'test.db'}"
    monkeypatch.setenv("CEDULA_DATABASE_URL", url)
    return url


@pytest.fixture(autouse=True)
def every_analysis_adds_up(monkeypatch: pytest.MonkeyPatch) -> None:
    """No test can get an analysis whose parts disagree, even if it does not look."""
    request = TestClient.request

    def checked_request(self, method, url, **options):
        response = request(self, method, url, **options)
        if response.url.path == ANALYSIS and response.status_code == 200:
            check_analysis(response.json())
        return response

    monkeypatch.setattr(TestClient, "request", checked_request)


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
    with UserSession(engine, LOCAL_USER_ID) as session:
        yield session
