FROM apache/superset:6.1.0

USER root
RUN uv pip install --python /app/.venv/bin/python clickhouse-connect==0.10.0
COPY superset/ /app/rfm_superset/

ENV SUPERSET_CONFIG_PATH=/app/rfm_superset/superset_config.py
USER superset
