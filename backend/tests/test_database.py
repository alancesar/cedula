from pathlib import Path

import pytest

from app.database import database_url


def test_the_variable_chooses_the_database(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("CEDULA_DATABASE_URL", "sqlite:////invented/other.db")

    assert database_url() == "sqlite:////invented/other.db"


def test_without_the_variable_it_is_the_file_in_backend(
    monkeypatch: pytest.MonkeyPatch,
):
    monkeypatch.delenv("CEDULA_DATABASE_URL", raising=False)

    path = Path(__file__).resolve().parents[1] / "cedula.db"
    assert database_url() == f"sqlite:///{path}"
