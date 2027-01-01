from collections.abc import Iterator
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import Engine
from sqlalchemy.orm import Session

from app.database import UserSession, create_db_engine, database_url
from app.main import create_app
from app.models import LOCAL_USER_ID
from tests.analysis_check import ANALYSIS, check_analysis
from tests.fake_oidc import ENVIRONMENT, PUBLIC_URL, FakeOidc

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


@pytest.fixture
def provider(monkeypatch: pytest.MonkeyPatch) -> FakeOidc:
    """The login is on, with an invented Pocket ID."""
    for name, value in ENVIRONMENT.items():
        monkeypatch.setenv(name, value)
    provider = FakeOidc()
    monkeypatch.setattr("app.oidc.new_client", provider.client)
    return provider


@pytest.fixture
def login_client(engine: Engine, provider: FakeOidc) -> Iterator[TestClient]:
    """A browser at the public address. Nobody signed in yet."""
    with TestClient(create_app(), PUBLIC_URL, follow_redirects=False) as client:
        yield client
