FROM python:3.12.12-slim-bookworm

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PYTHONPATH=/app/src
WORKDIR /app
RUN apt-get update \
    && apt-get install -y --no-install-recommends fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*
COPY pyproject.toml ./
RUN pip install --no-cache-dir '.[test]'
COPY src/ src/
COPY sql/ sql/
COPY tests/ tests/
COPY analysis.toml ./
COPY analysis/ analysis/
CMD ["python", "-m", "rfm", "ping"]
