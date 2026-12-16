"""Explicit schema bootstrap; never create exposed tables on API startup."""

import os
from pathlib import Path

from sqlalchemy import create_engine

from server.store import metadata


def bootstrap(url):
    engine = create_engine(url)
    with engine.begin() as tx:
        metadata.create_all(tx)
        tx.exec_driver_sql(
            "ALTER TABLE attempts ADD COLUMN IF NOT EXISTS language TEXT NOT NULL DEFAULT 'python3'"
        )
        tx.exec_driver_sql(Path("db/ownership.sql").read_text())
    engine.dispose()


if __name__ == "__main__":
    bootstrap(os.environ["DATABASE_URL"])
