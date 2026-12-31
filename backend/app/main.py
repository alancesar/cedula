from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.trustedhost import TrustedHostMiddleware

from app import analysis, categories, statements, transactions
from app.database import create_db_engine, database_url
from app.errors import add_error_handlers


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    app.state.engine = create_db_engine(database_url())
    yield
    app.state.engine.dispose()


app = FastAPI(title="Finance", lifespan=lifespan)
# A website whose name resolves to this computer (DNS rebinding) would count as
# the same origin, but it still sends its own name here.
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost"])
add_error_handlers(app)
app.include_router(statements.router)
app.include_router(transactions.router)
app.include_router(categories.router)
app.include_router(analysis.router)


@app.get("/api/health")
def read_health() -> dict[str, str]:
    return {"status": "ok"}
