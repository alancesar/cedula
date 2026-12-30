"""Create the initial schema, the Nubank card and the categories.

Revision ID: 0001
Revises:
Create Date: 2026-12-29
"""

import sqlalchemy as sa
from alembic import op

revision = "0001"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    cards = op.create_table(
        "cards",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=100), nullable=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_cards")),
        sa.UniqueConstraint("name", name=op.f("uq_cards_name")),
    )
    categories = op.create_table(
        "categories",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=100), nullable=False),
        sa.Column("system_key", sa.String(length=50), nullable=True),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_categories")),
        sa.UniqueConstraint("name", name=op.f("uq_categories_name")),
        sa.UniqueConstraint("system_key", name=op.f("uq_categories_system_key")),
    )
    op.create_table(
        "tags",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=100), nullable=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_tags")),
        sa.UniqueConstraint("name", name=op.f("uq_tags_name")),
    )
    op.create_table(
        "merchants",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=255), nullable=False),
        sa.Column("category_id", sa.Integer(), nullable=True),
        sa.ForeignKeyConstraint(
            ["category_id"],
            ["categories.id"],
            name=op.f("fk_merchants_category_id_categories"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_merchants")),
        sa.UniqueConstraint("name", name=op.f("uq_merchants_name")),
    )
    op.create_index(op.f("ix_merchants_category_id"), "merchants", ["category_id"])
    op.create_table(
        "statements",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("card_id", sa.Integer(), nullable=False),
        sa.Column("month", sa.Date(), nullable=False),
        sa.Column("period_start", sa.Date(), nullable=False),
        sa.Column("period_end", sa.Date(), nullable=False),
        sa.Column("file_hash", sa.String(length=64), nullable=False),
        # sa.extract renders each database's own date function.
        sa.CheckConstraint(
            sa.extract("day", sa.column("month")) == 1,
            name=op.f("ck_statements_month_first_day"),
        ),
        sa.CheckConstraint(
            "period_start <= period_end", name=op.f("ck_statements_period_order")
        ),
        sa.ForeignKeyConstraint(
            ["card_id"],
            ["cards.id"],
            name=op.f("fk_statements_card_id_cards"),
            ondelete="RESTRICT",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_statements")),
        sa.UniqueConstraint(
            "card_id", "month", name=op.f("uq_statements_card_id_month")
        ),
        sa.UniqueConstraint("file_hash", name=op.f("uq_statements_file_hash")),
    )
    op.create_table(
        "transactions",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("statement_id", sa.Integer(), nullable=False),
        sa.Column("merchant_id", sa.Integer(), nullable=True),
        sa.Column("category_id", sa.Integer(), nullable=True),
        sa.Column("iof_source_id", sa.Integer(), nullable=True),
        sa.Column("fitid", sa.String(length=255), nullable=False),
        sa.Column("posted_on", sa.Date(), nullable=False),
        sa.Column("description", sa.String(length=255), nullable=False),
        sa.Column("amount_cents", sa.Integer(), nullable=False),
        sa.Column("type", sa.String(length=20), nullable=False),
        sa.Column("installment_number", sa.Integer(), nullable=True),
        sa.Column("installment_count", sa.Integer(), nullable=True),
        sa.CheckConstraint(
            "type IN ('purchase', 'iof', 'iof_refund', 'credit_adjustment', 'payment')",
            name=op.f("ck_transactions_type"),
        ),
        sa.CheckConstraint(
            "(installment_number IS NULL AND installment_count IS NULL) OR "
            "(installment_number IS NOT NULL AND installment_count IS NOT NULL AND "
            "installment_number BETWEEN 1 AND installment_count)",
            name=op.f("ck_transactions_installment"),
        ),
        sa.CheckConstraint(
            "iof_source_id IS NULL OR type IN ('iof', 'iof_refund')",
            name=op.f("ck_transactions_iof_source"),
        ),
        sa.ForeignKeyConstraint(
            ["statement_id"],
            ["statements.id"],
            name=op.f("fk_transactions_statement_id_statements"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["merchant_id"],
            ["merchants.id"],
            name=op.f("fk_transactions_merchant_id_merchants"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["category_id"],
            ["categories.id"],
            name=op.f("fk_transactions_category_id_categories"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["iof_source_id"],
            ["transactions.id"],
            name=op.f("fk_transactions_iof_source_id_transactions"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_transactions")),
    )
    for column in ("statement_id", "merchant_id", "category_id", "iof_source_id"):
        op.create_index(op.f(f"ix_transactions_{column}"), "transactions", [column])
    op.create_table(
        "transaction_tags",
        sa.Column("transaction_id", sa.Integer(), nullable=False),
        sa.Column("tag_id", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(
            ["transaction_id"],
            ["transactions.id"],
            name=op.f("fk_transaction_tags_transaction_id_transactions"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["tag_id"],
            ["tags.id"],
            name=op.f("fk_transaction_tags_tag_id_tags"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint(
            "transaction_id", "tag_id", name=op.f("pk_transaction_tags")
        ),
    )
    op.create_index(op.f("ix_transaction_tags_tag_id"), "transaction_tags", ["tag_id"])

    op.bulk_insert(cards, [{"name": "Nubank"}])
    op.bulk_insert(
        categories,
        [
            {"name": "Alimentação", "system_key": None},
            {"name": "Mercado", "system_key": None},
            {"name": "Transporte", "system_key": None},
            {"name": "Moradia e casa", "system_key": None},
            {"name": "Saúde e beleza", "system_key": None},
            {"name": "Vestuário", "system_key": None},
            {"name": "Lazer e viagem", "system_key": None},
            {"name": "Assinaturas e software", "system_key": None},
            {"name": "Educação", "system_key": None},
            {"name": "Pets", "system_key": None},
            {"name": "Presentes", "system_key": None},
            {"name": "Outros", "system_key": None},
            {"name": "Ajustes", "system_key": "adjustments"},
        ],
    )


def downgrade() -> None:
    op.drop_table("transaction_tags")
    op.drop_table("transactions")
    op.drop_table("statements")
    op.drop_table("merchants")
    op.drop_table("tags")
    op.drop_table("categories")
    op.drop_table("cards")
