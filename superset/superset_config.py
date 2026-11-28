"""Configuration for the local, single-host Superset deployment."""

import os
from pathlib import Path

SECRET_KEY = os.environ["SUPERSET_SECRET_KEY"]
SQLALCHEMY_DATABASE_URI = f"sqlite:///{Path(os.environ.get('SUPERSET_HOME', '/app/superset_home')) / 'superset.db'}"
SQLALCHEMY_ENGINE_OPTIONS = {"connect_args": {"timeout": 30}}

APP_NAME = "Анализ покупателей"
ROW_LIMIT = 5000

# Superset 6's built-in file imports and chart-data endpoints remain enabled.
# Dashboard queries run synchronously against the local ClickHouse instance.
FEATURE_FLAGS = {"GLOBAL_ASYNC_QUERIES": False}
DATA_CACHE_CONFIG = {"CACHE_TYPE": "NullCache"}
