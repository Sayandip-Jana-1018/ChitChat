#!/bin/sh
# Container entrypoint for the ChitChat backend.
#
# Why this exists: the application used to build its schema with
# `Base.metadata.create_all` on boot, which meant Alembic never ran in a real
# deploy. create_all only creates *missing tables*, so any later column or
# constraint change silently did nothing to a live database and the only recovery
# was deleting the volume. Migrations are now the single source of schema truth
# and they run here, before the server accepts traffic.
#
# `set -e` matters: if a migration fails we must NOT start the server. A backend
# serving requests against a half-migrated database corrupts data in ways that are
# far more expensive than downtime.
set -eu

echo "[entrypoint] applying database migrations..."
alembic upgrade head
echo "[entrypoint] migrations applied."

# Seed only when explicitly asked AND the database is empty. The seed script is
# itself idempotent (it exits early if any user exists), so this is belt and
# braces -- it keeps a production container from ever running seed logic just
# because an env var was copied from the demo compose file.
if [ "${MIGRATE_AND_SEED_ON_BOOT:-false}" = "true" ]; then
  echo "[entrypoint] seeding demo data if the database is empty..."
  python -m app.seed.seed || echo "[entrypoint] seed skipped or already applied."
fi

echo "[entrypoint] starting uvicorn..."
# exec replaces the shell with uvicorn so it becomes PID 1 and receives SIGTERM
# directly. Without exec, `docker stop` kills the shell and uvicorn never gets a
# chance to close WebSockets cleanly, so every client sees an abrupt drop instead
# of a graceful close frame.
exec uvicorn app.main:app --host 0.0.0.0 --port 8000 "$@"
