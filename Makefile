.PHONY: install run dev migrate adopt check test lint build

install:
	cd backend && uv sync --locked
	cd frontend && npm ci

# Builds the page, updates the database and serves both. Any failure stops it
# before the server. The port comes first: a copy that is already open must not
# have its page and database changed. The traps keep Ctrl+C from reading as a failure.
run:
	@test -d backend/.venv && test -d frontend/node_modules || \
		{ echo "Faltam dependências. Rode make install." >&2; exit 1; }
	@trap 'exit 130' INT TERM HUP; cd backend && uv run --locked python -m app.serve --check-port
	@trap 'exit 130' INT TERM HUP; (cd frontend && npm run build) || \
		{ echo "Não foi possível compilar a página. O servidor não foi iniciado. Se você acabou de atualizar o projeto, rode make install." >&2; exit 1; }
	@trap 'exit 130' INT TERM HUP; (cd backend && uv run --locked alembic upgrade head) || \
		{ echo "Não foi possível atualizar o banco de dados. O servidor não foi iniciado." >&2; exit 1; }
	@cd backend && exec uv run --locked python -m app.serve

# Starts both sides. Ctrl+C, or either one dying, stops both.
dev:
	@trap 'exit 130' INT TERM HUP; \
	trap 'trap "" INT TERM HUP; kill $$api $$web 2>/dev/null; wait' EXIT; \
	(cd backend && exec uv run --locked uvicorn app.main:app --reload --reload-dir app --host 127.0.0.1 --port 8000) & api=$$!; \
	(cd frontend && exec node_modules/.bin/vite) & web=$$!; \
	while kill -0 $$api 2>/dev/null && kill -0 $$web 2>/dev/null; do sleep 1; done; \
	echo "Um dos servidores parou; encerrando o outro." >&2; \
	exit 1

# Creates or updates the database: data/cedula.db, or CEDULA_DATABASE_URL.
migrate:
	cd backend && uv run --locked alembic upgrade head

# Gives the data of the app without a login to who already signed in once:
# make adopt NAME=ana, with the username of Pocket ID. It asks before changing it.
adopt:
	@cd backend && uv run --locked python -m app.adopt "$$NAME"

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
