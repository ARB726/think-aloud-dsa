import json
import os
import uuid
from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text

from server.app import create_app
from server.auth import Auth
from server.bootstrap import bootstrap
from server.interview_store import InterviewStore
from server.problem import PROBLEM
from server.scoring_queue import LEASE_SECONDS, ScoringQueue
from server.scoring_worker import process_one
from server.store import Store, scoring_jobs
from tests.conftest import login
from tests.test_live_interview import Provider, Runner, start

pytestmark = [
    pytest.mark.postgres,
    pytest.mark.skipif(
        not os.getenv("TEST_DATABASE_URL"), reason="Set TEST_DATABASE_URL for disposable Postgres"
    ),
]


@pytest.fixture
def postgres():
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
    yield url, engine
    engine.dispose()


def test_postgres_ownership_and_revision(postgres):
    url, engine = postgres
    store = Store(url)
    alex, sam = str(uuid.uuid4()), str(uuid.uuid4())
    row = store.create(alex, PROBLEM)
    assert store.get(sam, row["id"]) is None
    assert store.save(alex, row["id"], 0, "# draft", "explanation")
    assert not store.save(alex, row["id"], 0, "# stale", "")
    interviews = InterviewStore(store.engine)
    identity = interviews.start(alex, row["id"], 10, 20)
    assert identity
    assert interviews.start(alex, row["id"], 10, 20) is None
    assert interviews.claim(alex, row, identity, "python3", [], 10, durable=True) is None
    latest = store.get(alex, row["id"])
    assert interviews.claim(alex, latest, identity, "python3", [], 10, durable=True)
    assert interviews.claim(alex, latest, identity, "python3", [], 11, durable=True) is None
    queue = ScoringQueue(store.engine)
    with engine.begin() as competing:
        competing.execute(
            scoring_jobs.select().where(scoring_jobs.c.interview_id == identity).with_for_update()
        )
        assert queue.claim(10) is None
    first = queue.claim(10)
    assert first["snapshot"]["code"] == latest["code"]
    assert queue.checkpoint(first, 11, "sample_result", {"passed": 2, "total": 2})
    second = queue.claim(10 + LEASE_SECONDS)
    assert json.loads(second["sample_result"]) == {"passed": 2, "total": 2}
    assert not queue.checkpoint(first, 11 + LEASE_SECONDS, "rubric_result", [])
    assert not queue.publish(first, 11 + LEASE_SECONDS, {})
    assert queue.publish(second, 11 + LEASE_SECONDS, {"revision": 1})
    assert not queue.publish(second, 11 + LEASE_SECONDS, {})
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
        for role in ("anon", "authenticated"):
            assert not tx.execute(
                text("SELECT has_table_privilege(:role, 'public.interview_scoring_jobs', 'SELECT')"),
                {"role": role},
            ).scalar()
    store.engine.dispose()


def test_postgres_finish_route_recovers_without_client_retry(postgres):
    url, engine = postgres
    store = Store(url)
    runner, provider = Runner(), Provider()
    with TestClient(create_app(store, Auth(demo=True), runner, provider)) as client:
        owner = login(client)
        stranger = login(client, "sam@example.test")
        row = client.post("/api/attempts", headers=owner).json()
        path = start(client, owner, f"/api/attempts/{row['id']}/interviews")
        job = scoring_jobs.select().where(scoring_jobs.c.interview_id == path.split("/")[-1])
        payload = {"revision": 0, "turns": [{"speaker": "learner", "text": "each pointer advances"}]}
        assert client.post(path + "/finish", headers=stranger, json=payload).status_code == 404
        assert client.post(path + "/finish", headers=owner, json=payload | {"revision": 1}).status_code == 409
        with engine.connect() as tx:
            assert tx.execute(job).first() is None
        for _ in range(2):
            assert client.post(path + "/finish", headers=owner, json=payload).status_code == 202
        assert not runner.calls
        assert client.get(path, headers=owner).json() == {
            "id": path.split("/")[-1],
            "status": "finishing",
            "scorecard": None,
        }
        with engine.connect() as tx:
            now = tx.execute(job).mappings().one()["available_at"]
        queue = ScoringQueue(store.engine)
        stale = queue.claim(now)
        assert store.save(row["owner_id"], row["id"], 0, "later edit", "")
        assert process_one(queue, runner, provider, lambda: now + LEASE_SECONDS)
        assert not queue.publish(stale, now + LEASE_SECONDS, {})
        assert runner.calls == [(row["code"], "python3")]
        response = client.get(path, headers=owner).json()
        assert response["status"] == "complete" and response["scorecard"]["total"] == 100
        assert client.post(path + "/finish", headers=owner, json=payload).json() == response["scorecard"]
        assert client.get(path, headers=stranger).status_code == 404
    store.engine.dispose()


def test_partial_score_retry_is_atomic_and_owner_only(postgres):
    url, engine = postgres
    store = Store(url)
    runner, provider = Runner(), Provider()
    provider.fail.add("models/gemini-score:generateContent")
    with TestClient(create_app(store, Auth(demo=True), runner, provider)) as client:
        owner = login(client)
        stranger = login(client, "sam@example.test")
        row = client.post("/api/attempts", headers=owner).json()
        base = f"/api/attempts/{row['id']}/interviews"
        path = start(client, owner, base)
        endpoint = path + "/retry"
        assert client.post(endpoint, headers=owner).status_code == 409
        body = {"revision": 0, "turns": [{"speaker": "learner", "text": "private evidence"}]}
        assert client.post(path + "/finish", headers=owner, json=body).status_code == 202
        queue = ScoringQueue(engine)
        with engine.connect() as tx:
            now = tx.execute(scoring_jobs.select()).mappings().one()["available_at"]
        for offset in (0, 2, 6, 14):
            assert process_one(queue, runner, provider, lambda offset=offset: now + offset)
        partial = client.get(base, headers=owner).json()
        assert partial["status"] == "retryable" and partial["id"] == path.split("/")[-1]
        assert partial["scorecard"]["sample"] and partial["scorecard"]["rubric"] is None
        assert client.post(endpoint, headers=stranger).status_code == 404
        assert client.get(path, headers=stranger).status_code == 404
        with ThreadPoolExecutor(max_workers=2) as pool:
            replies = list(pool.map(lambda _: client.post(endpoint, headers=owner), range(2)))
        assert [response.status_code for response in replies] == [202, 202]
        assert client.get(path, headers=owner).json()["scorecard"] == partial["scorecard"]
        provider.fail.clear()
        assert process_one(queue, runner, provider, lambda: now + 100)
        assert not process_one(queue, runner, provider, lambda: now + 100)
        assert len(runner.calls) == 1
        assert client.get(path, headers=owner).json()["scorecard"]["total"] == 100
        assert client.post(endpoint, headers=owner).status_code == 409


def test_bootstrap_adopts_legacy_snapshot_once(postgres):
    url, engine = postgres
    store = Store(url)
    owner = str(uuid.uuid4())
    row = store.create(owner, PROBLEM)
    sessions = InterviewStore(engine)
    identity = sessions.start(owner, row["id"], 100, 130)
    old_claim, frozen = sessions.claim(owner, row, identity, "python3", [], 110)
    queue = ScoringQueue(engine)
    assert queue.claim(110) is None
    bootstrap(url)
    bootstrap(url)
    assert queue.claim(110) is None
    job = queue.claim(110 + LEASE_SECONDS)
    assert job["interview_id"] == identity and job["snapshot"] == frozen
    assert queue.publish(job, 111 + LEASE_SECONDS, {"revision": 0})
    assert not sessions.complete(identity, old_claim, {})
    assert queue.claim(111 + LEASE_SECONDS) is None
    store.engine.dispose()
