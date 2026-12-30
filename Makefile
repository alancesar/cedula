.PHONY: install dev migrate check test lint build

install:
	cd backend && uv sync --locked
	cd frontend && npm ci

# Starts both sides. Ctrl+C, or either one dying, stops both.
dev:
	@trap 'exit 130' INT TERM HUP; \
	trap 'trap "" INT TERM HUP; kill $$api $$web 2>/dev/null; wait' EXIT; \
	(cd backend && exec uv run --locked uvicorn app.main:app --reload --reload-dir app --host 127.0.0.1 --port 8000) & api=$$!; \
	(cd frontend && exec node_modules/.bin/vite) & web=$$!; \
	while kill -0 $$api 2>/dev/null && kill -0 $$web 2>/dev/null; do sleep 1; done; \
	echo "Um dos servidores parou; encerrando o outro." >&2; \
	exit 1

# Creates or updates the database: backend/finance.db, or FINANCE_DATABASE_URL.
migrate:
	cd backend && uv run --locked alembic upgrade head

# The gate for every change, also run by CI.
check: lint test build

test:
	cd backend && uv run --locked pytest
	cd frontend && npm test

lint:
	cd backend && uv run --locked ruff check .
	cd backend && uv run --locked ruff format --check .
	cd frontend && npm run lint

build:
	cd frontend && npm run build
