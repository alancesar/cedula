import asyncio
import logging
import os
import re
from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from mcp import Client, MCPError
from sqlalchemy import Engine, event

from app import serve
from app.main import app
from app.mcp_server import build_mcp_server
from app.ofx import MAX_FILE_BYTES
from tests.analysis_check import ANALYSIS, check_analysis
from tests.ofx_files import make_ofx
from tests.test_transactions import (
    ADJUSTMENT,
    CLOUD,
    DECEMBER,
    IOF,
    JANUARY,
    LOCAL,
    PAYMENT,
    buy,
    categories,
    dump,
    import_file,
    january,
    listing,
    refs,
    remembered,
    run,
    set_category,
    set_tags,
    tags,
)

READERS = {
    "list_statements",
    "list_names",
    "list_transactions",
    "analyze_month",
    "summarize_spending",
    "preview_statement",
}
# They add something new, and change nothing that exists.
ADDERS = {"import_statement", "create_category"}
CHANGERS = {"set_categories", "edit_tags", "rename_category"}
MISSING_REF = f"2026-12.{'0' * 12}.0"


@pytest.fixture
def client(engine: Engine) -> Iterator[TestClient]:
    with TestClient(app, LOCAL, raise_server_exceptions=False) as client:
        yield client


@pytest.fixture
def agent(engine: Engine) -> Agent:
    return Agent(engine)


class Agent:
    """Calls the tools through the protocol, in memory."""

    def __init__(self, engine: Engine) -> None:
        self.engine = engine

    def tools(self) -> dict:
        async def ask():
            async with Client(build_mcp_server(self.engine)) as client:
                return (await client.list_tools()).tools

        return {tool.name: tool for tool in asyncio.run(ask())}

    def result(self, tool: str, arguments: dict):
        async def ask():
            async with Client(build_mcp_server(self.engine)) as client:
                return await client.call_tool(tool, arguments)

        return asyncio.run(ask())

    def __call__(self, tool: str, **arguments) -> dict:
        result = self.result(tool, arguments)
        assert not result.is_error, result.content
        return result.structured_content

    def refused(self, tool: str, **arguments) -> str:
        result = self.result(tool, arguments)
        assert result.is_error, result.structured_content
        [content] = result.content
        return content.text


def short(ref: str) -> str:
    month, file_hash, position = ref.split(".")
    return f"{month}.{file_hash[:12]}.{position}"


def short_refs(client, *descriptions: str, **params) -> list[str]:
    return [short(ref) for ref in refs(client, *descriptions, **params)]


# The tools


def test_no_tool_replaces_a_statement_or_removes_a_category(agent):
    tools = agent.tools()

    assert tools.keys() == READERS | ADDERS | CHANGERS
    assert "replace" not in tools["import_statement"].input_schema["properties"]


def test_each_tool_says_whether_it_changes_what_exists(agent):
    for name, tool in agent.tools().items():
        assert tool.annotations.read_only_hint is (name in READERS), name
        assert tool.annotations.destructive_hint is (name in CHANGERS), name
        assert tool.annotations.open_world_hint is False, name
        assert tool.description, name


def test_no_tool_shows_a_database_id(agent):
    for name, tool in agent.tools().items():
        assert '"id"' not in str(tool.output_schema).replace("'", '"'), name


def test_a_wrong_argument_is_refused_instead_of_ignored(agent, client, engine):
    """Without its filter, a total would be of everything."""
    import_file(client, make_ofx(CLOUD))
    [cloud] = short_refs(client, "Cloud")
    before = dump(engine)

    for tool, arguments, wrong in (
        ("summarize_spending", {"group_by": "month", "month": JANUARY}, "month"),
        ("list_transactions", {"from_month": JANUARY}, "from_month"),
        ("edit_tags", {"refs": [cloud], "add": ["a"], "removed": ["b"]}, "removed"),
    ):
        assert f"invalid_arguments: {wrong}." in agent.refused(tool, **arguments)

    assert dump(engine) == before
    for name, tool in agent.tools().items():
        assert tool.input_schema["additionalProperties"] is False, name


def test_there_is_no_stream_to_keep_open(engine):
    """It would delay the end of `make run`."""

    async def listen():
        async with Client(build_mcp_server(engine)) as client:
            with pytest.raises(MCPError, match="Method not found"):
                async with asyncio.timeout(5):
                    async with client.listen(tools_list_changed=True):
                        pass

    asyncio.run(listen())


# Reading


@pytest.fixture
def two_months(client) -> TestClient:
    import_file(
        client,
        make_ofx(CLOUD, IOF, buy("Loja", "-50.00", "l"), ADJUSTMENT, PAYMENT),
    )
    import_file(client, january(buy("Loja", "-1.00", "j")), JANUARY)
    set_category(client, refs(client, "Cloud"), "Educação")
    set_tags(client, refs(client, "Cloud"), ["viagem"])
    return client


def test_statements_are_the_same_as_the_pages(agent, two_months):
    assert agent("list_statements")["statements"] == (
        two_months.get("/api/statements").json()
    )


def test_names_are_the_ones_that_the_filters_accept(agent, two_months):
    names = agent("list_names")

    assert names["merchants"] == ["Cloud", "Loja"]
    assert names["tags"] == ["viagem"]
    assert names["categories"] == [
        each["name"] for each in two_months.get("/api/categories").json()
    ]


@pytest.mark.parametrize(
    "filters",
    [
        {},
        {"month": DECEMBER},
        {"search": "loja"},
        {"merchant": "Cloud"},
        {"category": "Educação"},
        {"tag": "viagem"},
        {"month": DECEMBER, "uncategorized": True},
        {"search": "nada parecido"},
    ],
)
def test_transactions_are_the_same_as_the_pages(agent, two_months, filters):
    expected = listing(two_months, **filters)
    for group in expected["transactions"]:
        for line in (group, *group["iofs"]):
            line["ref"] = short(line["ref"])

    result = agent("list_transactions", **filters)

    assert result.pop("remaining_count") == 0
    assert result == expected


def test_a_page_says_how_much_is_missing(agent, two_months):
    everything = agent("list_transactions")

    first = agent("list_transactions", limit=2)
    second = agent("list_transactions", limit=2, offset=2)
    beyond = agent("list_transactions", offset=50)

    assert first["transactions"] == everything["transactions"][:2]
    assert second["transactions"] == everything["transactions"][2:4]
    assert [each["remaining_count"] for each in (first, second, beyond)] == [3, 1, 0]
    for page in (first, second, beyond):
        # Always of everything that matches, not of the page.
        assert page["total_cents"] == everything["total_cents"]
        assert page["matched_count"] == everything["matched_count"]


@pytest.mark.parametrize("page", [{"limit": 0}, {"limit": 501}, {"offset": -1}])
def test_an_impossible_page_is_refused(agent, page):
    assert next(iter(page)) in agent.refused("list_transactions", **page)


@pytest.mark.parametrize("filters", [{}, {"month": DECEMBER}, {"merchant": "Loja"}])
def test_the_analysis_is_the_same_as_the_pages(agent, two_months, filters):
    result = agent("analyze_month", **filters)

    check_analysis(result)
    assert result == two_months.get(ANALYSIS, params=filters).json()


@pytest.mark.parametrize("tool", ["list_transactions", "analyze_month"])
def test_a_refusal_carries_the_code_and_the_message(agent, two_months, tool):
    message = agent.refused(tool, month="2020-01")

    assert "unknown_statement: Não há fatura importada neste mês." in message


def test_a_database_that_was_not_migrated_is_explained(agent, engine):
    run(engine, "ALTER TABLE statements RENAME TO old_statements")

    assert "database_not_ready" in agent.refused("list_statements")


# Importing


@pytest.fixture
def folder(tmp_path: Path) -> Path:
    folder = tmp_path / "anexos do e-mail"
    folder.mkdir()
    return folder


def save(folder: Path, content: bytes, name: str = "fatura.ofx") -> str:
    path = folder / name
    path.write_bytes(content)
    return str(path)


def test_previews_and_imports_a_file(agent, client, folder, engine):
    path = save(folder, make_ofx(CLOUD, IOF, PAYMENT))
    before = dump(engine)

    preview = agent("preview_statement", path=path)

    assert dump(engine) == before
    assert re.fullmatch("[0-9a-f]{12}", preview["file_hash"])
    assert preview["situation"] == "new"
    assert preview["month"] == preview["suggested_month"] == DECEMBER
    assert (preview["total_cents"], preview["transaction_count"]) == (2035, 3)
    assert preview["current_statement"] is None

    imported = agent(
        "import_statement", path=path, month=DECEMBER, file_hash=preview["file_hash"]
    )

    assert imported["month"] == DECEMBER
    assert imported["total_cents"] == listing(client)["total_cents"] == 2035


def test_the_extension_can_be_in_capitals(agent, folder):
    path = save(folder, make_ofx(CLOUD), "FATURA.OFX")

    assert agent("preview_statement", path=path)["situation"] == "new"


def test_a_file_that_changed_since_the_preview_is_refused(agent, folder, engine):
    path = save(folder, make_ofx(CLOUD))
    file_hash = agent("preview_statement", path=path)["file_hash"]
    save(folder, make_ofx(CLOUD, IOF))
    before = dump(engine)

    message = agent.refused(
        "import_statement", path=path, month=DECEMBER, file_hash=file_hash
    )

    assert "file_changed" in message
    assert dump(engine) == before


def test_a_repeated_file_and_an_imported_month_are_refused(
    agent, client, folder, engine
):
    import_file(client, make_ofx(CLOUD))
    before = dump(engine)
    for content, situation in (
        (make_ofx(CLOUD), "repeated_file"),
        (make_ofx(CLOUD, IOF), "month_imported"),
    ):
        path = save(folder, content)

        preview = agent("preview_statement", path=path)
        message = agent.refused(
            "import_statement",
            path=path,
            month=DECEMBER,
            file_hash=preview["file_hash"],
        )

        assert preview["situation"] == situation
        assert preview["current_statement"]["month"] == DECEMBER
        assert "id" not in preview["current_statement"]
        assert situation in message
    assert "página Enviar fatura" in message
    assert dump(engine) == before


def unusable_paths(folder: Path) -> dict[str, str]:
    (folder / "pasta.ofx").mkdir()
    os.mkfifo(folder / "fila.ofx")
    content = make_ofx(CLOUD)
    return {
        "relative": os.path.relpath(save(folder, content)),
        "missing": str(folder / "outra.ofx"),
        "folder": str(folder / "pasta.ofx"),
        "pipe": str(folder / "fila.ofx"),
        "extension": save(folder, content, "fatura.txt"),
        "null": f"{folder}/a\0.ofx",
        "too large": save(folder, b" " * (MAX_FILE_BYTES + 1), "grande.ofx"),
        "not ofx": save(folder, b"Segredo Inventado", "nota.ofx"),
    }


@pytest.mark.parametrize(
    ("case", "code"),
    [
        ("relative", "invalid_path"),
        ("missing", "file_not_found"),
        ("folder", "file_not_found"),
        ("pipe", "file_not_found"),
        ("extension", "invalid_path"),
        ("null", "file_not_found"),
        ("too large", "file_too_large"),
        ("not ofx", "invalid_file"),
    ],
)
def test_a_file_that_cannot_be_used_is_refused(agent, folder, engine, case, code):
    path = unusable_paths(folder)[case]
    before = dump(engine)

    for message in (
        agent.refused("preview_statement", path=path),
        agent.refused("import_statement", path=path, month=DECEMBER, file_hash="0"),
    ):
        assert code in message
        assert "Segredo" not in message
    assert dump(engine) == before


@pytest.mark.skipif(os.geteuid() == 0, reason="root reads everything")
def test_a_file_without_permission_is_refused(agent, folder):
    path = save(folder, make_ofx(CLOUD))
    os.chmod(path, 0)

    assert "file_not_readable" in agent.refused("preview_statement", path=path)


# Editing


def test_sets_several_categories_at_once(agent, client, engine):
    import_file(client, make_ofx(CLOUD, IOF, buy("Loja", "-50.00", "l")))
    cloud, shop = short_refs(client, "Cloud", "Loja")

    result = agent(
        "set_categories",
        changes=[
            {"refs": [cloud], "category": "Educação"},
            {"refs": [shop], "category": "Vestuário"},
        ],
    )

    assert result == {"changed_counts": [2, 1], "older": []}
    assert set(categories(client).values()) == {"Educação", "Vestuário"}
    assert remembered(engine) == {"Cloud": "Educação", "Loja": "Vestuário"}


def test_removes_a_category(agent, client):
    import_file(client, make_ofx(CLOUD))
    set_category(client, refs(client, "Cloud"), "Educação")

    agent(
        "set_categories",
        changes=[{"refs": short_refs(client, "Cloud"), "category": None}],
    )

    assert categories(client) == {"Cloud": None}


def test_forgetting_the_category_does_not_remove_it(agent, client):
    import_file(client, make_ofx(CLOUD))
    set_category(client, refs(client, "Cloud"), "Educação")

    agent.refused("set_categories", changes=[{"refs": short_refs(client, "Cloud")}])

    assert categories(client) == {"Cloud": "Educação"}


def test_one_bad_change_undoes_them_all(agent, client, engine):
    import_file(client, make_ofx(CLOUD, buy("Loja", "-50.00", "l"), PAYMENT))
    cloud, shop, payment = short_refs(client, "Cloud", "Loja", "Pagamento recebido")
    before = dump(engine)
    good = {"refs": [cloud], "category": "Educação"}

    for bad, code in (
        ({"refs": [shop], "category": "Não existe"}, "unknown_category"),
        ({"refs": [payment], "category": "Outros"}, "payment_not_editable"),
        ({"refs": [MISSING_REF], "category": "Outros"}, "stale_transactions"),
        ({"refs": [shop, cloud], "category": "Outros"}, "repeated_ref"),
    ):
        assert code in agent.refused("set_categories", changes=[good, bad])
        assert dump(engine) == before


def test_other_transactions_are_listed_and_left_as_they_were(agent, client):
    """The user decides about them (T39)."""
    import_file(
        client,
        make_ofx(*(buy("Loja", f"-{n}.00", str(n)) for n in (1, 2, 3))),
    )
    first, second, third = [
        short(each["ref"]) for each in listing(client)["transactions"]
    ]

    result = agent(
        "set_categories",
        changes=[
            {"refs": [first], "category": "Outros"},
            {"refs": [second], "category": "Presentes"},
        ],
    )

    # What this same request changes is not a question to the user, and the category
    # is the one that the next imports will get.
    assert result["older"] == [
        {
            "merchant": "Loja",
            "category": "Presentes",
            "uncategorized": [third],
            "other_category": [],
        }
    ]
    assert [each["category"] for each in listing(client)["transactions"]] == [
        "Outros",
        "Presentes",
        None,
    ]


@pytest.mark.parametrize("refund_first", [True, False])
@pytest.mark.parametrize("chosen", ["Outros", None])
def test_a_refund_in_the_request_gets_what_was_asked(
    agent, client, refund_first, chosen
):
    """Otherwise it would follow its purchase, in one order and not in the other."""
    import_file(
        client,
        make_ofx(buy("Loja", "-50.00", "l"), buy("Estorno Loja", "50.00", "l")),
    )
    purchase, refund = short_refs(client, "Loja", "Estorno Loja")
    agent(
        "set_categories", changes=[{"refs": [purchase, refund], "category": "Outros"}]
    )
    changes = [
        {"refs": [refund], "category": chosen},
        {"refs": [purchase], "category": "Presentes"},
    ]

    agent("set_categories", changes=changes if refund_first else changes[::-1])

    assert categories(client) == {"Loja": "Presentes", "Estorno Loja": chosen}


def test_a_refund_that_followed_is_not_a_question(agent, client):
    """Its merchant is in the request too, but this same request changed it."""
    import_file(
        client,
        make_ofx(
            buy("Loja", "-50.00", "l"),
            buy("Loja", "50.00", "l"),
            buy("Loja", "-3.00", "other"),
        ),
    )
    lines = {
        each["amount_cents"]: each["ref"] for each in listing(client)["transactions"]
    }

    result = agent(
        "set_categories",
        changes=[
            {"refs": [short(lines[5000])], "category": "Presentes"},
            {"refs": [short(lines[300])], "category": "Outros"},
        ],
    )

    assert result == {"changed_counts": [2, 1], "older": []}


def test_edits_take_the_lock_before_reading(agent, client, engine):
    import_file(client, make_ofx(CLOUD))
    [cloud] = short_refs(client, "Cloud")
    statements: list[str] = []

    @event.listens_for(engine, "before_cursor_execute")
    def note(_connection, _cursor, statement, *_rest):
        statements.append(statement)

    for tool, arguments in (
        ("set_categories", {"changes": [{"refs": [cloud], "category": "Outros"}]}),
        ("edit_tags", {"refs": [cloud], "add": ["a"]}),
    ):
        statements.clear()
        agent(tool, **arguments)
        assert statements[0].startswith("UPDATE cards")


def test_adds_and_removes_tags(agent, client):
    import_file(client, make_ofx(CLOUD, buy("Loja", "-50.00", "l")))
    set_tags(client, refs(client, "Cloud"), ["velha"])
    chosen = short_refs(client, "Cloud", "Loja")

    result = agent("edit_tags", refs=chosen, add=["viagem"], remove=["velha"])

    assert result == {"changed_count": 2}
    assert tags(client) == {"Cloud": ["viagem"], "Loja": ["viagem"]}


def test_refuses_tag_edits_that_make_no_sense(agent, client, engine):
    import_file(client, make_ofx(CLOUD))
    [cloud] = short_refs(client, "Cloud")
    before = dump(engine)

    assert "invalid_request" in agent.refused("edit_tags", refs=[cloud])
    assert "repeated_ref" in agent.refused("edit_tags", refs=[cloud] * 2, add=["a"])
    assert "stale_transactions" in agent.refused(
        "edit_tags", refs=[MISSING_REF], add=["a"]
    )
    assert dump(engine) == before


def test_the_refs_of_a_replaced_statement_are_refused(agent, client):
    import_file(client, make_ofx(CLOUD))
    old = short_refs(client, "Cloud")
    import_file(client, make_ofx(CLOUD, IOF), replace=True)

    beyond = short_refs(client, "Cloud")[0].rsplit(".", 1)[0] + ".999"
    for refused in (old, [beyond]):
        message = agent.refused("edit_tags", refs=refused, add=["a"])

        assert "stale_transactions" in message
        # There is no page to reload.
        assert "list_transactions" in message


def test_creates_and_renames_categories(agent, client):
    assert agent("create_category", name=" Casa  nova ") == {"name": "Casa nova"}
    assert agent("rename_category", name="Casa nova", new_name="Reforma") == {
        "name": "Reforma"
    }

    names = [each["name"] for each in client.get("/api/categories").json()]
    assert "Reforma" in names and "Casa nova" not in names
    assert "category_exists" in agent.refused("create_category", name="reforma")


# Privacy


def test_nothing_from_a_statement_reaches_the_logs(
    agent, client, folder, engine, caplog
):
    """At the level that `make run` shows."""
    caplog.set_level(logging.WARNING)
    path = save(folder, make_ofx(buy("Loja Secreta")))
    agent("preview_statement", path=path)
    import_file(client, make_ofx(buy("Loja Secreta")))
    agent("list_transactions", search="Loja Secreta")
    agent.refused("list_transactions", merchant="Loja Secreta 2")
    agent.refused("list_transactions", merchant=["Loja Secreta"])
    run(engine, "ALTER TABLE merchants RENAME COLUMN name TO label")
    agent.refused("list_transactions", merchant="Loja Secreta")

    assert "Secreta" not in caplog.text


def test_an_unexpected_failure_tells_the_agent_nothing(
    agent, client, monkeypatch, caplog
):
    def fail(*_args):
        raise RuntimeError("detalhe interno")

    monkeypatch.setattr("app.mcp_server.category_names", fail)

    assert agent.refused("list_names") == "Error executing tool list_names"
    assert "detalhe interno" in caplog.text


def test_the_server_leaves_the_logging_as_it_was(engine):
    root = logging.getLogger()
    before = (root.level, list(root.handlers))

    build_mcp_server(engine)

    assert (root.level, list(root.handlers)) == before


# HTTP

HEADERS = {"Accept": "application/json, text/event-stream"}
LIST_STATEMENTS = {
    "jsonrpc": "2.0",
    "id": 1,
    "method": "tools/call",
    "params": {"name": "list_statements", "arguments": {}},
}


@pytest.fixture(params=["development", "served"])
def http(request, engine: Engine, tmp_path: Path) -> Iterator[TestClient]:
    served = app
    if request.param == "served":
        (tmp_path / "dist").mkdir()
        (tmp_path / "dist" / "index.html").write_text("a página")
        served = serve.create_served_app(tmp_path / "dist")
    with TestClient(served, LOCAL, headers=HEADERS) as client:
        yield client


def test_answers_on_the_same_address_as_the_page(http):
    response = http.post("/mcp", json=LIST_STATEMENTS)

    assert response.status_code == 200, response.text
    assert response.headers["content-type"] == "application/json"
    # The page's rule is not for it.
    assert response.headers.get("cache-control") != "no-cache"
    assert response.json()["result"]["structuredContent"] == {"statements": []}


def test_starts_again_after_it_ended(engine):
    for _ in range(2):
        with TestClient(app, LOCAL, headers=HEADERS) as client:
            assert client.post("/mcp", json=LIST_STATEMENTS).status_code == 200


@pytest.mark.parametrize(
    "origin",
    ["https://example.com", "http://127.0.0.1:8000", "http://localhost", "null"],
)
def test_no_website_can_use_it(http, origin):
    """Not even this one: the page uses the API."""
    response = http.post("/mcp", json=LIST_STATEMENTS, headers={"Origin": origin})

    assert response.status_code == 403


def test_refuses_what_a_browser_sends_without_asking(http):
    for content_type in ("text/plain", "application/x-www-form-urlencoded"):
        response = http.post(
            "/mcp",
            content=b"{}",
            headers={"Content-Type": content_type},
        )
        assert response.status_code == 400

    asked = http.options(
        "/mcp",
        headers={
            "Origin": "https://example.com",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type",
        },
    )
    assert asked.status_code >= 400
    assert "access-control-allow-origin" not in asked.headers


def test_other_hosts_are_refused(http):
    response = http.post("/mcp", json=LIST_STATEMENTS, headers={"Host": "example.com"})

    assert response.status_code == 400


def test_configured_hosts_work_on_mcp_too(engine, monkeypatch: pytest.MonkeyPatch):
    from app.main import create_app

    monkeypatch.setenv("CEDULA_ALLOWED_HOSTS", "cedula.example.com")
    with TestClient(create_app(), LOCAL, headers=HEADERS) as client:
        for host in ("cedula.example.com", "cedula.example.com:443", "127.0.0.1:8000"):
            response = client.post("/mcp", json=LIST_STATEMENTS, headers={"Host": host})
            assert response.status_code == 200, host

        assert (
            client.post(
                "/mcp", json=LIST_STATEMENTS, headers={"Host": "other.example.com"}
            ).status_code
            == 400
        )
        assert (
            client.post(
                "/mcp",
                json=LIST_STATEMENTS,
                headers={
                    "Host": "cedula.example.com",
                    "Origin": "https://cedula.example.com",
                },
            ).status_code
            == 403
        )


def test_opening_it_in_a_browser_does_not_show_the_page(http):
    browser = {"Accept": "text/html,*/*;q=0.8"}

    for path, status in (("/mcp", 405), ("/mcp/nada", 404)):
        response = http.get(path, headers=browser)
        assert response.status_code == status
        assert "a página" not in response.text
        assert "cache-control" not in response.headers
