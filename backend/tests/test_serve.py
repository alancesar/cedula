import json
import os
import signal
import socket
import subprocess
import sys
import threading
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import unquote

import pytest
from fastapi.testclient import TestClient

from app import serve
from app.main import app as development_app
from tests.fake_oidc import PUBLIC_URL

BACKEND = Path(__file__).resolve().parents[1]
# What a browser sends when the user opens an address or reloads it.
BROWSER = {"Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"}
PAGE = "<!doctype html><title>Página inventada</title>"
SECRET = "fora da página"
METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]


@pytest.fixture
def build(tmp_path: Path) -> Path:
    build = tmp_path / "página pronta" / "dist"
    (build / "assets").mkdir(parents=True)
    (build / "index.html").write_text(PAGE, encoding="utf-8")
    (build / "favicon.svg").write_text("<svg/>")
    (build / "assets" / "index-a1b2c3d4.js").write_text("export {}")
    (build.parent / "secret.txt").write_text(SECRET, encoding="utf-8")
    (build / "link.txt").symlink_to(build.parent / "secret.txt")
    return build


@pytest.fixture
def client(build: Path) -> TestClient:
    return TestClient(
        serve.create_served_app(build), "http://127.0.0.1:8000", headers=BROWSER
    )


# Addresses


@pytest.mark.parametrize(
    "path",
    [
        "/",
        "/extrato",
        "/extrato?mes=2026-12&categoria=Casa",
        "/categorias",
        "/enviar-fatura",
        "/nao-existe",
        "/nao/existe/",
        "/apis",
    ],
)
def test_page_addresses_return_the_page(client: TestClient, path: str):
    response = client.get(path)

    assert response.status_code == 200
    assert response.text == PAGE


@pytest.mark.parametrize("method", METHODS)
@pytest.mark.parametrize("path", ["/api", "/api/", "/api/nada", "//api/nada"])
def test_unknown_api_addresses_are_never_the_page(
    client: TestClient, method: str, path: str
):
    response = client.request(method, f"http://127.0.0.1:8000{path}")

    assert response.status_code == 404
    assert response.headers["content-type"] == "application/json"
    if method != "HEAD":
        assert response.json() == {"detail": "Not Found"}


def test_the_api_still_answers(client: TestClient):
    assert client.get("/api/health").json() == {"status": "ok"}
    assert client.post("/api/health").status_code == 405


@pytest.mark.parametrize("path", ["/assets/old-00000000.js", "/assets/old", "/x.png"])
def test_a_missing_file_is_not_the_page(client: TestClient, path: str):
    assert client.get(path).status_code == 404


def test_files_of_the_build_are_served(client: TestClient):
    assert client.get("/favicon.svg").text == "<svg/>"
    script = client.get("/assets/index-a1b2c3d4.js")
    assert script.text == "export {}"
    assert script.headers["content-type"].startswith("text/javascript")


@pytest.mark.parametrize("accept", [BROWSER["Accept"], "*/*"])
@pytest.mark.parametrize(
    "path",
    [
        "/../secret.txt",
        "/%2e%2e/secret.txt",
        "/..%2fsecret.txt",
        "/%2e%2e%2fsecret.txt",
        "/assets/%2e%2e/%2e%2e/secret.txt",
        "/%252e%252e/secret.txt",
        "/..%5csecret.txt",
        "/link.txt",
        "/%00",
        "{absolute}",
        "/{absolute}",
        "/%2f{absolute}",
    ],
)
def test_nothing_outside_the_build_is_served(
    client: TestClient, build: Path, path: str, accept: str
):
    # As the server receives it: a client could tidy the address up first.
    absolute = str(build.parent / "secret.txt")
    response = raw_get(client, path.format(absolute=absolute), accept)

    assert SECRET not in response
    assert response == PAGE or json.loads(response) == {"detail": "Not Found"}


def raw_get(client: TestClient, path: str, accept: str) -> str:
    """GET with the path exactly as given, decoded once, as uvicorn does."""

    async def with_raw_path(scope, receive, send):
        if scope["type"] == "http":
            scope = {**scope, "path": unquote(path), "raw_path": path.encode()}
        await client.app(scope, receive, send)

    return (
        TestClient(with_raw_path, "http://127.0.0.1:8000")
        .get("/", headers={"Accept": accept})
        .text
    )


@pytest.mark.parametrize("path", ["/", "/extrato", "/assets/index-a1b2c3d4.js"])
def test_other_hosts_do_not_get_the_page(client: TestClient, path: str):
    response = client.get(path, headers={"Host": "example.com"})

    assert response.status_code == 400
    assert "cache-control" not in response.headers


@pytest.mark.parametrize("path", ["/docs", "/redoc", "/openapi.json"])
def test_the_api_documentation_is_only_for_development(client: TestClient, path: str):
    """Its page loads scripts from another site."""
    assert "swagger" not in client.get(path).text.lower()
    assert "openapi" not in client.get(path).text.lower()
    assert TestClient(development_app, "http://127.0.0.1").get(path).status_code == 200


def test_development_does_not_serve_a_build():
    """An old build on port 8000 would look like the current page."""
    client = TestClient(development_app, "http://127.0.0.1:8000", headers=BROWSER)

    assert client.get("/").status_code == 404
    assert client.get("/extrato").status_code == 404


def test_without_a_build_it_does_not_start(tmp_path: Path, monkeypatch):
    # FastAPI only warns when this is set.
    monkeypatch.setenv("FASTAPI_ENV", "development")

    with pytest.raises(RuntimeError, match="does not exist"):
        serve.create_served_app(tmp_path / "dist")


# Caching


@pytest.mark.parametrize("path", ["/", "/extrato", "/index.html", "/favicon.svg"])
def test_the_page_is_always_revalidated(client: TestClient, path: str):
    first = client.get(path)
    again = client.get(path, headers={"If-None-Match": first.headers["etag"]})

    assert first.headers["cache-control"] == "no-cache"
    assert again.status_code == 304
    assert again.headers["cache-control"] == "no-cache"


def test_a_new_build_shows_at_the_next_load(client: TestClient, build: Path):
    etag = client.get("/").headers["etag"]
    (build / "index.html").write_text("outra página", encoding="utf-8")

    response = client.get("/", headers={"If-None-Match": etag})

    assert (response.status_code, response.text) == (200, "outra página")


def test_files_with_a_hash_are_cached_for_good(client: TestClient):
    path = "/assets/index-a1b2c3d4.js"
    first = client.get(path)
    again = client.get(path, headers={"If-None-Match": first.headers["etag"]})

    for response in (first, again):
        assert response.headers["cache-control"] == (
            "public, max-age=31536000, immutable"
        )
    assert "cache-control" not in client.get("/assets/old-00000000.js").headers


def test_the_api_has_no_cache_rule(client: TestClient):
    assert "cache-control" not in client.get("/api/health").headers


# Port


@contextmanager
def listening(family: int, address: str) -> Iterator[int]:
    with socket.socket(family, socket.SOCK_STREAM) as server:
        server.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        server.bind((address, 0))
        server.listen()
        yield server.getsockname()[1]


def free_port() -> int:
    with listening(socket.AF_INET, serve.HOST) as port:
        return port


@pytest.mark.parametrize(
    ("family", "address"),
    [
        (socket.AF_INET, "127.0.0.1"),
        (socket.AF_INET, "0.0.0.0"),
        (socket.AF_INET6, "::"),
    ],
)
def test_a_port_in_use_is_refused(family: int, address: str):
    """macOS lets a program take 127.0.0.1 from one that listens everywhere."""
    with listening(family, address) as port:
        with pytest.raises(serve.PortUnavailable, match=f"porta {port} já está em uso"):
            serve.open_port(port)


def test_listens_only_on_this_computer():
    with serve.open_port(free_port()) as server:
        assert server.getsockname()[0] == "127.0.0.1"


def test_a_program_only_on_ipv6_does_not_get_in_the_way():
    with listening(socket.AF_INET6, "::1") as port:
        serve.open_port(port).close()


def test_the_check_and_the_server_give_the_same_answer(build: Path):
    with listening(socket.AF_INET, "0.0.0.0") as port:
        for call in (f"check({port})", f"run({port}, Path({str(build)!r}))"):
            result = subprocess.run(
                python(call), cwd=BACKEND, capture_output=True, text=True, timeout=20
            )

            assert result.returncode == 1
            assert result.stdout == ""
            assert result.stderr == (
                f"A porta {port} já está em uso. A Cédula já está aberta?\n"
            )


@pytest.mark.parametrize("call", ["check({port})", "run({port}, Path({build!r}))"])
def test_half_a_login_stops_before_anything_changes(build: Path, call: str):
    result = subprocess.run(
        python(call.format(port=free_port(), build=str(build))),
        cwd=BACKEND,
        capture_output=True,
        text=True,
        timeout=20,
        env={**os.environ, "CEDULA_OIDC_CLIENT_SECRET": "segredo-inventado"},
    )

    assert (result.returncode, result.stdout) == (1, "")
    assert result.stderr == (
        "Configuração de login incompleta. Falta: CEDULA_PUBLIC_URL, "
        "CEDULA_OIDC_ISSUER, CEDULA_OIDC_CLIENT_ID.\n"
    )


def test_with_a_login_the_page_opens_and_the_api_does_not(
    build: Path, engine, provider
):
    app = serve.create_served_app(build)
    with TestClient(app, PUBLIC_URL, headers=BROWSER, follow_redirects=False) as client:
        for path in ("/", "/extrato", "/entrar?falha=expirou"):
            assert client.get(path).text == PAGE
        for path in ("/api/statements", "/api/nada", "/api"):
            response = client.get(path)
            assert response.status_code in (401, 404)
            assert "code" in response.json()
        # Not the page either, though the browser accepts it.
        response = client.get("/mcp/x")
        assert response.status_code == 404
        assert response.json() == {"detail": "Not Found"}
        # Agents are answered as OAuth says.
        response = client.get("/mcp")
        assert response.status_code == 401
        assert response.json()["error"] == "invalid_token"
        assert client.get("/api/auth/login").status_code == 303


# The running server


def python(call: str) -> list[str]:
    code = f"from pathlib import Path; from app import serve; serve.{call}"
    return [sys.executable, "-W", "error", "-c", code]


class Running:
    def __init__(self, build: Path) -> None:
        self.port = free_port()
        self.process = subprocess.Popen(
            python(f"run({self.port}, Path({str(build)!r}))"),
            cwd=BACKEND,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
        )
        # A server that never gets ready must not hang the tests.
        self.deadline = threading.Timer(30, self.process.kill)
        self.deadline.start()
        assert self.process.stdout is not None
        self.first_line = self.process.stdout.readline()

    def connect(self) -> socket.socket:
        return socket.create_connection((serve.HOST, self.port), timeout=5)

    def stop(self) -> str:
        self.process.send_signal(signal.SIGINT)
        output, _ = self.process.communicate(timeout=20)
        return output


@pytest.fixture
def running(build: Path) -> Iterator[Running]:
    server = Running(build)
    yield server
    server.deadline.cancel()
    server.process.kill()
    server.process.communicate()


def get(connection: socket.socket, path: str) -> bytes:
    connection.sendall(
        f"GET {path} HTTP/1.1\r\nHost: 127.0.0.1\r\nAccept: text/html\r\n\r\n".encode()
    )
    answer = b""
    while PAGE.encode() not in answer:
        received = connection.recv(65536)
        assert received, answer
        answer += received
    return answer


def test_says_the_address_when_it_is_ready(running: Running):
    assert running.first_line == (
        f"Cédula pronta em http://127.0.0.1:{running.port} (Ctrl+C encerra)\n"
    )
    with running.connect() as connection:
        assert get(connection, "/").startswith(b"HTTP/1.1 200")


def test_does_not_print_the_addresses_visited(running: Running):
    """The filters put names of merchants in them."""
    with running.connect() as connection:
        get(connection, "/?estabelecimento=Loja-Inventada")

    assert running.stop() == "Cédula encerrada.\n"


def test_ctrl_c_does_not_wait_for_open_connections(running: Running):
    with running.connect() as kept, running.connect() as silent:
        get(kept, "/")
        silent.sendall(b"GET / HTTP/1.1\r\n")

        assert running.stop() == "Cédula encerrada.\n"

    assert running.process.returncode == 0


def test_says_it_ended_even_when_started_with_ctrl_c_ignored(build: Path):
    """A shell script starts its background commands this way."""
    code = python(f"run({(port := free_port())}, Path({str(build)!r}))")[-1]
    ignore = "import signal; signal.signal(signal.SIGINT, signal.SIG_IGN); "
    process = subprocess.Popen(
        [sys.executable, "-W", "error", "-c", ignore + code],
        cwd=BACKEND,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )
    deadline = threading.Timer(30, process.kill)
    deadline.start()
    try:
        assert process.stdout is not None
        assert f":{port} " in process.stdout.readline()
        process.send_signal(signal.SIGINT)
        output, _ = process.communicate(timeout=20)
    finally:
        deadline.cancel()
        process.kill()
        process.communicate()

    assert (process.returncode, output) == (0, "Cédula encerrada.\n")


def test_ctrl_c_gives_up_on_an_unfinished_upload(running: Running):
    with running.connect() as upload:
        upload.sendall(
            b"POST /api/statements/preview HTTP/1.1\r\nHost: 127.0.0.1\r\n"
            b"Content-Type: application/octet-stream\r\nContent-Length: 1000\r\n"
            b"Expect: 100-continue\r\n\r\n"
        )
        # The server asks for the body once the application starts to read it.
        assert upload.recv(1000).startswith(b"HTTP/1.1 100")
        upload.sendall(b"Loja Inventada")

        output = running.stop()

    assert running.process.returncode == 0
    assert output.endswith("Cédula encerrada.\n")
    assert "Loja Inventada" not in output


def test_can_start_again_right_after_stopping(running: Running):
    # The server closes this connection first, so its side stays in TIME_WAIT.
    with running.connect() as connection:
        get(connection, "/")
        running.stop()
        assert connection.recv(1) == b""

    serve.open_port(running.port).close()


def test_can_listen_on_configured_host_and_port_and_stop_on_sigterm(
    build: Path, monkeypatch: pytest.MonkeyPatch
):
    import os

    port = free_port()
    env = {
        **os.environ,
        "CEDULA_HOST": "0.0.0.0",
        "CEDULA_PORT": str(port),
    }
    process = subprocess.Popen(
        python(f"run(build=Path({str(build)!r}))"),
        cwd=BACKEND,
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )
    deadline = threading.Timer(30, process.kill)
    deadline.start()
    try:
        assert process.stdout is not None
        first_line = process.stdout.readline()
        assert first_line == (
            f"Cédula pronta em http://0.0.0.0:{port} (Ctrl+C encerra)\n"
        )
        with socket.create_connection(("127.0.0.1", port), timeout=5) as connection:
            assert get(connection, "/").startswith(b"HTTP/1.1 200")
        process.send_signal(signal.SIGTERM)
        output, _ = process.communicate(timeout=20)
    finally:
        deadline.cancel()
        process.kill()
        process.communicate()

    assert (process.returncode, output) == (0, "Cédula encerrada.\n")


def test_open_port_on_all_interfaces_detects_port_in_use():
    with listening(socket.AF_INET, "127.0.0.1") as port:
        with pytest.raises(serve.PortUnavailable, match=f"porta {port} já está em uso"):
            serve.open_port(port, "0.0.0.0")


@pytest.mark.parametrize("value", ["abc", "0", "-1", "65536"])
def test_invalid_configured_port_is_rejected(
    monkeypatch: pytest.MonkeyPatch, value: str
):
    monkeypatch.setenv("CEDULA_PORT", value)

    with pytest.raises(ValueError, match="CEDULA_PORT"):
        serve.configured_port()


def test_invalid_allowed_hosts_exits_cleanly_without_traceback(build: Path):
    import os

    env = {**os.environ, "CEDULA_ALLOWED_HOSTS": "*"}
    result = subprocess.run(
        python(f"run({free_port()}, Path({str(build)!r}))"),
        cwd=BACKEND,
        env=env,
        capture_output=True,
        text=True,
        timeout=20,
    )

    assert result.returncode == 1
    assert "CEDULA_ALLOWED_HOSTS" in result.stderr
    assert "Traceback" not in result.stderr
