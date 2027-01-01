"""Serves the API and the built page on one address. `make run` starts it."""

import errno
import socket
import sys
from pathlib import Path

import uvicorn
from fastapi import FastAPI
from starlette.datastructures import MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.main import create_app
from app.mcp_server import PATH as MCP_PATH

HOST = "127.0.0.1"
PORT = 8000
BUILD = Path(__file__).resolve().parents[2] / "frontend" / "dist"
# How long an unfinished request can delay the end.
SHUTDOWN_SECONDS = 3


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
            folder in ("api", "mcp", "assets") or (parts and "." in parts[-1])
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
    app = create_app(with_docs=False)
    app.frontend("/", directory=build, fallback="index.html", check_dir=True)
    app.add_middleware(PageRules)
    return app


class PortUnavailable(Exception):
    """The message can be shown to the user."""


def open_port(port: int) -> socket.socket:
    """Takes the port. The check and the server both use this, so they agree."""
    in_use = PortUnavailable(f"A porta {port} já está em uso. A Cédula já está aberta?")
    # macOS lets a socket take 127.0.0.1 from a program that listens on every
    # address, so binding alone does not find it.
    try:
        socket.create_connection((HOST, port), timeout=1).close()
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
        server.bind((HOST, port))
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
        address = f"http://{HOST}:{self.config.port}"
        print(f"Cédula pronta em {address} (Ctrl+C encerra)", flush=True)


def check(port: int = PORT) -> None:
    try:
        open_port(port).close()
    except PortUnavailable as error:
        print(error, file=sys.stderr)
        sys.exit(1)


def run(port: int = PORT, build: Path = BUILD) -> None:
    config = uvicorn.Config(
        create_served_app(build),
        host=HOST,
        port=port,
        log_level="warning",
        # Addresses carry the filters, and these the names of merchants.
        access_log=False,
        timeout_graceful_shutdown=SHUTDOWN_SECONDS,
    )
    try:
        server = open_port(port)
    except PortUnavailable as error:
        print(error, file=sys.stderr)
        sys.exit(1)
    try:
        with server:
            Server(config).run(sockets=[server])
    except KeyboardInterrupt:
        # uvicorn has already shut down; it repeats the signal afterwards, unless
        # the command was started with Ctrl+C ignored.
        pass
    print("Cédula encerrada.", flush=True)


if __name__ == "__main__":
    if sys.argv[1:] == ["--check-port"]:
        check()
    else:
        run()
