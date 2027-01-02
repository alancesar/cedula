"""Serves the API and the built page on one address. `make run` starts it."""

import errno
import os
import signal
import socket
import sys
from pathlib import Path

import uvicorn
from fastapi import FastAPI
from sqlalchemy.exc import OperationalError
from starlette.datastructures import MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.auth_config import auth_config
from app.database import create_db_engine, database_url
from app.mcp_server import PATH as MCP_PATH
from app.users import count_other_accounts

HOST = "127.0.0.1"
PORT = 8000
BUILD = Path(__file__).resolve().parents[2] / "frontend" / "dist"
# How long an unfinished request can delay the end.
SHUTDOWN_SECONDS = 3


def configured_host() -> str:
    return os.environ.get("CEDULA_HOST", "").strip() or HOST


def configured_port() -> int:
    raw = os.environ.get("CEDULA_PORT", "").strip()
    if not raw:
        return PORT
    try:
        port = int(raw)
    except ValueError:
        raise ValueError(
            f"Invalid CEDULA_PORT: {raw!r}. Must be an integer between 1 and 65535."
        ) from None
    if not 1 <= port <= 65535:
        raise ValueError(
            f"Invalid CEDULA_PORT: {raw!r}. Must be an integer between 1 and 65535."
        )
    return port


class PageRules:
    """What `FastAPI.frontend` leaves open: which addresses are pages, and caching.

    It answers any unknown address with the page when the browser accepts HTML,
    which includes `/api/...`, `/mcp` and a missing file opened in the address bar.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        parts = [part for part in scope["path"].split("/") if part]
        folder = parts[0] if parts else ""
        # The address of the MCP server itself needs the Accept, and never falls back.
        if scope["path"] != MCP_PATH and (
            folder in ("api", "mcp", "assets", ".well-known")
            or (parts and "." in parts[-1])
        ):
            # Without Accept, FastAPI does not fall back to the page.
            headers = [pair for pair in scope["headers"] if pair[0] != b"accept"]
            scope = {**scope, "headers": headers}

        async def send_with_cache_rule(message: Message) -> None:
            if (
                message["type"] == "http.response.start"
                and message["status"] in (200, 206, 304)
                and folder not in ("api", "mcp")
            ):
                # Vite puts a hash in the name of everything in assets/.
                MutableHeaders(scope=message)["Cache-Control"] = (
                    "public, max-age=31536000, immutable"
                    if folder == "assets"
                    else "no-cache"
                )
            await send(message)

        await self.app(scope, receive, send_with_cache_rule)


def create_served_app(build: Path) -> FastAPI:
    from app.main import create_app

    app = create_app(with_docs=False)
    app.frontend("/", directory=build, fallback="index.html", check_dir=True)
    app.add_middleware(PageRules)
    return app


def warn_about_other_accounts() -> None:
    """Without the login nobody reaches them, and nothing on the page says so."""
    engine = create_db_engine(database_url())
    try:
        count = count_other_accounts(engine)
    except OperationalError:
        # Before the first migration there are none. The API says what is wrong.
        return
    finally:
        engine.dispose()
    if count:
        accounts = "1 conta guardada" if count == 1 else f"{count} contas guardadas"
        print(
            f"O login está desligado, e há {accounts} neste banco. Os dados dessas "
            "contas continuam nele, mas só aparecem com o login ligado.",
            file=sys.stderr,
        )


class PortUnavailable(Exception):
    """The message can be shown to the user."""


def open_port(port: int, host: str = HOST) -> socket.socket:
    """Takes the port. The check and the server both use this, so they agree."""
    in_use = PortUnavailable(f"A porta {port} já está em uso. A Cédula já está aberta?")
    # macOS lets a socket take 127.0.0.1 from a program that listens on every
    # address, so binding alone does not find it.
    if host in ("127.0.0.1", "0.0.0.0"):
        try:
            socket.create_connection(("127.0.0.1", port), timeout=1).close()
        except ConnectionRefusedError:
            pass
        except TimeoutError:
            raise in_use from None
        else:
            raise in_use

    server = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        # Connections of a server that has just stopped do not count as in use.
        server.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        server.bind((host, port))
        server.listen()
    except OSError as error:
        server.close()
        if error.errno == errno.EADDRINUSE:
            raise in_use from None
        raise PortUnavailable(
            f"Não foi possível abrir a porta {port}: {error.strerror}."
        ) from None
    return server


class Server(uvicorn.Server):
    async def startup(self, sockets: list[socket.socket] | None = None) -> None:
        await super().startup(sockets=sockets)
        address = f"http://{self.config.host}:{self.config.port}"
        print(f"Cédula pronta em {address} (Ctrl+C encerra)", flush=True)


def check(port: int | None = None, host: str | None = None) -> None:
    try:
        # Before the page and the database are changed.
        auth_config()
        open_port(
            configured_port() if port is None else port,
            configured_host() if host is None else host,
        ).close()
    except (PortUnavailable, ValueError) as error:
        print(error, file=sys.stderr)
        sys.exit(1)


def run(port: int | None = None, build: Path = BUILD, host: str | None = None) -> None:
    try:
        resolved_host = configured_host() if host is None else host
        resolved_port = configured_port() if port is None else port
        app = create_served_app(build)
    except ValueError as error:
        print(error, file=sys.stderr)
        sys.exit(1)

    if app.state.auth is None:
        warn_about_other_accounts()
    config = uvicorn.Config(
        app,
        host=resolved_host,
        port=resolved_port,
        log_level="warning",
        # Addresses carry the filters, and these the names of merchants.
        access_log=False,
        timeout_graceful_shutdown=SHUTDOWN_SECONDS,
    )
    try:
        server = open_port(resolved_port, resolved_host)
    except PortUnavailable as error:
        print(error, file=sys.stderr)
        sys.exit(1)
    # uvicorn re-raises captured signals after shutting down; keep SIGTERM from
    # terminating the process before cleanup and exit 0.
    previous_sigterm = signal.signal(signal.SIGTERM, lambda *_: None)
    try:
        with server:
            Server(config).run(sockets=[server])
    except KeyboardInterrupt:
        # uvicorn has already shut down; it repeats the signal afterwards, unless
        # the command was started with Ctrl+C ignored.
        pass
    finally:
        signal.signal(signal.SIGTERM, previous_sigterm)
    print("Cédula encerrada.", flush=True)


if __name__ == "__main__":
    if sys.argv[1:] == ["--check-port"]:
        check()
    else:
        run()
