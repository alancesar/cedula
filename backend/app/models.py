from datetime import date
from enum import StrEnum

from sqlalchemy import (
    CheckConstraint,
    Column,
    Enum,
    ForeignKey,
    MetaData,
    String,
    Table,
    UniqueConstraint,
    column,
    extract,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship

# Identifies the Ajustes category even after it is renamed.
ADJUSTMENTS_KEY = "adjustments"


class Base(DeclarativeBase):
    metadata = MetaData(
        naming_convention={
            "ix": "ix_%(table_name)s_%(column_0_N_name)s",
            "uq": "uq_%(table_name)s_%(column_0_N_name)s",
            "ck": "ck_%(table_name)s_%(constraint_name)s",
            "fk": "fk_%(table_name)s_%(column_0_N_name)s_%(referred_table_name)s",
            "pk": "pk_%(table_name)s",
        }
    )


class TransactionType(StrEnum):
    PURCHASE = "purchase"
    IOF = "iof"
    IOF_REFUND = "iof_refund"
    CREDIT_ADJUSTMENT = "credit_adjustment"
    PAYMENT = "payment"


class Card(Base):
    __tablename__ = "cards"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(100), unique=True)


class Category(Base):
    __tablename__ = "categories"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(100), unique=True)
    # Set only on categories the system relies on, which cannot be removed.
    system_key: Mapped[str | None] = mapped_column(String(50), unique=True)


class Tag(Base):
    __tablename__ = "tags"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(100), unique=True)


class Merchant(Base):
    __tablename__ = "merchants"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(255), unique=True)
    # Category remembered for future imports.
    category_id: Mapped[int | None] = mapped_column(
        ForeignKey("categories.id", ondelete="SET NULL"), index=True
    )


class Statement(Base):
    __tablename__ = "statements"
    __table_args__ = (
        UniqueConstraint("card_id", "month"),
        CheckConstraint(extract("day", column("month")) == 1, name="month_first_day"),
        CheckConstraint("period_start <= period_end", name="period_order"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    card_id: Mapped[int] = mapped_column(ForeignKey("cards.id", ondelete="RESTRICT"))
    # Closing month, stored as its first day.
    month: Mapped[date]
    period_start: Mapped[date]
    period_end: Mapped[date]
    file_hash: Mapped[str] = mapped_column(String(64), unique=True)


transaction_tags = Table(
    "transaction_tags",
    Base.metadata,
    Column(
        "transaction_id",
        ForeignKey("transactions.id", ondelete="CASCADE"),
        primary_key=True,
    ),
    Column(
        "tag_id",
        ForeignKey("tags.id", ondelete="CASCADE"),
        primary_key=True,
        index=True,
    ),
)


class Transaction(Base):
    __tablename__ = "transactions"
    __table_args__ = (
        # A CHECK that evaluates to NULL passes, hence the explicit IS NOT NULL.
        CheckConstraint(
            "(installment_number IS NULL AND installment_count IS NULL) OR "
            "(installment_number IS NOT NULL AND installment_count IS NOT NULL AND "
            "installment_number BETWEEN 1 AND installment_count)",
            name="installment",
        ),
        CheckConstraint(
            "iof_source_id IS NULL OR type IN ('iof', 'iof_refund')",
            name="iof_source",
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    statement_id: Mapped[int] = mapped_column(
        ForeignKey("statements.id", ondelete="CASCADE"), index=True
    )
    merchant_id: Mapped[int | None] = mapped_column(
        ForeignKey("merchants.id", ondelete="RESTRICT"), index=True
    )
    category_id: Mapped[int | None] = mapped_column(
        ForeignKey("categories.id", ondelete="SET NULL"), index=True
    )
    # Purchase that this IOF, or IOF refund, came from.
    iof_source_id: Mapped[int | None] = mapped_column(
        ForeignKey("transactions.id", ondelete="SET NULL"), index=True
    )
    # Not unique: the IOF repeats the purchase's.
    fitid: Mapped[str] = mapped_column(String(255))
    posted_on: Mapped[date]
    description: Mapped[str] = mapped_column(String(255))
    # Spending is positive, credits are negative.
    amount_cents: Mapped[int]
    type: Mapped[TransactionType] = mapped_column(
        Enum(
            TransactionType,
            name="type",
            native_enum=False,
            create_constraint=True,
            length=20,
            values_callable=lambda types: [type_.value for type_ in types],
        )
    )
    installment_number: Mapped[int | None]
    installment_count: Mapped[int | None]

    tags: Mapped[list[Tag]] = relationship(
        secondary=transaction_tags, passive_deletes=True
    )
