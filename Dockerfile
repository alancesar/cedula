# Stage 1: build the React frontend.
FROM node:24-slim AS frontend

WORKDIR /src/frontend

COPY frontend/package.json frontend/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm \
    npm ci

COPY frontend/ ./
RUN npm run build

# Stage 2: install locked Python runtime dependencies into a virtualenv.
FROM ghcr.io/astral-sh/uv:python3.14-bookworm-slim AS backend

ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=0

WORKDIR /app/backend

COPY backend/pyproject.toml backend/uv.lock ./
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --locked --no-dev

# Stage 3: minimal runtime serving both the API and the built frontend.
FROM python:3.14-slim-bookworm

RUN groupadd --system --gid 1000 app \
    && useradd --system --uid 1000 --gid 1000 --no-create-home app \
    && mkdir -p /data \
    && chown -R app:app /data

WORKDIR /app/backend

COPY --from=backend /app/backend/.venv /app/backend/.venv
COPY backend/pyproject.toml ./
COPY backend/app ./app
COPY backend/migrations ./migrations
COPY --from=frontend /src/frontend/dist /app/frontend/dist
COPY --chmod=755 docker-entrypoint.sh /app/docker-entrypoint.sh

ENV PATH="/app/backend/.venv/bin:$PATH" \
    PYTHONUNBUFFERED=1 \
    CEDULA_HOST=0.0.0.0 \
    CEDULA_PORT=8000 \
    CEDULA_DATABASE_URL="sqlite:////data/cedula.db"

USER app
VOLUME /data
EXPOSE 8000

HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=3 \
    CMD ["python", "-c", "import os, urllib.request; port = os.environ.get('CEDULA_PORT', '').strip() or '8000'; urllib.request.urlopen(f'http://127.0.0.1:{port}/api/health', timeout=2)"]

ENTRYPOINT ["/app/docker-entrypoint.sh"]
