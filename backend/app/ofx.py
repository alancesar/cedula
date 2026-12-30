import logging
import re
from dataclasses import dataclass
from datetime import date
from hashlib import sha256
from io import BytesIO
from xml.etree import ElementTree
from xml.sax.saxutils import unescape

from ofxtools.header import OFXHeaderError
from ofxtools.Parser import OFXTree, ParseError, TreeBuilder

# At lower levels, ofxtools logs every field of the file.
logging.getLogger("ofxtools").setLevel(logging.WARNING)

MAX_FILE_BYTES = 5 * 1024 * 1024
# Same limit as the database text columns.
MAX_TEXT_LENGTH = 255

NOT_OFX = "O arquivo não é um OFX no formato esperado."
CORRUPTED = "O arquivo OFX está incompleto ou corrompido."
FILE_TOO_LARGE = "O arquivo passa do limite de 5 MB."
NO_STATEMENT = "O arquivo não tem uma fatura de cartão de crédito."

# A transaction under any other name would vanish without warning.
TRANSACTION_LIST_TAGS = {"DTSTART", "DTEND", "STMTTRN"}

ENTITIES = {"&nbsp;": " ", "&apos;": "'", "&quot;": '"'}

# YYYYMMDD, with optional time and time zone.
DATE = re.compile(r"([0-9]{8})(?:[0-9]{4}(?:[0-9]{2}(?:\.[0-9]{3})?)?)?(?:\[[^\]]*\])?")
AMOUNT = re.compile(r"([+-]?)([0-9]{1,12})(?:[.,]([0-9]{1,2}))?")


class InvalidOfxError(Exception):
    """The file is not usable; the message can be shown to the user."""


@dataclass(frozen=True, slots=True)
class RawTransaction:
    # Not unique: the IOF repeats the purchase's.
    fitid: str
    posted_on: date
    description: str
    # Spending is positive, credits are negative.
    amount_cents: int


@dataclass(frozen=True, slots=True)
class ParsedStatement:
    period_start: date
    period_end: date
    # SHA-256 of the original bytes, before the header is fixed.
    file_hash: str
    transactions: tuple[RawTransaction, ...]


class _StrictTreeBuilder(TreeBuilder):
    """Rejects what ofxtools silently ignores.

    It does not check which tag is being closed, accepts truncated files and skips
    text it does not recognize. In any of these cases, transactions would vanish.
    """

    def __init__(self) -> None:
        super().__init__()
        self._open_tags: list[str] = []

    def feed(self, data: str) -> None:
        # ofxtools goes first because it rejects unterminated CDATA, on which
        # the regex would take quadratic time.
        super().feed(data)
        if self.regex.sub("", data).strip():
            raise ParseError("unrecognized text")

    def start(self, tag: str, attrs: dict[str, str]) -> ElementTree.Element:
        self._open_tags.append(tag)
        return super().start(tag, attrs)

    def end(self, tag: str) -> ElementTree.Element:
        if not self._open_tags or self._open_tags.pop() != tag:
            raise ParseError("mismatched closing tag")
        return super().end(tag)

    def close(self) -> ElementTree.Element:
        if self._open_tags:
            raise ParseError("unclosed tag")
        return super().close()


def parse_ofx(content: bytes) -> ParsedStatement:
    """Reads the card statement in an OFX 1.x file, or raises InvalidOfxError."""
    root = _parse_tree(content)
    statement = _find_statement(root)
    transaction_lists = statement.findall("BANKTRANLIST")
    if len(transaction_lists) != 1:
        raise InvalidOfxError(NO_STATEMENT)
    (transaction_list,) = transaction_lists
    if any(element.tag not in TRANSACTION_LIST_TAGS for element in transaction_list):
        raise InvalidOfxError(CORRUPTED)

    # A misplaced transaction would vanish without warning.
    elements = transaction_list.findall("STMTTRN")
    if len(elements) != sum(1 for _ in root.iter("STMTTRN")):
        raise InvalidOfxError(CORRUPTED)

    period_start = _to_date(_text(transaction_list, "DTSTART"))
    period_end = _to_date(_text(transaction_list, "DTEND"))
    if period_start is None or period_end is None or period_start > period_end:
        raise InvalidOfxError("O período da fatura está ausente ou é inválido.")

    return ParsedStatement(
        period_start=period_start,
        period_end=period_end,
        file_hash=sha256(content).hexdigest(),
        transactions=tuple(
            _to_transaction(element, position)
            for position, element in enumerate(elements, 1)
        ),
    )


def _parse_tree(content: bytes) -> ElementTree.Element:
    if len(content) > MAX_FILE_BYTES:
        raise InvalidOfxError(FILE_TOO_LARGE)
    if not content.strip():
        raise InvalidOfxError("O arquivo está vazio.")

    header, root_tag, body = content.partition(b"<OFX>")
    is_v1 = header.removeprefix(b"\xef\xbb\xbf").lstrip().startswith(b"OFXHEADER:")
    if not is_v1 or not root_tag:
        raise InvalidOfxError(NOT_OFX)

    # Nubank declares USASCII and 1252 but writes UTF-8.
    header = re.sub(rb"ENCODING:\s*[\w-]+", b"ENCODING:UTF-8", header)
    header = re.sub(rb"CHARSET:\s*[\w-]+", b"CHARSET:NONE", header)

    # No convert(): it turns dates into UTC, which can change the day.
    # No exception chaining: ofxtools messages can contain the whole file.
    try:
        return OFXTree().parse(BytesIO(header + root_tag + body), _StrictTreeBuilder())
    except OFXHeaderError:
        raise InvalidOfxError(NOT_OFX) from None
    except UnicodeDecodeError:
        raise InvalidOfxError("O texto do arquivo não está em UTF-8.") from None
    except ParseError, ElementTree.ParseError:
        raise InvalidOfxError(CORRUPTED) from None


def _find_statement(root: ElementTree.Element) -> ElementTree.Element:
    statements = root.findall("CREDITCARDMSGSRSV1/CCSTMTTRNRS/CCSTMTRS")
    if not statements:
        raise InvalidOfxError(NO_STATEMENT)
    if len(statements) > 1:
        raise InvalidOfxError("O arquivo tem mais de uma fatura.")
    (statement,) = statements
    if statement.find("CURDEF") is not None and _text(statement, "CURDEF") != "BRL":
        raise InvalidOfxError("A fatura não está em reais.")
    return statement


def _to_transaction(element: ElementTree.Element, position: int) -> RawTransaction:
    def required[T](value: T | None, label: str) -> T:
        if value is None:
            raise InvalidOfxError(
                f"O lançamento {position} está com o campo {label} ausente ou inválido."
            )
        return value

    # NAME only replaces a missing or empty MEMO, not an invalid one.
    has_memo = any(_clean(memo) for memo in element.findall("MEMO"))
    description = _text(element, "MEMO" if has_memo else "NAME")

    return RawTransaction(
        fitid=required(_limited(_text(element, "FITID")), "identificador"),
        posted_on=required(_to_date(_text(element, "DTPOSTED")), "data"),
        description=required(_limited(description), "descrição"),
        amount_cents=required(_to_cents(_text(element, "TRNAMT")), "valor"),
    )


def _clean(element: ElementTree.Element) -> str:
    return unescape(element.text or "", ENTITIES).strip()


def _text(parent: ElementTree.Element, tag: str) -> str | None:
    """The tag's text, or None if it is missing, empty or repeated."""
    elements = parent.findall(tag)
    return (_clean(elements[0]) or None) if len(elements) == 1 else None


def _limited(text: str | None) -> str | None:
    return text if text is not None and len(text) <= MAX_TEXT_LENGTH else None


def _to_date(text: str | None) -> date | None:
    """The day as written in the file, with no time zone conversion."""
    match = DATE.fullmatch(text or "")
    if match is None:
        return None
    try:
        return date.fromisoformat(match[1])
    except ValueError:
        return None


def _to_cents(text: str | None) -> int | None:
    """Exact cents with the sign flipped. More than two decimals is invalid."""
    match = AMOUNT.fullmatch(text or "")
    if match is None:
        return None
    sign, units, fraction = match.groups(default="")
    cents = int(units) * 100 + int(fraction.ljust(2, "0"))
    return cents if sign == "-" else -cents
