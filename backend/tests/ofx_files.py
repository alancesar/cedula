"""Builds invented OFX files with the peculiarities of the real one."""

# As in the real file, the header lies: the content is UTF-8.
HEADER = """\
OFXHEADER:100
DATA:OFXSGML
VERSION:102
SECURITY:NONE
ENCODING:USASCII
CHARSET:1252
COMPRESSION:NONE
OLDFILEUID:NONE
NEWFILEUID:NONE

"""
HEADER_V2 = """\
<?xml version="1.0" encoding="UTF-8"?>
<?OFX OFXHEADER="200" VERSION="211" SECURITY="NONE"
  OLDFILEUID="NONE" NEWFILEUID="NONE"?>
"""
# Over the OFX specification's 22-character limit.
LONG_ACCOUNT_ID = "00000000-1111-2222-3333-444444444444"


def make_transaction(
    posted: str = "20261125000000[-3:BRT]",
    amount: str = "-10.00",
    fitid: str = "fit-1",
    memo: str = "Loja Inventada",
) -> str:
    return f"""\
<STMTTRN>
<TRNTYPE>DEBIT</TRNTYPE>
<DTPOSTED>{posted}</DTPOSTED>
<TRNAMT>{amount}</TRNAMT>
<FITID>{fitid}</FITID>
<MEMO>{memo}</MEMO>
</STMTTRN>
"""


def make_statement(
    *transactions: str,
    start: str = "20261118000000[-3:BRT]",
    end: str = "20261218000000[-3:BRT]",
) -> str:
    return f"""\
<CCSTMTTRNRS>
<TRNUID>1</TRNUID>
<STATUS><CODE>0</CODE><SEVERITY>INFO</SEVERITY></STATUS>
<CCSTMTRS>
<CURDEF>BRL</CURDEF>
<CCACCTFROM><ACCTID>{LONG_ACCOUNT_ID}</ACCTID></CCACCTFROM>
<BANKTRANLIST>
<DTSTART>{start}</DTSTART>
<DTEND>{end}</DTEND>
{"".join(transactions)}</BANKTRANLIST>
<LEDGERBAL><BALAMT>0.00</BALAMT><DTASOF>20261218</DTASOF></LEDGERBAL>
</CCSTMTRS>
</CCSTMTTRNRS>
"""


def make_text(*statements: str, header: str = HEADER) -> str:
    return f"""\
{header}<OFX>
<SIGNONMSGSRSV1><SONRS>
<STATUS><CODE>0</CODE><SEVERITY>INFO</SEVERITY></STATUS>
<DTSERVER>20261221000000[-3:BRT]</DTSERVER>
<LANGUAGE>POR</LANGUAGE>
</SONRS></SIGNONMSGSRSV1>
<CREDITCARDMSGSRSV1>
{"".join(statements)}</CREDITCARDMSGSRSV1>
</OFX>
"""


def make_ofx(*transactions: str, **period: str) -> bytes:
    return make_text(make_statement(*transactions, **period)).encode()
