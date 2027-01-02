import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from starlette.routing import Route

from app import analysis, analytics, auth, categories, session, statements, transactions
from app.agent_auth import PocketIdVerifier
from app.auth_config import HOST_PATTERN, LOCAL_HOSTS, auth_config
from app.database import create_db_engine, database_url
from app.errors import add_error_handlers
from app.mcp_server import METADATA_PATH, PATH, McpRoute, running_mcp_app
from app.oidc import Oidc


def allowed_hosts() -> list[str]:
    """Local hosts plus any explicit hostnames from CEDULA_ALLOWED_HOSTS."""
    hosts = list(LOCAL_HOSTS)
    raw = os.environ.get("CEDULA_ALLOWED_HOSTS", "")
    for part in raw.split(","):
        host = part.strip().lower()
        if not host:
            continue
        if not HOST_PATTERN.fullmatch(host) or ".." in host:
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
    verifier = None
    if app.state.auth is not None:
        app.state.oidc = Oidc(app.state.auth)
        verifier = PocketIdVerifier(app.state.engine, app.state.oidc, app.state.auth)
    async with running_mcp_app(
        app.state.engine, allowed_hosts=app.state.allowed_hosts, verifier=verifier
    ) as app.state.mcp:
        yield
    if verifier is not None:
        app.state.oidc.close()
    app.state.engine.dispose()


def create_app(*, with_docs: bool = True) -> FastAPI:
    hosts = allowed_hosts()
    config = auth_config()
    if config is not None and config.public_host not in hosts:
        hosts.append(config.public_host)
    app = FastAPI(
        title="Cédula",
        lifespan=lifespan,
        # Without this address, FastAPI does not serve /docs and /redoc either.
        openapi_url="/openapi.json" if with_docs else None,
    )
    app.state.allowed_hosts = hosts
    app.state.auth = config
    if config is not None:
        app.add_middleware(auth.LoginGate, config=config)
        app.include_router(auth.router)
    # A website whose name resolves to this computer (DNS rebinding) would count as
    # the same origin, but it still sends its own name here.
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=hosts)
    add_error_handlers(app)
    app.include_router(statements.router)
    app.include_router(transactions.router)
    app.include_router(categories.router)
    app.include_router(analysis.router)
    app.include_router(analytics.router)
    app.include_router(session.router)
    app.router.routes.append(Route(PATH, McpRoute()))
    if config is not None:
        # Where an agent finds out that it signs in at Pocket ID (RFC 9728).
        app.router.routes.append(Route(METADATA_PATH, McpRoute()))

    @app.get("/api/health")
    def read_health() -> dict[str, str]:
        return {"status": "ok"}

    return app


# For development and tests: only the API. `app.serve` adds the built page.
app = create_app()
