import os
import re
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from starlette.routing import Route

from app import analysis, categories, session, statements, transactions
from app.database import create_db_engine, database_url
from app.errors import add_error_handlers
from app.mcp_server import PATH, McpRoute, running_mcp_app

LOCAL_HOSTS = ("127.0.0.1", "localhost")
_HOST_PATTERN = re.compile(r"[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?")


def allowed_hosts() -> list[str]:
    """Local hosts plus any explicit hostnames from CEDULA_ALLOWED_HOSTS."""
    hosts = list(LOCAL_HOSTS)
    raw = os.environ.get("CEDULA_ALLOWED_HOSTS", "")
    for part in raw.split(","):
        host = part.strip().lower()
        if not host:
            continue
        if not _HOST_PATTERN.fullmatch(host) or ".." in host:
            raise ValueError(
                f"Invalid host in CEDULA_ALLOWED_HOSTS: {part.strip()!r}. "
                "Provide comma-separated hostnames without scheme, port or wildcards."
            )
        if host not in hosts:
            hosts.append(host)
    return hosts


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    app.state.engine = create_db_engine(database_url())
    async with running_mcp_app(
        app.state.engine, allowed_hosts=app.state.allowed_hosts
    ) as app.state.mcp:
        yield
    app.state.engine.dispose()


def create_app(*, with_docs: bool = True) -> FastAPI:
    hosts = allowed_hosts()
    app = FastAPI(
        title="Cédula",
        lifespan=lifespan,
        # Without this address, FastAPI does not serve /docs and /redoc either.
        openapi_url="/openapi.json" if with_docs else None,
    )
    app.state.allowed_hosts = hosts
    # A website whose name resolves to this computer (DNS rebinding) would count as
    # the same origin, but it still sends its own name here.
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=hosts)
    add_error_handlers(app)
    app.include_router(statements.router)
    app.include_router(transactions.router)
    app.include_router(categories.router)
    app.include_router(analysis.router)
    app.include_router(session.router)
    app.router.routes.append(Route(PATH, McpRoute()))

    @app.get("/api/health")
    def read_health() -> dict[str, str]:
        return {"status": "ok"}

    return app


# For development and tests: only the API. `app.serve` adds the built page.
app = create_app()
