from concurrent.futures import ThreadPoolExecutor

import httpx
import pytest

from server.auth import Auth
from server.runner import DockerRunner, RunnerUnavailable, RunOutput
from server.store import Store
from runner.compiled.catalog_abi import COMPILED_LANGUAGES
from runner.compiled.harness import build
from server.problem import PROBLEM, PROBLEMS, problem_for_language
from tests.conftest import login


def test_auth_and_full_draft_recovery(client):
    assert client.get("/api/attempts").status_code == 401
    assert (
        client.post("/api/auth/login", json={"email": "alex@example.test", "password": "wrong"}).status_code
        == 401
    )
    owner = login(client)
    row = client.post("/api/attempts", headers=owner).json()
    path = "/api/attempts/" + row["id"]
    body = {
        "revision": 0,
        "code": "def quiet_window(readings, budget):\n    return 3",
        "transcript": "Use two pointers.",
    }
    saved = client.put(path, headers=owner, json=body)
    assert saved.status_code == 200
    assert saved.json()["revision"] == 1
    recovered = client.get(path, headers=owner).json()
    assert recovered["code"] == body["code"] and recovered["transcript"] == body["transcript"]
    assert client.put(path, headers=owner, json=body).status_code == 409
    assert client.get(path, headers=owner).json() == recovered
    result = client.post(path + "/runs", headers=owner, json={"revision": 1}).json()
    assert result["revision"] == 1 and result["partition_key"] == "ATTEMPT#" + row["id"]
    assert client.post(path + "/runs", headers=owner, json={"revision": 0}).status_code == 409


def test_pattern_catalog_binds_attempt_and_runner_to_selected_exercise(client, monkeypatch):
    owner = login(client)
    catalog = client.get("/api/problems", headers=owner).json()
    topics = {entry["topic"].lower() for entry in catalog}
    assert len(catalog) == 36 and len(topics) == 18
    assert all(sum(entry["topic"].lower() == topic for entry in catalog) >= 2 for topic in topics)
    problem = client.get("/api/problem?problem_id=repeat-parcels", headers=owner).json()
    assert problem["samples"][0]["args"] == [["a", "a", "b", "b", "b"]]
    attempt = client.post("/api/attempts?problem_id=repeat-parcels", headers=owner).json()
    assert attempt["problem_id"] == problem["id"] and attempt["code"] == problem["starter"]

    def run(self, code, *, problem):
        assert problem["id"] == "repeat-parcels"
        assert code == attempt["code"]
        return {"results": [], "error": None}

    monkeypatch.setattr("tests.conftest.FixtureRunner.run", run)
    url = f"/api/attempts/{attempt['id']}/runs"
    assert client.post(url, headers=owner, json={"revision": 0}).status_code == 200
    assert client.post("/api/attempts?problem_id=unknown", headers=owner).status_code == 404


@pytest.mark.parametrize("language", ["javascript", "c", "cpp", "java", "rust"])
def test_language_is_saved_with_the_attempt_and_used_for_runs(client, monkeypatch, language):
    owner = login(client)
    query = f"?problem_id=repeat-parcels&language={language}"
    attempt = client.post("/api/attempts" + query, headers=owner).json()
    assert attempt["language"] == language
    assert "solve(" in attempt["code"]
    assert client.get("/api/problem" + query, headers=owner).json()["starter"] == attempt["code"]
    assert client.get("/api/attempts/" + attempt["id"], headers=owner).json() == attempt

    def run(self, code, requested_language, *, problem):
        assert requested_language == language and code == attempt["code"]
        assert problem["id"] == attempt["problem_id"]
        return {"results": [], "error": None}

    monkeypatch.setattr("tests.conftest.FixtureRunner.run", run)
    assert (
        client.post(f"/api/attempts/{attempt['id']}/runs", headers=owner, json={"revision": 0}).status_code
        == 200
    )


@pytest.mark.parametrize("language", COMPILED_LANGUAGES)
def test_native_sample_source_can_be_generated_for_the_entire_catalog(language):
    for problem in PROBLEMS.values():
        localized = problem_for_language(problem, language)
        _, source, compile_command, executable = build(language, localized["starter"], problem["samples"])
        assert localized["starter"] in source
        assert compile_command and executable


def test_guest_import_is_owned_and_idempotent(client):
    preview = client.get("/api/practice-preview")
    assert preview.status_code == 200
    assert preview.json() == {key: PROBLEM[key] for key in ("title", "description", "starter")}
    draft = {
        "id": "156ae1b9-45e2-4dcf-b71f-3ecd84cfd959",
        "code": "# My guest code",
        "transcript": "Use a window.",
    }
    assert client.post("/api/attempts", json=draft).status_code == 401
    owner, stranger = login(client), login(client, "sam@example.test")
    original = client.post("/api/attempts", headers=owner, json=draft)
    assert original.status_code == 201
    assert {key: original.json()[key] for key in draft} == draft
    assert client.post("/api/attempts", headers=owner, json=draft).json() == original.json()
    assert client.post("/api/attempts", headers=stranger, json=draft).status_code == 409
    assert len(client.get("/api/attempts", headers=owner).json()) == 1
    assert client.get("/api/attempts", headers=stranger).json() == []


def test_second_student_cannot_read_change_run_or_transcribe(client):
    alex, sam = login(client), login(client, "sam@example.test")
    row = client.post("/api/attempts", headers=alex).json()
    path = "/api/attempts/" + row["id"]
    assert client.get("/api/attempts", headers=sam).json() == []
    for method, suffix, body in [
        ("GET", "", None),
        ("PUT", "", {"revision": 0, "code": "stolen", "transcript": ""}),
        ("POST", "/runs", {"revision": 0}),
        ("POST", "/transcribe", None),
    ]:
        result = client.request(method, path + suffix, headers=sam, json=body)
        assert result.status_code == 404
    assert client.get(path, headers=alex).json()["revision"] == 0


def test_only_one_concurrent_save_wins(client):
    owner = login(client)
    path = "/api/attempts/" + client.post("/api/attempts", headers=owner).json()["id"]

    def save(number):
        return client.put(
            path, headers=owner, json={"revision": 0, "code": str(number), "transcript": ""}
        ).status_code

    with ThreadPoolExecutor(max_workers=2) as executor:
        assert sorted(executor.map(save, [1, 2])) == [200, 409]


def test_no_speech_provider_preserves_typed_draft(client, monkeypatch):
    monkeypatch.delenv("SPEECH_URL", raising=False)
    owner = login(client)
    path = "/api/attempts/" + client.post("/api/attempts", headers=owner).json()["id"]
    assert client.post(path + "/transcribe", headers=owner, content=b"audio").status_code == 503
    assert (
        client.put(
            path, headers=owner, json={"revision": 0, "code": "# code", "transcript": "Typed instead"}
        ).status_code
        == 200
    )


def test_supabase_auth_checks_remote_identity_and_never_trusts_body(monkeypatch):
    def get(url, headers, timeout):
        assert url == "https://project.supabase.co/auth/v1/user"
        assert headers["Authorization"] == "Bearer token"
        return httpx.Response(200, json={"id": "verified-user"})

    monkeypatch.setattr(httpx, "get", get)
    assert Auth(url="https://project.supabase.co", key="public-key").user("token") == "verified-user"


def test_docker_configuration_and_timeout_cleanup(monkeypatch):
    calls = []

    def call(command, **kwargs):
        calls.append(command)
        if "run" in command:
            assert "--network=none" in command and "--read-only" in command
            assert "--cap-drop=ALL" in command and "--pids-limit=16" in command
            assert "--user=65534:65534" in command and "--memory=96m" in command
            assert not any("SECRET" in value or value == "-v" for value in command)
            import subprocess

            raise subprocess.TimeoutExpired(command, 8)

    monkeypatch.setattr("server.runner.subprocess.run", call)
    monkeypatch.setattr("server.runner.subprocess.Popen", call)
    with pytest.raises(RunnerUnavailable, match="timed out"):
        DockerRunner().run("while True: pass")
    assert calls[-1][:3] == ["docker", "rm", "-f"]


def test_invalid_and_oversized_drafts(client):
    owner = login(client)
    path = "/api/attempts/" + client.post("/api/attempts", headers=owner).json()["id"]
    assert (
        client.put(path, headers=owner, json={"revision": -1, "code": "", "transcript": ""}).status_code
        == 422
    )


def test_draft_survives_database_reopen(tmp_path):
    url = f"sqlite:///{tmp_path / 'persistent.db'}"
    first = Store(url)
    row = first.create("student", PROBLEM)
    assert first.save("student", row["id"], 0, "# persisted", "persisted explanation")
    first.engine.dispose()
    second = Store(url)
    assert second.get("student", row["id"])["transcript"] == "persisted explanation"
    second.engine.dispose()


def test_oversized_code_rejected(client):
    owner = login(client)
    path = "/api/attempts/" + client.post("/api/attempts", headers=owner).json()["id"]
    assert (
        client.put(
            path, headers=owner, json={"revision": 0, "code": "x" * 30001, "transcript": ""}
        ).status_code
        == 422
    )


def test_transcription_provider_success_failure_and_size_limit(client, monkeypatch):
    monkeypatch.setenv("SPEECH_URL", "https://speech.example/transcriptions")
    monkeypatch.setenv("SPEECH_API_KEY", "server-only")
    owner = login(client)
    path = "/api/attempts/" + client.post("/api/attempts", headers=owner).json()["id"] + "/transcribe"

    class Provider:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            pass

        async def post(self, url, **kwargs):
            assert url == "https://speech.example/transcriptions"
            assert kwargs["headers"]["Authorization"] == "Bearer server-only"
            assert kwargs["files"]["file"][1] == b"clip"
            return httpx.Response(200, json={"text": "A sliding window."}, request=httpx.Request("POST", url))

    monkeypatch.setattr("server.app.httpx.AsyncClient", lambda **kwargs: Provider())
    headers = {**owner, "Content-Type": "audio/webm"}
    assert client.post(path, headers=headers, content=b"clip").json() == {"text": "A sliding window."}
    assert client.post(path, headers=headers, content=b"x" * (5 * 1024 * 1024 + 1)).status_code == 413
    assert (
        client.post(path, headers={**owner, "Content-Type": "application/json"}, content=b"clip").status_code
        == 415
    )

    async def failure(*args, **kwargs):
        raise httpx.TimeoutException("timeout")

    monkeypatch.setattr(Provider, "post", failure)
    assert client.post(path, headers=headers, content=b"clip").status_code == 503


def test_gateway_secret_and_no_store(client, monkeypatch):
    monkeypatch.setenv("GATEWAY_SECRET", "origin-secret")
    assert client.get("/api/config").status_code == 403
    response = client.get("/api/config", headers={"x-gateway-secret": "origin-secret"})
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"


def test_untrusted_runner_output_cannot_break_the_response_contract():
    from pydantic import ValidationError

    for payload in [
        "[]",
        '{"results":"bad","error":null}',
        '{"results":[{"passed":"yes","actual":1,"expected":1}],"error":null}',
    ]:
        with pytest.raises(ValidationError):
            RunOutput.model_validate_json(payload)
