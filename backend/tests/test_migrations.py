import subprocess
import sys
from pathlib import Path

import pytest
from alembic import command, op
from alembic.config import Config
from sqlalchemy import Engine, inspect, select
from sqlalchemy.orm import Session

from app.database import create_db_engine, database_url
from app.models import ADJUSTMENTS_KEY, Base, Card, Category

BACKEND = Path(__file__).resolve().parents[1]

CATEGORIES = {
    "Alimentação",
    "Mercado",
    "Transporte",
    "Moradia e casa",
    "Saúde e beleza",
    "Vestuário",
    "Lazer e viagem",
    "Assinaturas e software",
    "Educação",
    "Pets",
    "Presentes",
    "Outros",
    "Ajustes",
}


def table_names() -> set[str]:
    engine = create_db_engine(database_url())
    try:
        return set(inspect(engine).get_table_names())
    finally:
        engine.dispose()


def check_constraints(engine: Engine) -> set[tuple[str, str | None, str]]:
    inspector = inspect(engine)
    return {
        (table, check["name"], check["sqltext"])
        for table in Base.metadata.tables
        for check in inspector.get_check_constraints(table)
    }


def test_migration_goes_up_down_and_up_again(alembic_config: Config):
    expected = {*Base.metadata.tables, "alembic_version"}

    command.upgrade(alembic_config, "head")
    assert table_names() == expected

    command.downgrade(alembic_config, "base")
    assert table_names() == {"alembic_version"}

    command.upgrade(alembic_config, "head")
    assert table_names() == expected


def test_failed_migration_leaves_nothing_behind(
    alembic_config: Config, monkeypatch: pytest.MonkeyPatch
):
    create_table = op.create_table

    def fail_on_transactions(name, *args, **kwargs):
        if name == "transactions":
            raise RuntimeError("falha simulada")
        return create_table(name, *args, **kwargs)

    monkeypatch.setattr(op, "create_table", fail_on_transactions)

    with pytest.raises(RuntimeError, match="falha simulada"):
        command.upgrade(alembic_config, "head")

    assert table_names() == set()


def test_models_match_the_migration(engine: Engine, alembic_config: Config):
    command.check(alembic_config)


def test_check_constraints_match_the_migration(engine: Engine, tmp_path: Path):
    """`alembic check` compares only the names of CHECKs, not their expressions."""
    from_models = create_db_engine(f"sqlite:///{tmp_path / 'models.db'}")
    try:
        Base.metadata.create_all(from_models)
        expected = check_constraints(from_models)
    finally:
        from_models.dispose()

    assert expected
    assert check_constraints(engine) == expected


def test_migrations_do_not_depend_on_the_current_models():
    code = (
        "import runpy, sys\n"
        "for path in sys.argv[1:]: runpy.run_path(path)\n"
        "assert not [m for m in sys.modules if m.split('.')[0] == 'app']\n"
    )
    versions = sorted(str(p) for p in (BACKEND / "migrations/versions").glob("*.py"))
    assert versions

    subprocess.run([sys.executable, "-c", code, *versions], cwd=BACKEND, check=True)


def test_seeds_the_nubank_card(session: Session):
    assert session.scalars(select(Card.name)).all() == ["Nubank"]


def test_seeds_the_thirteen_categories(session: Session):
    names = session.scalars(select(Category.name)).all()

    assert len(names) == 13
    assert set(names) == CATEGORIES


def test_only_ajustes_is_a_system_category(session: Session):
    query = select(Category.name, Category.system_key).where(
        Category.system_key.is_not(None)
    )

    assert session.execute(query).all() == [("Ajustes", ADJUSTMENTS_KEY)]
