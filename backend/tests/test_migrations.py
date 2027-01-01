import subprocess
import sys
from pathlib import Path

import pytest
from alembic import command, op
from alembic.config import Config
from sqlalchemy import Engine, inspect, select, text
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


# From one user to many: 0002

# One row of each, and every link between them. All invented.
FIRST_DATA = (
    "INSERT INTO tags (id, name) VALUES (7, 'viagem')",
    "INSERT INTO merchants (id, name, category_id) VALUES (5, 'Loja', 3)",
    "INSERT INTO statements "
    "(id, card_id, month, period_start, period_end, file_hash) VALUES "
    "(4, 1, '2026-12-01', '2026-11-18', '2026-12-18', 'a')",
    "INSERT INTO transactions (id, statement_id, merchant_id, category_id, fitid, "
    "posted_on, description, amount_cents, type) VALUES "
    "(9, 4, 5, 3, 'f', '2026-12-05', 'Loja', 1050, 'purchase')",
    "INSERT INTO transactions (id, statement_id, iof_source_id, fitid, posted_on, "
    "description, amount_cents, type) VALUES "
    "(10, 4, 9, 'f', '2026-12-05', 'IOF', 5, 'iof')",
    "INSERT INTO transaction_tags (transaction_id, tag_id) VALUES (9, 7)",
)
OWNED_TABLES = ("cards", "categories", "tags", "merchants", "statements")
OLD_TABLES = (*OWNED_TABLES, "transactions", "transaction_tags")


def run(*statements: str) -> None:
    engine = create_db_engine(database_url())
    with engine.begin() as connection:
        for statement in statements:
            connection.execute(text(statement))
    engine.dispose()


def read(query: str) -> list[dict]:
    engine = create_db_engine(database_url())
    with engine.connect() as connection:
        rows = [dict(row) for row in connection.execute(text(query)).mappings()]
    engine.dispose()
    return rows


def old_rows() -> dict[str, list[dict]]:
    """Every row of the tables of 0001, without what 0002 adds."""
    return {
        table: [
            {name: value for name, value in row.items() if name != "user_id"}
            for row in read(f"SELECT * FROM {table} ORDER BY 1")
        ]
        for table in OLD_TABLES
    }


@pytest.fixture
def first_version(alembic_config: Config) -> Config:
    command.upgrade(alembic_config, "0001")
    return alembic_config


def test_everything_that_exists_goes_to_the_local_user(first_version: Config):
    run(*FIRST_DATA)
    before = old_rows()

    command.upgrade(first_version, "0002")

    assert old_rows() == before
    for table in OWNED_TABLES:
        assert read(f"SELECT DISTINCT user_id FROM {table}") == [{"user_id": 1}]
    assert read("PRAGMA foreign_key_check") == []
    assert read("SELECT id, issuer, subject, username, name FROM users") == [
        {"id": 1, "issuer": None, "subject": None, "username": None, "name": None}
    ]


@pytest.mark.parametrize(("data", "is_onboarded"), [((), 0), (FIRST_DATA, 1)])
def test_only_who_has_no_statement_gets_the_welcome(
    first_version: Config, data: tuple[str, ...], is_onboarded: int
):
    run(*data)

    command.upgrade(first_version, "0002")

    assert read("SELECT is_onboarded FROM users") == [{"is_onboarded": is_onboarded}]


def test_going_back_keeps_the_local_users_data(first_version: Config):
    run(*FIRST_DATA)
    before = old_rows()
    command.upgrade(first_version, "0002")
    run(
        "INSERT INTO users (id, issuer, subject, is_onboarded) VALUES (2, 'i', 's', 0)",
        # An empty account, which has the same names as the local user.
        "INSERT INTO cards (user_id, name) VALUES (2, 'Nubank')",
        "INSERT INTO categories (user_id, name, system_key) "
        "VALUES (2, 'Ajustes', 'adjustments')",
    )

    command.downgrade(first_version, "0001")

    assert old_rows() == before
    assert "user_id" not in read("SELECT * FROM statements")[0]


def test_going_back_never_erases_another_users_statements(first_version: Config):
    run(*FIRST_DATA)
    command.upgrade(first_version, "0002")
    run(
        "INSERT INTO users (id, issuer, subject, is_onboarded) VALUES (2, 'i', 's', 0)",
        "INSERT INTO cards (id, user_id, name) VALUES (2, 2, 'Nubank')",
        "INSERT INTO statements "
        "(user_id, card_id, month, period_start, period_end, file_hash) VALUES "
        "(2, 2, '2026-12-01', '2026-11-18', '2026-12-18', 'a')",
    )
    before = old_rows()

    with pytest.raises(RuntimeError, match="Other users have statements"):
        command.downgrade(first_version, "0001")

    assert old_rows() == before
    assert read("SELECT version_num FROM alembic_version") == [{"version_num": "0002"}]


def test_a_failure_in_the_middle_leaves_the_first_version(
    first_version: Config, monkeypatch: pytest.MonkeyPatch
):
    run(*FIRST_DATA)
    before, tables = old_rows(), table_names()
    execute = op.execute

    def fail_on_the_last_table(statement, *args, **kwargs):
        if "UPDATE statements" in str(statement):
            raise RuntimeError("falha simulada")
        return execute(statement, *args, **kwargs)

    monkeypatch.setattr(op, "execute", fail_on_the_last_table)

    with pytest.raises(RuntimeError, match="falha simulada"):
        command.upgrade(first_version, "0002")

    assert table_names() == tables
    assert old_rows() == before
    assert "user_id" not in read("SELECT * FROM cards")[0]
