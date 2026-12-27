import json
from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event

from server.app import create_app
from server.auth import Auth
from server.interview_store import InterviewStore
from server.interviewer import GeminiInterviewer, InterviewProviderUnavailable
from server.problem import PROBLEM
from server.runner import RunnerUnavailable
from server.scoring_queue import ScoringQueue
from server.scoring_worker import process_one
from server.store import Store, scoring_jobs
from tests.conftest import login


class Provider(GeminiInterviewer):
    def __init__(self):
        super().__init__("secret", "gemini-4-live", "gemini-score")
        self.calls = []
        self.fail = set()
        self.evidence = 1

    def request(self, endpoint, body):
        self.calls.append((endpoint, body))
        if endpoint in self.fail:
            raise InterviewProviderUnavailable
        if endpoint == "auth_tokens":
            return {"name": "short-lived-token"}
        entries = [
            {"category": category, "score": 5, "evidence": [self.evidence], "feedback": "Clear explanation"}
            for category in ("reasoning", "edge_cases", "complexity")
        ]
        return {"candidates": [{"content": {"parts": [{"text": json.dumps({"entries": entries})}]}}]}


class Runner:
    def __init__(self):
        self.fail = False
        self.calls = []

    def run(self, code, language="python3"):
        self.calls.append((code, language))
        if self.fail:
            raise RunnerUnavailable
        return {"error": None, "results": [{"passed": True} for _ in PROBLEM["samples"]]}


@pytest.mark.parametrize("recover", [True, False])
def test_worker_checkpoints_sample_until_rubric_recovers_or_exhausts(tmp_path, recover):
    store = Store(f"sqlite:///{tmp_path / 'jobs.db'}")
    sessions = InterviewStore(store.engine)
    row = store.create("owner", PROBLEM)
    identity = sessions.start("owner", row["id"], 10, 40)
    turns = [{"ordinal": 1, "speaker": "learner", "text": "each pointer advances"}]
    assert sessions.claim("owner", row, identity, "python3", turns, 10, durable=True)
    runner, provider = Runner(), Provider()
    provider.fail.add("models/gemini-score:generateContent")
    queue = ScoringQueue(store.engine)
    assert process_one(queue, runner, provider, lambda: 10)
    assert sessions.get("owner", row["id"], identity)["status"] == "finishing"
    assert not process_one(queue, runner, provider, lambda: 11)
    if recover:
        provider.fail.clear()
    # A fresh worker sees the previously committed sample.
    assert process_one(ScoringQueue(store.engine), runner, provider, lambda: 12)
    if not recover:
        assert process_one(queue, runner, provider, lambda: 16)
        assert not process_one(queue, runner, provider, lambda: 23)
        assert process_one(queue, runner, provider, lambda: 24)
    card = json.loads(sessions.get("owner", row["id"], identity)["scorecard"])
    assert len(runner.calls) == 1
    assert card["sample"]["passed"] == len(PROBLEM["samples"])
    assert card["total"] == (100 if recover else None)
    assert not process_one(queue, runner, provider, lambda: 500)
    if not recover:
        assert sessions.latest_score("owner", row["id"])["status"] == "retryable"
        assert not sessions.retry_score("other", row["id"], identity, 501)
        assert sessions.retry_score("owner", row["id"], identity, 501)
        assert not sessions.retry_score("owner", row["id"], identity, 501)
        provider.fail.clear()
        assert process_one(queue, runner, provider, lambda: 501)
        result = sessions.latest_score("owner", row["id"])
        assert result["status"] == "complete"
        assert json.loads(result["scorecard"])["total"] == 100
        assert len(runner.calls) == 1


def test_unconfigured_provider_does_not_offer_futile_retry(tmp_path):
    store = Store(f"sqlite:///{tmp_path / 'disabled.db'}")
    sessions = InterviewStore(store.engine)
    row = store.create("owner", PROBLEM)
    identity = sessions.start("owner", row["id"], 10, 40)
    turns = [{"ordinal": 1, "speaker": "learner", "text": "a private answer"}]
    assert sessions.claim("owner", row, identity, "python3", turns, 10, durable=True)
    queue = ScoringQueue(store.engine)
    assert process_one(queue, Runner(), GeminiInterviewer(), lambda: 10)
    assert sessions.get("owner", row["id"], identity)["status"] == "complete"
    assert not sessions.retry_score("owner", row["id"], identity, 11)
    assert queue.claim(500) is None


def test_queue_insert_failure_rolls_back_finish(tmp_path):
    store = Store(f"sqlite:///{tmp_path / 'rollback.db'}")
    sessions = InterviewStore(store.engine)
    row = store.create("owner", PROBLEM)
    identity = sessions.start("owner", row["id"], 10, 40)

    @event.listens_for(store.engine, "before_cursor_execute")
    def fail_enqueue(conn, cursor, statement, parameters, context, executemany):
        if statement.startswith("INSERT INTO interview_scoring_jobs"):
            raise RuntimeError("simulated queue insert failure")

    with pytest.raises(RuntimeError, match="simulated queue insert failure"):
        sessions.claim("owner", row, identity, "python3", [], 10, durable=True)
    session = sessions.get("owner", row["id"], identity)
    assert session["status"] == "active" and session["snapshot"] is None
    with store.engine.connect() as tx:
        assert tx.execute(scoring_jobs.select()).first() is None


@pytest.fixture
def interview(tmp_path):
    store = Store(f"sqlite:///{tmp_path / 'interviews.db'}")
    provider, runner = Provider(), Runner()
    with TestClient(create_app(store, Auth(demo=True), runner, provider)) as client:
        owner = login(client)
        attempt = client.post("/api/attempts", headers=owner).json()
        path = f"/api/attempts/{attempt['id']}/interviews"
        yield client, owner, path, provider, runner


def start(client, headers, path):
    response = client.post(path, headers=headers, json={"revision": 0})
    assert response.status_code == 201, response.text
    return f"{path}/{response.json()['id']}"


def score(client, headers, path):
    response = client.post(
        f"{path}/finish",
        headers=headers,
        json={
            "revision": 0,
            "turns": [{"speaker": "learner", "text": "Each pointer moves forward."}],
        },
    )
    if response.status_code == 202:
        scorecard = client.get(path, headers=headers).json()["scorecard"]
        if scorecard is not None:
            return client.post(f"{path}/finish", headers=headers, json={"revision": 0, "turns": []})
    return response


def test_one_active_session_and_expiry_are_enforced_in_storage(tmp_path):
    store = Store(f"sqlite:///{tmp_path / 'interviews.db'}")
    owner = "owner"
    attempt_id = store.create(owner, PROBLEM)["id"]
    interviews = InterviewStore(store.engine)
    with ThreadPoolExecutor(2) as pool:
        starts = list(pool.map(lambda _: interviews.start(owner, attempt_id, 10, 20), range(2)))
    assert starts.count(None) == 1
    first = next(identity for identity in starts if identity is not None)
    assert interviews.get("other", attempt_id, first) is None
    assert interviews.start(owner, attempt_id, 20, 30)
    assert interviews.get(owner, attempt_id, first)["status"] == "expired"


def test_start_mints_one_token_with_audio_captions_and_frozen_context(interview):
    client, owner, path, provider, _ = interview
    response = client.post(path, headers=owner, json={"revision": 0})
    assert response.status_code == 201
    assert response.json()["token"] == "short-lived-token"
    assert "secret" not in response.text
    endpoint, body = provider.calls[0]
    assert endpoint == "auth_tokens" and body["uses"] == 1
    setup = body["bidiGenerateContentSetup"]
    assert setup["generationConfig"]["responseModalities"] == ["AUDIO"]
    assert setup["inputAudioTranscription"] == setup["outputAudioTranscription"] == {}
    assert "quiet_window" in setup["systemInstruction"]["parts"][0]["text"]
    assert client.get("/api/config").json()["live_interview"]


def test_only_attempt_owner_can_start_finish_or_read(interview):
    client, owner, path, _, _ = interview
    stranger = login(client, "sam@example.test")
    assert client.post(path, json={"revision": 0}).status_code == 401
    assert client.post(path, headers=stranger, json={"revision": 0}).status_code == 404
    session = start(client, owner, path)
    assert client.get(path).status_code == 401
    assert client.get(path, headers=stranger).status_code == 404
    assert score(client, stranger, session).status_code == 404
    assert client.get(session, headers=stranger).status_code == 404
    assert client.delete(session, headers=stranger).status_code == 404


def test_score_uses_saved_revision_and_replays_after_draft_edit(interview):
    client, owner, path, provider, runner = interview
    session = start(client, owner, path)
    result = score(client, owner, session)
    assert result.status_code == 200
    card = result.json()
    assert card["revision"] == 0 and card["total"] == 100
    assert card["rubric"][0]["evidence"] == [{"ordinal": 1, "text": "Each pointer moves forward."}]
    assert (
        client.put(
            path.rsplit("/", 1)[0],
            headers=owner,
            json={
                "revision": 0,
                "code": "new draft",
                "transcript": "new notes",
            },
        ).status_code
        == 200
    )
    assert score(client, owner, session).json() == card
    assert client.get(session, headers=owner).json()["scorecard"] == card
    assert client.get(path, headers=owner).json() == {"status": "complete", "scorecard": card}
    assert runner.calls == [(PROBLEM["starter"], "python3")]
    assert len(provider.calls) == 2


def test_concurrent_finish_requests_compute_only_one_scorecard(interview):
    client, owner, path, _, runner = interview
    session = start(client, owner, path)
    with ThreadPoolExecutor(2) as pool:
        responses = list(pool.map(lambda _: score(client, owner, session), range(2)))
    assert any(response.status_code == 200 for response in responses)
    assert all(response.status_code in {200, 202} for response in responses)
    final = client.get(session, headers=owner).json()
    assert final["status"] == "complete" and final["scorecard"]["total"] == 100
    assert len(runner.calls) == 1


def test_stale_finish_and_oversized_turns_are_rejected(interview):
    client, owner, path, _, _ = interview
    session = start(client, owner, path)
    assert (
        client.post(
            f"{session}/finish",
            headers=owner,
            json={
                "revision": 20,
                "turns": [],
            },
        ).status_code
        == 409
    )
    assert (
        client.post(
            f"{session}/finish",
            headers=owner,
            json={
                "revision": 0,
                "turns": [{"speaker": "learner", "text": "a" * 3001}],
            },
        ).status_code
        == 422
    )
    assert client.post(f"{session}/finish", headers=owner, content=b"x" * 180_001).status_code == 413


def test_rubric_rejects_missing_evidence_without_inventing_total(interview):
    client, owner, path, provider, _ = interview
    provider.evidence = 99
    card = score(client, owner, start(client, owner, path)).json()
    assert card["sample"] == {"passed": 3, "total": 3}
    assert all(entry["score"] is None and entry["evidence"] == [] for entry in card["rubric"])
    assert card["total"] is None


def test_correctness_and_rubric_fail_independently(interview):
    client, owner, path, provider, runner = interview
    runner.fail = True
    card = score(client, owner, start(client, owner, path)).json()
    assert card["sample"] is None and card["rubric"] and card["total"] is None
    runner.fail = False
    provider.fail.add("models/gemini-score:generateContent")
    card = score(client, owner, start(client, owner, path)).json()
    assert card["sample"] == {"passed": 3, "total": 3}
    assert card["rubric"] is None and card["total"] is None


def test_provider_failure_releases_attempt_for_retry(interview):
    client, owner, path, provider, _ = interview
    provider.fail.add("auth_tokens")
    assert client.post(path, headers=owner, json={"revision": 0}).status_code == 503
    provider.fail.clear()
    session = start(client, owner, path)
    assert client.delete(session, headers=owner).status_code == 204
    assert score(client, owner, session).status_code == 410
    assert start(client, owner, path)
