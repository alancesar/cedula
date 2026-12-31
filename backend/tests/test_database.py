from pathlib import Path

import pytest

from app import database
from app.database import create_db_engine, database_url


def test_the_variable_chooses_the_database(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("CEDULA_DATABASE_URL", "sqlite:////invented/other.db")

    assert database_url() == "sqlite:////invented/other.db"


def test_without_the_variable_it_is_the_file_in_data(
    monkeypatch: pytest.MonkeyPatch,
):
    monkeypatch.delenv("CEDULA_DATABASE_URL", raising=False)

    path = Path(__file__).resolve().parents[2] / "data" / "cedula.db"
    assert database_url() == f"sqlite:///{path}"


def test_the_default_folder_is_created(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    """Git ignores data/, so a new clone does not have it."""
    monkeypatch.delenv("CEDULA_DATABASE_URL")
    path = tmp_path / "data" / "cedula.db"
    monkeypatch.setattr(database, "DEFAULT_DATABASE_PATH", path)

    engine = create_db_engine(database_url())
    with engine.connect():
        pass
    engine.dispose()

    assert path.exists()


def test_a_folder_chosen_by_the_user_is_not_created(tmp_path: Path):
    """A typing mistake must not open a new, empty database somewhere else."""
    folder = tmp_path / "mistake"

    create_db_engine(f"sqlite:///{folder / 'cedula.db'}").dispose()

    assert not folder.exists()
