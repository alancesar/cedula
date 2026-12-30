import hashlib
from datetime import date
from time import process_time

import pytest

from app.ofx import InvalidOfxError, RawTransaction, parse_ofx
from tests.ofx_files import (
    HEADER,
    HEADER_V2,
    make_ofx,
    make_statement,
    make_text,
    make_transaction,
)

NOT_OFX = "O arquivo não é um OFX no formato esperado."
CORRUPTED = "O arquivo OFX está incompleto ou corrompido."
NO_STATEMENT = "O arquivo não tem uma fatura de cartão de crédito."
INVALID_PERIOD = "O período da fatura está ausente ou é inválido."


def parse_one(**fields: str) -> RawTransaction:
    (transaction,) = parse_ofx(make_ofx(make_transaction(**fields))).transactions
    return transaction


def error_message(content: bytes) -> str:
    with pytest.raises(InvalidOfxError) as raised:
        parse_ofx(content)
    return str(raised.value)


def test_reads_a_file_with_the_peculiarities_of_the_real_one():
    content = make_ofx(
        make_transaction(
            "20261118000000[-3:BRT]", "-1234.56", "fit-1", "Açaí &amp; Pão do João"
        ),
        make_transaction(
            "20261118000000[-3:BRT]", "-0.07", "fit-1", "IOF de Açaí &amp; Pão do João"
        ),
        make_transaction(
            "20261201000000[-3:BRT]", "89.90", "fit-2", "Crédito fictício"
        ),
    )

    statement = parse_ofx(content)

    assert statement.period_start == date(2026, 11, 18)
    assert statement.period_end == date(2026, 12, 18)
    assert statement.transactions == (
        RawTransaction("fit-1", date(2026, 11, 18), "Açaí & Pão do João", 123456),
        RawTransaction("fit-1", date(2026, 11, 18), "IOF de Açaí & Pão do João", 7),
        RawTransaction("fit-2", date(2026, 12, 1), "Crédito fictício", -8990),
    )


def test_hash_covers_the_original_bytes():
    content = make_ofx()

    assert parse_ofx(content).file_hash == hashlib.sha256(content).hexdigest()
    assert len(parse_ofx(content).file_hash) == 64


def test_accepts_a_statement_without_transactions():
    assert parse_ofx(make_ofx()).transactions == ()


@pytest.mark.parametrize("line_ending", ["\n", "\r\n"])
@pytest.mark.parametrize("bom", [b"", b"\xef\xbb\xbf"])
def test_accepts_both_line_endings_and_a_bom(line_ending: str, bom: bytes):
    text = make_text(make_statement(make_transaction(memo="Pão")))
    content = bom + text.replace("\n", line_ending).encode()

    (transaction,) = parse_ofx(content).transactions

    assert transaction.description == "Pão"


def test_accepts_values_without_closing_tags():
    content = make_ofx(make_transaction(), make_transaction(fitid="fit-2"))
    for tag in (b"TRNTYPE", b"DTPOSTED", b"TRNAMT", b"FITID", b"MEMO", b"DTSTART"):
        content = content.replace(b"</" + tag + b">", b"")

    assert [t.fitid for t in parse_ofx(content).transactions] == ["fit-1", "fit-2"]


def test_header_correction_does_not_touch_the_body():
    memo = "ENCODING:USASCII CHARSET:1252"

    assert parse_one(memo=memo).description == memo


@pytest.mark.parametrize(
    "posted",
    [
        "20261125",
        "20261125000000[-3:BRT]",
        "20261125003000[-3:BRT]",
        "20261125223000[-3:BRT]",
        "20261125235959.999[-3:BRT]",
        "20261125003000[+9:JST]",
        "20261125235959[0:GMT]",
    ],
)
def test_keeps_the_day_written_in_the_file(posted: str):
    assert parse_one(posted=posted).posted_on == date(2026, 11, 25)


def test_period_keeps_the_days_written_in_the_file():
    statement = parse_ofx(
        make_ofx(start="20261118003000[+9:JST]", end="20261218235959[-3:BRT]")
    )

    assert statement.period_start == date(2026, 11, 18)
    assert statement.period_end == date(2026, 12, 18)


@pytest.mark.parametrize(
    ("amount", "cents"),
    [
        ("-10.10", 1010),
        ("-1.15", 115),
        ("-10,10", 1010),
        ("-10.5", 1050),
        ("-10", 1000),
        ("0.00", 0),
        ("-0.00", 0),
        ("10.10", -1010),
        ("+0.01", -1),
        ("-999999999999.99", 99999999999999),
    ],
)
def test_converts_amounts_to_exact_cents(amount: str, cents: int):
    assert parse_one(amount=amount).amount_cents == cents


@pytest.mark.parametrize("memo", ["", "<MEMO></MEMO>", "<MEMO>&nbsp;</MEMO>"])
def test_description_falls_back_to_name(memo: str):
    transaction = make_transaction().replace(
        "<MEMO>Loja Inventada</MEMO>", f"<NAME>Loja Reserva</NAME>{memo}"
    )

    (parsed,) = parse_ofx(make_ofx(transaction)).transactions

    assert parsed.description == "Loja Reserva"


def test_description_prefers_memo_over_name():
    transaction = make_transaction().replace("<MEMO>", "<NAME>Outra</NAME><MEMO>")

    (parsed,) = parse_ofx(make_ofx(transaction)).transactions

    assert parsed.description == "Loja Inventada"


def test_accepts_texts_at_the_length_limit():
    # The limit applies to the final text, not to its escaped form.
    parsed = parse_one(fitid="f" * 255, memo="&amp;" * 255)

    assert (parsed.fitid, parsed.description) == ("f" * 255, "&" * 255)


@pytest.mark.parametrize(
    ("content", "message"),
    [
        pytest.param(b"", "O arquivo está vazio.", id="empty"),
        pytest.param(b" \r\n\n", "O arquivo está vazio.", id="blank"),
        pytest.param(
            b" " * (5 * 1024 * 1024 + 1),
            "O arquivo passa do limite de 5 MB.",
            id="too-big",
        ),
        pytest.param(bytes(range(256)) * 20, NOT_OFX, id="binary"),
        pytest.param(b"data;valor\n2026-11-25;10", NOT_OFX, id="other-text"),
        pytest.param(HEADER.encode(), NOT_OFX, id="header-only"),
        pytest.param(b"<OFX></OFX>", NOT_OFX, id="no-header"),
        pytest.param(b"OFXHEADER:100\n<OFX></OFX>", NOT_OFX, id="bad-header"),
        pytest.param(
            make_text(make_statement(), header=HEADER_V2).encode(), NOT_OFX, id="v2"
        ),
        pytest.param(
            make_text(
                make_statement(make_transaction(memo="&x;")),
                header=HEADER_V2
                + '<!DOCTYPE OFX [<!ENTITY x SYSTEM "file:///etc/hosts">]>',
            ).encode(),
            NOT_OFX,
            id="v2-external-entity",
        ),
        pytest.param(
            make_text(make_statement(make_transaction(memo="Pão"))).encode("latin-1"),
            "O texto do arquivo não está em UTF-8.",
            id="latin-1",
        ),
    ],
)
def test_rejects_what_is_not_a_readable_ofx(content: bytes, message: str):
    assert error_message(content) == message


@pytest.mark.parametrize(
    ("old", "new"),
    [
        pytest.param("</STMTTRN>", "", id="missing-closing-tag"),
        pytest.param("</STMTTRN>", "</STMTTRN></STMTTRN>", id="extra-closing-tag"),
        pytest.param("</STMTTRN>", "</OUTRA>", id="wrong-closing-tag"),
        pytest.param("Loja", "Loja < 3", id="unescaped-less-than"),
        pytest.param("Loja Inventada</MEMO>", "", id="unclosed-empty-value"),
        pytest.param("Loja", "<![CDATA[Loja", id="unterminated-cdata"),
        pytest.param("</STMTTRN>", "</STMTTRN>solto", id="stray-text"),
        pytest.param("</OFX>", "</OFX><OFX></OFX>", id="two-roots"),
    ],
)
def test_rejects_a_damaged_structure(old: str, new: str):
    text = make_ofx(make_transaction(), make_transaction()).decode()

    assert error_message(text.replace(old, new, 1).encode()) == CORRUPTED


def test_rejects_a_transaction_with_unrecognized_tags():
    # On its own, ofxtools would skip the transaction silently.
    lowercase = make_transaction().replace("STMTTRN>", "stmttrn>")

    assert error_message(make_ofx(make_transaction(), lowercase)) == CORRUPTED


def test_rejects_a_transaction_inside_another():
    outer = make_transaction().replace(
        "</STMTTRN>", make_transaction(fitid="fit-2") + "</STMTTRN>"
    )

    assert error_message(make_ofx(outer)) == CORRUPTED


@pytest.mark.parametrize("tag", ["STMTTRX", "STMTTRNP", "BANKTRANLISTP"])
def test_rejects_an_unknown_tag_inside_the_list(tag: str):
    unknown = make_transaction().replace("STMTTRN>", f"{tag}>")

    assert error_message(make_ofx(make_transaction(), unknown)) == CORRUPTED


def test_rejects_a_transaction_outside_the_list():
    content = make_ofx(make_transaction())
    end = b"</BANKTRANLIST>"

    outside = content.replace(end, end + make_transaction(fitid="fit-2").encode())

    assert error_message(outside) == CORRUPTED


def test_rejects_unterminated_cdata_quickly():
    content = f"{HEADER}<OFX>{'<A><![CDATA[' * 8_000}".encode()

    started = process_time()
    message = error_message(content)

    assert message == CORRUPTED
    # Takes milliseconds; with quadratic time it would take over 3 s.
    assert process_time() - started < 1


def test_rejects_a_file_cut_at_any_point():
    content = make_ofx(make_transaction(memo="Pão"), make_transaction()).rstrip()

    for size in range(len(content)):
        with pytest.raises(InvalidOfxError):
            parse_ofx(content[:size])


def test_rejects_a_file_without_a_credit_card_statement():
    bank = (
        make_ofx(make_transaction())
        .replace(b"CREDITCARDMSGSRSV1", b"BANKMSGSRSV1")
        .replace(b"CCSTMT", b"STMT")
    )

    assert error_message(bank) == NO_STATEMENT
    assert error_message(make_text().encode()) == NO_STATEMENT


def test_rejects_a_statement_without_a_transaction_list():
    before, _, rest = make_ofx().partition(b"<BANKTRANLIST>")
    after = rest.partition(b"</BANKTRANLIST>")[2]

    assert error_message(before + after) == NO_STATEMENT


def test_rejects_more_than_one_statement():
    content = make_text(make_statement(), make_statement()).encode()

    assert error_message(content) == "O arquivo tem mais de uma fatura."


def test_rejects_another_currency_and_accepts_an_absent_one():
    content = make_ofx(make_transaction())
    currency = b"<CURDEF>BRL</CURDEF>"

    assert (
        error_message(content.replace(currency, b"<CURDEF>USD</CURDEF>"))
        == "A fatura não está em reais."
    )
    assert len(parse_ofx(content.replace(currency, b"")).transactions) == 1


@pytest.mark.parametrize("field", ["DTSTART", "DTEND"])
def test_rejects_a_missing_period(field: str):
    text = make_ofx().decode()
    lines = [line for line in text.splitlines() if not line.startswith(f"<{field}>")]

    assert error_message("\n".join(lines).encode()) == INVALID_PERIOD


@pytest.mark.parametrize(
    ("start", "end"),
    [("", "20261218"), ("20261118", "20261320"), ("20261221", "20261218")],
)
def test_rejects_an_invalid_period(start: str, end: str):
    assert error_message(make_ofx(start=start, end=end)) == INVALID_PERIOD


INVALID_FIELDS = [
    *[
        ("posted", "data", value)
        for value in (
            "",
            "20260230",
            "2026-11-25",
            "20261125T10",
            "hoje",
            "２０２６１１２５",
        )
    ],
    *[
        ("amount", "valor", value)
        for value in (
            "",
            "abc",
            "NaN",
            "Infinity",
            "1e3",
            "1_000",
            "-1.234,56",
            "-10.105",
            "-10.",
            "-.50",
            "-1000000000000.00",
            "１０",
        )
    ],
    *[("fitid", "identificador", value) for value in ("", "f" * 256)],
    *[("memo", "descrição", value) for value in ("", "m" * 256)],
]


@pytest.mark.parametrize(("argument", "label", "value"), INVALID_FIELDS)
def test_rejects_an_invalid_transaction_field(argument: str, label: str, value: str):
    content = make_ofx(make_transaction(), make_transaction(**{argument: value}))

    assert error_message(content) == (
        f"O lançamento 2 está com o campo {label} ausente ou inválido."
    )


@pytest.mark.parametrize(
    ("tag", "label"),
    [
        ("DTPOSTED", "data"),
        ("TRNAMT", "valor"),
        ("FITID", "identificador"),
        ("MEMO", "descrição"),
    ],
)
@pytest.mark.parametrize("copies", [0, 2])
def test_rejects_a_missing_or_repeated_transaction_field(
    tag: str, label: str, copies: int
):
    transaction = "".join(
        line * copies if line.startswith(f"<{tag}>") else line
        for line in make_transaction().splitlines(keepends=True)
    )

    assert error_message(make_ofx(transaction)) == (
        f"O lançamento 1 está com o campo {label} ausente ou inválido."
    )
