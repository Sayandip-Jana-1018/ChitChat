FROM python:3.11-slim

WORKDIR /app

# Install system dependencies
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    curl \
    && rm -rf /var/lib/apt/lists/*

# Copy and install python dependencies
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Copy application source
COPY . .

# Ensure upload and database directories exist
RUN mkdir -p uploads data

# Normalise line endings and make the entrypoint executable. The CRLF strip is
# required because this repo is developed on Windows: a script committed with
# CRLF fails inside the container with the notoriously unhelpful
# "exec /app/scripts/entrypoint.sh: no such file or directory".
RUN sed -i 's/\r$//' scripts/entrypoint.sh && chmod +x scripts/entrypoint.sh

# Run as a non-root user. If the container is ever compromised through the upload
# or link-preview paths, the attacker lands as an unprivileged user rather than
# root. The data/upload directories are chowned so the volume mounts stay writable.
RUN adduser --disabled-password --gecos "" --uid 10001 appuser \
    && chown -R appuser:appuser /app
USER appuser

EXPOSE 8000

# Migrations run in the entrypoint, before uvicorn binds. See scripts/entrypoint.sh.
ENTRYPOINT ["./scripts/entrypoint.sh"]
