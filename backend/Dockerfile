# syntax=docker/dockerfile:1

# Trackora backend - staging container image.
#
# Runtime selection (evidence-based): requirements.txt declares "Python 3.13+", the application
# code uses only <=3.10 syntax (no match-case / tomllib), and every pinned dependency ships a
# cp313 wheel (psycopg[binary], cryptography, pydantic-core, argon2-cffi). Pinned to 3.13 for a
# reproducible staging build. If you require exact parity with a 3.12 test venv, change both FROM
# lines to python:3.12-slim.

########################  builder  ########################
FROM python:3.13-slim AS builder
ENV PYTHONDONTWRITEBYTECODE=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1
WORKDIR /build
# Build tools are a fallback only; with the pinned wheels nothing is compiled from source.
RUN apt-get update \
    && apt-get install -y --no-install-recommends build-essential libffi-dev \
    && rm -rf /var/lib/apt/lists/*
RUN python -m venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"
COPY requirements.txt .
RUN pip install --upgrade pip && pip install -r requirements.txt

########################  runtime  ########################
FROM python:3.13-slim AS runtime
ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PATH="/opt/venv/bin:$PATH"
# Non-root runtime user (no shell login needed).
RUN useradd --create-home --uid 10001 appuser
WORKDIR /app
COPY --from=builder /opt/venv /opt/venv
# Application code + migration assets only. Tests, .env*, caches, compose and docs are excluded
# by .dockerignore and never enter the image.
COPY alembic.ini ./
COPY migrations ./migrations
COPY app ./app
USER appuser
EXPOSE 8000
# Shell-form with exec: expands the platform-provided $PORT, binds 0.0.0.0, and makes uvicorn PID 1
# so SIGTERM reaches it for graceful shutdown. Falls back to 8000 when $PORT is unset (local runs).
CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
