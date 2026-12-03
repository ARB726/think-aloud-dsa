import os
import uuid

import pytest
from sqlalchemy import create_engine, text

from server.bootstrap import bootstrap
from server.interview_store import InterviewStore
from server.problem import PROBLEM
from server.store import Store

pytestmark = [
    pytest.mark.postgres,
    pytest.mark.skipif(
        not os.getenv("TEST_DATABASE_URL"), reason="Set TEST_DATABASE_URL for disposable Postgres"
    ),
]


def test_postgres_ownership_and_revision():
    url = os.environ["TEST_DATABASE_URL"]
    engine = create_engine(url)
    with engine.begin() as tx:
        # Supabase creates these roles/functions; plain CI Postgres needs test equivalents.
        for role in ["anon", "authenticated"]:
            tx.exec_driver_sql(
                f"DO $$ BEGIN CREATE ROLE {role}; EXCEPTION WHEN duplicate_object THEN NULL; END $$"
            )
        tx.exec_driver_sql("CREATE SCHEMA IF NOT EXISTS auth")
        tx.exec_driver_sql(
            "CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$"
        )
        tx.exec_driver_sql("GRANT USAGE ON SCHEMA auth TO authenticated")
    bootstrap(url)
    store = Store(url)
    alex, sam = str(uuid.uuid4()), str(uuid.uuid4())
    row = store.create(alex, PROBLEM)
    assert store.get(sam, row["id"]) is None
    assert store.save(alex, row["id"], 0, "# draft", "explanation")
    assert not store.save(alex, row["id"], 0, "# stale", "")
    interviews = InterviewStore(store.engine)
    assert interviews.start(alex, row["id"], 10, 20)
    assert interviews.start(alex, row["id"], 10, 20) is None
    with engine.begin() as tx:
        tx.exec_driver_sql("SET LOCAL ROLE authenticated")
        tx.execute(text("SELECT set_config('request.jwt.claim.sub', :owner, true)"), {"owner": sam})
        assert (
            tx.execute(text("SELECT id FROM public.attempts WHERE id = :id"), {"id": row["id"]}).all() == []
        )
        tx.execute(text("SELECT set_config('request.jwt.claim.sub', :owner, true)"), {"owner": alex})
        assert (
            tx.execute(text("SELECT id FROM public.attempts WHERE id = :id"), {"id": row["id"]}).scalar_one()
            == row["id"]
        )
        assert not tx.execute(
            text("SELECT has_table_privilege('authenticated', 'public.attempts', 'UPDATE')")
        ).scalar()
        assert not tx.execute(
            text("SELECT has_table_privilege('authenticated', 'public.draft_events', 'SELECT')")
        ).scalar()
        assert not tx.execute(
            text("SELECT has_table_privilege('authenticated', 'public.live_interviews', 'SELECT')")
        ).scalar()
    store.engine.dispose()
    engine.dispose()
