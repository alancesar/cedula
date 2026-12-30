import sqlite3

from fastapi import FastAPI, Request
from fastapi.exception_handlers import http_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, Response
from sqlalchemy.exc import IntegrityError, OperationalError
from starlette.exceptions import HTTPException

from app.ofx import InvalidOfxError


class ApiError(Exception):
    """A refusal whose message can be shown to the user."""

    def __init__(self, status: int, code: str, detail: str) -> None:
        super().__init__(detail)
        self.status = status
        self.code = code
        self.detail = detail


def invalid_request() -> ApiError:
    return ApiError(
        422, "invalid_request", "A requisição tem um campo ausente ou inválido."
    )


def add_error_handlers(app: FastAPI) -> None:
    app.add_exception_handler(ApiError, _on_api_error)
    app.add_exception_handler(InvalidOfxError, _on_invalid_ofx)
    app.add_exception_handler(RequestValidationError, _on_invalid_request)
    app.add_exception_handler(HTTPException, _on_http_error)
    app.add_exception_handler(IntegrityError, _on_database_error)
    app.add_exception_handler(OperationalError, _on_database_error)


def _on_api_error(_request: Request, error: ApiError) -> JSONResponse:
    return JSONResponse(
        {"code": error.code, "detail": error.detail}, status_code=error.status
    )


def _on_invalid_ofx(request: Request, error: InvalidOfxError) -> JSONResponse:
    return _on_api_error(request, ApiError(422, "invalid_file", str(error)))


def _on_invalid_request(
    request: Request, _error: RequestValidationError
) -> JSONResponse:
    # The error is left out because it repeats what was sent.
    return _on_api_error(request, invalid_request())


async def _on_http_error(request: Request, error: HTTPException) -> Response:
    # What FastAPI raises for a body that it cannot read as JSON at all.
    if error.status_code == 400:
        return _on_api_error(request, invalid_request())
    return await http_exception_handler(request, error)


def _on_database_error(
    request: Request, error: IntegrityError | OperationalError
) -> JSONResponse:
    known = _known_database_error(error.orig)
    if known is None:
        # Anything else is a bug: it goes on to be logged and answered as a 500.
        raise error
    return _on_api_error(request, known)


def _known_database_error(error: BaseException | None) -> ApiError | None:
    if not isinstance(error, sqlite3.Error):
        return None
    if error.sqlite_errorcode == sqlite3.SQLITE_CONSTRAINT_UNIQUE:
        return ApiError(
            409,
            "import_conflict",
            "Outra importação terminou antes desta. Envie o arquivo de novo.",
        )
    # The low byte is the primary code; the rest only details it.
    if error.sqlite_errorcode & 0xFF == sqlite3.SQLITE_BUSY:
        return ApiError(
            503, "database_busy", "O banco de dados está ocupado. Tente de novo."
        )
    if str(error).startswith(("no such table", "no such column")):
        return ApiError(
            503,
            "database_not_ready",
            "O banco de dados não está pronto. Rode make migrate.",
        )
    return None
