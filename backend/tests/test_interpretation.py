from datetime import date
from time import process_time

import pytest

from app.interpretation import (
    Installment,
    InterpretedTransaction,
    interpret_transactions,
)
from app.models import TransactionType
from app.ofx import RawTransaction

# Stands for the refund's words that were never seen unmasked.
MIDDLE = "palavras inventadas"


def raw(description: str, cents: int, fitid: str = "fit-1") -> RawTransaction:
    return RawTransaction(fitid, date(2026, 12, 1), description, cents)


def charge(name: str, cents: int, fitid: str) -> RawTransaction:
    return raw(f'IOF de "{name}"', cents, fitid)


def refund(name: str, cents: int, fitid: str) -> RawTransaction:
    return raw(f"IOF de {MIDDLE} de {name}", -cents, fitid)


def interpret_one(description: str, cents: int) -> InterpretedTransaction:
    (transaction,) = interpret_transactions([raw(description, cents)])
    return transaction


def sources(*transactions: RawTransaction) -> list[int | None]:
    return [t.iof_source for t in interpret_transactions(transactions)]


def test_purchase():
    transaction = raw("Loja Inventada", 1000)

    assert interpret_transactions([transaction]) == (
        InterpretedTransaction(
            raw=transaction,
            type=TransactionType.PURCHASE,
            merchant_name="Loja Inventada",
            installment=None,
            iof_source=None,
        ),
    )


@pytest.mark.parametrize(
    ("description", "cents", "expected"),
    [
        ('IOF de "Loja Inventada"', 35, TransactionType.IOF),
        (f"IOF de {MIDDLE} de Loja", -35, TransactionType.IOF_REFUND),
        ("Ajuste a crédito", -500, TransactionType.CREDIT_ADJUSTMENT),
        ("Pagamento recebido", -90000, TransactionType.PAYMENT),
    ],
)
def test_other_types_have_no_merchant(
    description: str, cents: int, expected: TransactionType
):
    transaction = interpret_one(description, cents)

    assert transaction.type is expected
    assert transaction.merchant_name is None
    assert transaction.installment is None
    assert transaction.iof_source is None


def test_store_refund_is_a_negative_purchase_of_the_same_merchant():
    purchase, store_refund = interpret_transactions(
        [raw("Loja Inventada", 1000), raw("Loja Inventada", -1000, "fit-2")]
    )

    assert store_refund.type is TransactionType.PURCHASE
    assert store_refund.merchant_name == purchase.merchant_name
    assert store_refund.raw.amount_cents == -1000


@pytest.mark.parametrize(
    ("description", "cents"),
    [
        # Payment: only the whole text, and only as a credit.
        ("Pagamento recebido", 1000),
        ("Pagamento Fictício", -1000),
        ("Pagamento recebido Loja", -1000),
        ("Loja Pagamento recebido", -1000),
        # Adjustment: the same.
        ("Ajuste a crédito", 1000),
        ("Ajuste a crédito Loja", -1000),
        ("Loja Ajuste a crédito", -1000),
        # IOF: only at the start.
        ("IOFlex Academia", 1000),
        ("IOFlex Academia", -1000),
        ("Loja IOF de Teste", 1000),
        ("Loja IOF de Teste", -1000),
        # Zero is neither a charge nor a credit.
        ("Loja Inventada", 0),
        ('IOF de "Loja"', 0),
        ("Ajuste a crédito", 0),
        ("Pagamento recebido", 0),
    ],
)
def test_text_that_only_looks_like_another_type_is_a_purchase(
    description: str, cents: int
):
    transaction = interpret_one(description, cents)

    assert transaction.type is TransactionType.PURCHASE
    assert transaction.merchant_name == description


@pytest.mark.parametrize(
    ("description", "merchant", "installment"),
    [
        ("Loja - Parcela 2/3", "Loja", Installment(2, 3)),
        ("Loja - NuPay - 3/3", "Loja", Installment(3, 3)),
        ("Loja-Sul - Parcela 1/12", "Loja-Sul", Installment(1, 12)),
        ("Loja - Centro - NuPay - 1/2", "Loja - Centro", Installment(1, 2)),
        ("Loja 24/7 - Parcela 1/1", "Loja 24/7", Installment(1, 1)),
    ],
)
@pytest.mark.parametrize("cents", [1000, -1000])
def test_installment_formats(
    description: str, merchant: str, installment: Installment, cents: int
):
    transaction = interpret_one(description, cents)

    assert transaction.type is TransactionType.PURCHASE
    assert transaction.merchant_name == merchant
    assert transaction.installment == installment
    assert transaction.raw.description == description


@pytest.mark.parametrize(
    "description",
    [
        "Loja 24/7",
        "Loja - 2/3",
        "Loja - Parcela 0/3",
        "Loja - Parcela 4/3",
        "Loja - Parcela 0/0",
        "Loja - Parcela 2/3 Centro",
        "Loja - Parcela 2/3/4",
        "Loja - Parcela 2",
        "Loja - Parcela ２/３",
        "Loja Parcela 2/3",
        "- Parcela 2/3",
        " - Parcela 2/3",
        "Loja - NuPay",
        "Loja - NuPay 3/3",
        "Loja - NuPay - 4/3",
    ],
)
def test_text_that_only_looks_like_an_installment(description: str):
    transaction = interpret_one(description, 1000)

    assert transaction.installment is None
    assert transaction.merchant_name == description


def test_keywords_ignore_case():
    types = [
        interpret_one(description, cents).type
        for description, cents in [
            ("PAGAMENTO RECEBIDO", -1000),
            ("AJUSTE A CRÉDITO", -1000),
            ('iof de "Loja"', 35),
        ]
    ]

    assert types == [
        TransactionType.PAYMENT,
        TransactionType.CREDIT_ADJUSTMENT,
        TransactionType.IOF,
    ]
    assert interpret_one("Loja - PARCELA 2/3", 1000).installment == Installment(2, 3)


@pytest.mark.parametrize(
    "name",
    ["Loja", "Casa de Pão de Mel", "Loja de", "Site#123", 'Loja "Aspas"', "A - B"],
)
def test_iof_and_its_refund_link_to_the_purchase(name: str):
    # The refund comes first: the file order does not matter.
    assert sources(
        refund(name, 35, "fit-9"),
        raw("Outra", 2000, "fit-2"),
        charge(name, 35, "fit-1"),
        raw(name, 1000, "fit-1"),
    ) == [3, None, 3, None]


def test_iof_links_by_fitid_even_if_the_names_differ():
    assert sources(raw("Loja", 1000), charge("Outra", 35, "fit-1")) == [None, 0]


def test_several_iofs_can_come_from_one_purchase():
    assert sources(
        raw("Loja", 1000), charge("Loja", 35, "fit-1"), charge("Loja", 7, "fit-1")
    ) == [None, 0, 0]


def test_iof_without_a_purchase_stays_unlinked():
    assert sources(
        raw("Loja", 1000), charge("Loja", 35, "fit-2"), refund("Loja", 35, "fit-3")
    ) == [None, None, None]


def test_iof_with_two_candidate_purchases_stays_unlinked():
    assert sources(
        raw("Loja", 1000), raw("Outra", 2000), charge("Loja", 35, "fit-1")
    ) == [None, None, None]


@pytest.mark.parametrize("cents", [0, -1000])
def test_only_a_positive_purchase_is_the_source_of_an_iof(cents: int):
    iof = charge("Loja", 35, "fit-1")

    assert sources(raw("Loja", cents), iof) == [None, None]
    assert sources(raw("Loja", cents), raw("Loja", 1000), iof) == [None, None, 1]


@pytest.mark.parametrize(
    "unmatched",
    [
        pytest.param(refund("Outra", 35, "fit-9"), id="other-name"),
        pytest.param(refund("Loja de Mel", 34, "fit-9"), id="other-amount"),
        pytest.param(refund("LOJA DE MEL", 35, "fit-9"), id="other-case"),
        pytest.param(refund("Mel", 35, "fit-9"), id="suffix-of-the-name"),
        pytest.param(refund("Loja de Mel e Cia", 35, "fit-9"), id="longer-name"),
        pytest.param(raw("IOF de Loja de", -35, "fit-9"), id="no-name"),
        pytest.param(raw("IOF de Loja de Mel", -35, "fit-9"), id="no-middle-words"),
        pytest.param(raw("IOF de  de Loja de Mel", -35, "fit-9"), id="blank-middle"),
        # Sharing the FITID is not what links a refund.
        pytest.param(refund("Outra", 35, "fit-1"), id="same-fitid"),
    ],
)
def test_refund_without_a_match_stays_unlinked(unmatched: RawTransaction):
    transactions = interpret_transactions(
        [
            raw("Loja de Mel", 1000),
            charge("Loja de Mel", 35, "fit-1"),
            unmatched,
        ]
    )

    assert [t.iof_source for t in transactions] == [None, 0, None]
    assert transactions[2].type is TransactionType.IOF_REFUND


def test_iof_without_quotes_has_no_name_to_match_a_refund():
    assert sources(
        raw("Loja", 1000), raw("IOF de Loja", 35), refund("Loja", 35, "fit-9")
    ) == [None, 0, None]


def test_identical_iofs_of_different_purchases_leave_the_refunds_unlinked():
    assert sources(
        raw("Loja", 1000, "fit-1"),
        charge("Loja", 35, "fit-1"),
        raw("Loja", 1000, "fit-2"),
        charge("Loja", 35, "fit-2"),
        refund("Loja", 35, "fit-3"),
        refund("Loja", 35, "fit-4"),
    ) == [None, 0, None, 2, None, None]


def test_identical_iofs_of_the_same_purchase_link_the_refunds():
    assert sources(
        raw("Loja", 1000, "fit-1"),
        charge("Loja", 35, "fit-1"),
        charge("Loja", 35, "fit-1"),
        refund("Loja", 35, "fit-3"),
        refund("Loja", 35, "fit-4"),
    ) == [None, 0, 0, 0, 0]


def test_an_unlinked_identical_iof_leaves_the_refund_unlinked():
    assert sources(
        raw("Loja", 1000, "fit-1"),
        charge("Loja", 35, "fit-1"),
        charge("Loja", 35, "fit-2"),
        refund("Loja", 35, "fit-3"),
    ) == [None, 0, None, None]


def test_more_refunds_than_iofs_stay_unlinked():
    assert sources(
        raw("Loja", 1000, "fit-1"),
        charge("Loja", 35, "fit-1"),
        refund("Loja", 35, "fit-3"),
        refund("Loja", 35, "fit-4"),
    ) == [None, 0, None, None]


def test_refund_matching_two_names_links_only_to_a_shared_purchase():
    def link(second_fitid: str) -> int | None:
        return sources(
            raw("Pão de Mel", 1000, "fit-1"),
            raw("Mel", 1000, "fit-2"),
            charge("Pão de Mel", 35, "fit-1"),
            charge("Mel", 35, second_fitid),
            refund("Pão de Mel", 35, "fit-3"),
        )[-1]

    assert link("fit-2") is None
    assert link("fit-1") == 0


def test_every_transaction_comes_out_once_in_file_order_and_unchanged():
    transactions = [
        raw("Pagamento recebido", -90000, "fit-1"),
        raw("Loja - Parcela 2/3", 1000, "fit-2"),
        raw("Loja - Parcela 2/3", 1000, "fit-2"),
        charge("Loja", 35, "fit-2"),
        refund("Loja", 35, "fit-3"),
        raw("Ajuste a crédito", -1, "fit-4"),
    ]

    assert [t.raw for t in interpret_transactions(transactions)] == transactions
    assert interpret_transactions([]) == ()


@pytest.mark.parametrize(
    "pair",
    [
        pytest.param(
            (charge("Loja", 35, "fit-1"), refund("Loja", 35, "fit-1")), id="same-name"
        ),
        pytest.param(
            (charge("x", 35, "fit-1"), raw("IOF de x" + " de" * 82, -35)),
            id="many-splits",
        ),
        pytest.param(
            (raw("x" + " " * 253 + "x", 35), raw(" - Parcela 1/2" * 18 + "x", 35)),
            id="almost-installments",
        ),
    ],
)
def test_largest_file_is_interpreted_quickly(pair: tuple[RawTransaction, ...]):
    # About as many transactions as parse_ofx accepts.
    transactions = [raw("Loja", 1000), *(pair * 13_000)]

    started = process_time()
    interpret_transactions(transactions)

    # Takes under a second; comparing every pair would take far longer.
    assert process_time() - started < 5
