"""Create the users and give everything that exists to the local one.

Revision ID: 0002
Revises: 0001
Create Date: 2027-01-01
"""

import sqlalchemy as sa
from alembic import op

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None

LOCAL_USER_ID = 1

# What was unique in the whole table and is now unique for each user.
UNIQUE = {
    "cards": ("name",),
    "categories": ("name", "system_key"),
    "tags": ("name",),
    "merchants": ("name",),
    "statements": ("file_hash",),
}


def upgrade() -> None:
    op.create_table(
        "users",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("issuer", sa.String(length=255), nullable=True),
        sa.Column("subject", sa.String(length=255), nullable=True),
        sa.Column("username", sa.String(length=255), nullable=True),
        sa.Column("name", sa.String(length=255), nullable=True),
        sa.Column("is_onboarded", sa.Boolean(), nullable=False),
        sa.CheckConstraint(
            "(issuer IS NULL) = (subject IS NULL)", name=op.f("ck_users_identity")
        ),
        sa.CheckConstraint(
            "id = 1 OR issuer IS NOT NULL", name=op.f("ck_users_reachable")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_users")),
        sa.UniqueConstraint("issuer", "subject", name=op.f("uq_users_issuer_subject")),
    )
    op.create_table(
        "sessions",
        sa.Column("token_hash", sa.String(length=64), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("expires_at", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name=op.f("fk_sessions_user_id_users"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("token_hash", name=op.f("pk_sessions")),
    )
    op.create_index(op.f("ix_sessions_user_id"), "sessions", ["user_id"])

    # Who already has a statement needs no welcome.
    op.execute(
        sa.text(
            "INSERT INTO users (id, is_onboarded) "
            "SELECT :id, EXISTS (SELECT 1 FROM statements)"
        ).bindparams(id=LOCAL_USER_ID)
    )

    for table, columns in UNIQUE.items():
        with op.batch_alter_table(table) as batch:
            batch.add_column(sa.Column("user_id", sa.Integer(), nullable=True))
        op.execute(
            sa.text(f"UPDATE {table} SET user_id = :id").bindparams(id=LOCAL_USER_ID)
        )
        with op.batch_alter_table(table) as batch:
            batch.alter_column("user_id", existing_type=sa.Integer(), nullable=False)
            batch.create_foreign_key(
                op.f(f"fk_{table}_user_id_users"),
                "users",
                ["user_id"],
                ["id"],
                ondelete="RESTRICT" if table == "statements" else "CASCADE",
            )
            for column in columns:
                batch.drop_constraint(op.f(f"uq_{table}_{column}"), type_="unique")
                batch.create_unique_constraint(
                    op.f(f"uq_{table}_user_id_{column}"), ["user_id", column]
                )

    with op.batch_alter_table("cards") as batch:
        batch.create_unique_constraint(op.f("uq_cards_id_user_id"), ["id", "user_id"])
    with op.batch_alter_table("statements") as batch:
        batch.drop_constraint(op.f("fk_statements_card_id_cards"), type_="foreignkey")
        batch.create_foreign_key(
            op.f("fk_statements_card_id_user_id_cards"),
            "cards",
            ["card_id", "user_id"],
            ["id", "user_id"],
            ondelete="RESTRICT",
        )


def downgrade() -> None:
    connection = op.get_bind()
    others = f"SELECT id FROM users WHERE id <> {LOCAL_USER_ID}"
    if connection.execute(
        sa.text(f"SELECT 1 FROM statements WHERE user_id IN ({others})")
    ).first():
        raise RuntimeError(
            "Other users have statements, which the older version cannot keep."
        )

    with op.batch_alter_table("statements") as batch:
        batch.drop_constraint(
            op.f("fk_statements_card_id_user_id_cards"), type_="foreignkey"
        )
        batch.create_foreign_key(
            op.f("fk_statements_card_id_cards"),
            "cards",
            ["card_id"],
            ["id"],
            ondelete="RESTRICT",
        )
    with op.batch_alter_table("cards") as batch:
        batch.drop_constraint(op.f("uq_cards_id_user_id"), type_="unique")

    for table, columns in reversed(UNIQUE.items()):
        op.execute(sa.text(f"DELETE FROM {table} WHERE user_id IN ({others})"))
        with op.batch_alter_table(table) as batch:
            for column in columns:
                batch.drop_constraint(
                    op.f(f"uq_{table}_user_id_{column}"), type_="unique"
                )
                batch.create_unique_constraint(op.f(f"uq_{table}_{column}"), [column])
            batch.drop_constraint(op.f(f"fk_{table}_user_id_users"), type_="foreignkey")
            batch.drop_column("user_id")
    op.drop_table("sessions")
    op.drop_table("users")
