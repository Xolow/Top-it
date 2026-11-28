from __future__ import annotations

import os
import re
import secrets
import shutil
import subprocess
import tempfile
from pathlib import Path


def main() -> None:
    if not shutil.which("docker"):
        raise SystemExit("Установите Docker с Compose V2")
    subprocess.run(["docker", "compose", "version"], check=True, stdout=subprocess.DEVNULL)
    env = Path(".env")
    original = env.read_text(encoding="utf-8") if env.exists() else Path(".env.example").read_text(encoding="utf-8")
    defaults = {
        "SUPERSET_PORT": "8088",
        "SUPERSET_ADMIN_USERNAME": "admin",
        "SUPERSET_ADMIN_PASSWORD": secrets.token_urlsafe(24),
        "SUPERSET_SECRET_KEY": secrets.token_urlsafe(48),
        "CLICKHOUSE_OWNER_PASSWORD": secrets.token_urlsafe(24),
        "CLICKHOUSE_LOADER_PASSWORD": secrets.token_urlsafe(24),
        "CLICKHOUSE_READER_PASSWORD": secrets.token_urlsafe(24),
        "LOCAL_UID": str(os.getuid()),
        "LOCAL_GID": str(os.getgid()),
    }
    config = original.rstrip() + "\n"
    for key, value in defaults.items():
        pattern = rf"(?m)^(?:export +)?{key}[ \t]*=[ \t]*([^\r\n]*)$"
        match = re.search(pattern, config)
        if not match:
            config += f"{key}={value}\n"
        elif match.group(1).split(" #", 1)[0].strip() in {"", "''", '""'}:
            config = config[:match.start()] + f"{key}={value}" + config[match.end():]
    if config != original or not env.exists():
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=".", delete=False) as stream:
            stream.write(config)
            temp = Path(stream.name)
        temp.replace(env)
    Path("data/raw").mkdir(parents=True, exist_ok=True)
    Path("output").mkdir(exist_ok=True)
    print("Локальная конфигурация готова. Параметры входа находятся в .env.")


if __name__ == "__main__":
    main()
