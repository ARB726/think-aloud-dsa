import json
import os
import secrets
from contextlib import asynccontextmanager
from threading import BoundedSemaphore
from time import time
from typing import Literal
from uuid import UUID

import httpx
from fastapi import BackgroundTasks, Depends, FastAPI, Header, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, ValidationError
from sqlalchemy.exc import IntegrityError

from server.auth import Auth
from server.interview_store import FINISH_GRACE_SECONDS, InterviewStore
from server.interviewer import LIVE_SECONDS, GeminiInterviewer, InterviewProviderUnavailable
from server.problem import PROBLEM, PROBLEMS
from server.runner import DockerRunner, RunnerUnavailable
from server.scoring import assess_sample, build_scorecard
from server.store import Store


class Credentials(BaseModel):
    email: str = Field(default="", max_length=254)
    password: str = Field(default="", max_length=1024)
    refresh_token: str | None = Field(default=None, max_length=4096)


class DraftText(BaseModel):
    code: str = Field(max_length=30000)
    transcript: str = Field(max_length=60000)


class Draft(DraftText):
    revision: int = Field(ge=0)


class GuestDraft(DraftText):
    id: UUID


class Checkpoint(BaseModel):
    revision: int = Field(ge=0)


class InterviewTurn(BaseModel):
    speaker: Literal["learner", "interviewer"]
    text: str = Field(min_length=1, max_length=3000)


class InterviewFinish(Checkpoint):
    language: str = Field(default="python3", max_length=32)
    turns: list[InterviewTurn] = Field(max_length=80)


def create_app(store=None, auth=None, runner=None, interviewer=None):
    demo = os.getenv("DEMO_MODE") == "1"
    if (
        auth is None
        and not demo
        and not all(os.getenv(k) for k in ("SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY", "DATABASE_URL"))
    ):
        raise RuntimeError("Configure Supabase and DATABASE_URL or explicitly set DEMO_MODE=1 for local use")
    store = store or Store(os.getenv("DATABASE_URL", "sqlite:///drafts.db"))
    auth = auth or Auth(demo, os.getenv("SUPABASE_URL", ""), os.getenv("SUPABASE_PUBLISHABLE_KEY", ""))
    runner = runner or DockerRunner()
    slots = BoundedSemaphore(2)
    interviews = InterviewStore(store.engine)
    interviewer = interviewer or GeminiInterviewer.from_environment()

    @asynccontextmanager
    async def lifespan(app):
        yield
        store.engine.dispose()

    app = FastAPI(title="Think Aloud DSA", lifespan=lifespan)

    @app.middleware("http")
    async def gateway(request: Request, call_next):
        secret = os.getenv("GATEWAY_SECRET")
        if secret and not secrets.compare_digest(request.headers.get("x-gateway-secret", ""), secret):
            return JSONResponse({"detail": "Gateway authentication required"}, status_code=403)
        response = await call_next(request)
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        return response

    def owner(authorization: str = Header(default="")):
        if not authorization.startswith("Bearer "):
            raise HTTPException(401, "Sign in to continue")
        return auth.user(authorization[7:])

    def owned(attempt_id, user):
        row = store.get(user, attempt_id)
        if row is None:
            raise HTTPException(404, "Attempt not found")
        return row

    @app.get("/api/config")
    def config():
        return {
            "demo": auth.demo,
            "transcription": bool(os.getenv("SPEECH_URL")),
            "live_interview": interviewer.ready,
        }

    @app.post("/api/auth/login")
    def login(body: Credentials):
        return auth.login(body.email, body.password, body.refresh_token)

    def lookup_problem(problem_id):
        entry = PROBLEMS.get(problem_id)
        if entry is None:
            raise HTTPException(404, "Exercise not found")
        return entry

    @app.get("/api/problems")
    def problems(user=Depends(owner)):
        return [
            {
                "id": entry["id"],
                "title": entry["title"],
                "topic": "Sliding Window" if entry is PROBLEM else entry["topic"],
            }
            for entry in PROBLEMS.values()
        ]

    @app.get("/api/problem")
    def problem(problem_id: str = PROBLEM["id"], user=Depends(owner)):
        return lookup_problem(problem_id)

    @app.get("/api/practice-preview")
    def practice_preview():
        return {key: PROBLEM[key] for key in ("title", "description", "starter")}

    @app.get("/api/attempts")
    def list_attempts(user=Depends(owner)):
        return store.list(user)

    @app.post("/api/attempts", status_code=201)
    def create(draft: GuestDraft | None = None, problem_id: str = PROBLEM["id"], user=Depends(owner)):
        if draft is None:
            return store.create(user, lookup_problem(problem_id))
        attempt_id = str(draft.id)
        try:
            return store.create(
                user, PROBLEM, attempt_id=attempt_id, code=draft.code, transcript=draft.transcript
            )
        except IntegrityError:
            existing = store.get(user, attempt_id)
            if existing is None:
                raise HTTPException(409, "Could not import this practice draft") from None
            return existing

    @app.get("/api/attempts/{attempt_id}")
    def get(attempt_id: str, user=Depends(owner)):
        return owned(attempt_id, user)

    @app.put("/api/attempts/{attempt_id}")
    def save(attempt_id: str, draft: Draft, user=Depends(owner)):
        owned(attempt_id, user)
        if not store.save(user, attempt_id, draft.revision, draft.code, draft.transcript):
            raise HTTPException(
                409, "Draft changed in another tab. Your local text is preserved; copy it before reloading."
            )
        return owned(attempt_id, user)

    @app.post("/api/attempts/{attempt_id}/interviews", status_code=201)
    def start_interview(attempt_id: str, checkpoint: Checkpoint, user=Depends(owner)):
        row = owned(attempt_id, user)
        if not interviewer.ready:
            raise HTTPException(503, "Live interviews are unavailable. You can continue by typing.")
        if row["revision"] != checkpoint.revision or row["status"] != "draft":
            raise HTTPException(409, "Save the latest draft before starting an interview")
        now = int(time())
        expires_at = now + LIVE_SECONDS
        identity = interviews.start(user, attempt_id, now, expires_at)
        if identity is None:
            raise HTTPException(409, "End your active live interview before starting another")
        try:
            offer = interviewer.start(lookup_problem(row["problem_id"]), row, now, expires_at)
        except InterviewProviderUnavailable:
            interviews.cancel(user, attempt_id, identity)
            raise HTTPException(503, "Live voice could not connect. You can continue by typing.") from None
        return {**offer, "id": identity, "expires_at": expires_at}

    def score_status(session):
        result = {"status": session["status"], "scorecard": json.loads(session["scorecard"] or "null")}
        if session["status"] in {"finishing", "retryable"}:
            result["id"] = session["id"]
        return result

    @app.get("/api/attempts/{attempt_id}/interviews")
    def latest_score(attempt_id: str, user=Depends(owner)):
        owned(attempt_id, user)
        session = interviews.latest_score(user, attempt_id)
        if session is None:
            return None
        return score_status(session)

    @app.get("/api/attempts/{attempt_id}/interviews/{identity}")
    def read_interview(attempt_id: str, identity: str, user=Depends(owner)):
        session = interviews.get(user, attempt_id, identity)
        if session is None:
            raise HTTPException(404, "Interview not found")
        return score_status(session)

    @app.post("/api/attempts/{attempt_id}/interviews/{identity}/retry", status_code=202)
    def retry_scoring(attempt_id: str, identity: str, user=Depends(owner)):
        if interviews.retry_score(user, attempt_id, identity, int(time())):
            return {"status": "finishing"}
        session = interviews.get(user, attempt_id, identity)
        if session is None:
            raise HTTPException(404, "Interview not found")
        if session["status"] == "finishing" and session["scorecard"] is not None:
            return {"status": "finishing"}
        raise HTTPException(409, "This interview cannot be retried")

    @app.delete("/api/attempts/{attempt_id}/interviews/{identity}", status_code=204)
    def cancel_interview(attempt_id: str, identity: str, user=Depends(owner)):
        if interviews.get(user, attempt_id, identity) is None:
            raise HTTPException(404, "Interview not found")
        interviews.cancel(user, attempt_id, identity)

    async def interview_payload(request: Request):
        body = bytearray()
        async for chunk in request.stream():
            if len(body) + len(chunk) > 180_000:
                raise HTTPException(413, "Interview transcript is too large")
            body.extend(chunk)
        try:
            return InterviewFinish.model_validate_json(body)
        except ValidationError:
            raise HTTPException(422, "Invalid interview transcript") from None

    @app.post("/api/attempts/{attempt_id}/interviews/{identity}/finish")
    def finish_interview(
        attempt_id: str,
        identity: str,
        background: BackgroundTasks,
        response: Response,
        body=Depends(interview_payload),
        user=Depends(owner),
    ):
        row = owned(attempt_id, user)
        session = interviews.get(user, attempt_id, identity)
        if session is None:
            raise HTTPException(404, "Interview not found")
        if session["status"] == "complete":
            return json.loads(session["scorecard"])
        if session["status"] == "retryable":
            response.status_code = 202
            return {"status": session["status"]}
        if row["problem_id"] != PROBLEM["id"] and body.language != "python3":
            raise HTTPException(422, "This exercise supports Python 3 sample runs")
        if body.language not in DockerRunner.images:
            raise HTTPException(422, "No isolated runner is available for this language")
        if session["status"] == "active" and (row["revision"] != body.revision or row["status"] != "draft"):
            raise HTTPException(409, "Save the latest draft before ending the interview")
        turns = [dict(turn.model_dump(), ordinal=i) for i, turn in enumerate(body.turns, 1)]
        durable = store.engine.dialect.name == "postgresql"
        claim = interviews.claim(user, row, identity, body.language, turns, int(time()), durable=durable)
        if claim is None:
            session = interviews.get(user, attempt_id, identity)
            if session["status"] == "complete":
                return json.loads(session["scorecard"])
            if session["status"] in {"finishing", "retryable"}:
                response.status_code = 202
                return {"status": session["status"]}
            if session["status"] in {"expired", "cancelled"} or (
                session["status"] == "active" and session["expires_at"] + FINISH_GRACE_SECONDS <= int(time())
            ):
                raise HTTPException(410, "This live interview has ended")
            raise HTTPException(409, "Save the latest draft before ending the interview")
        claim_id, snapshot = claim
        if not durable:
            background.add_task(produce_scorecard, identity, claim_id, snapshot)
        response.status_code = 202
        return {"status": "finishing"}

    def produce_scorecard(identity, claim_id, snapshot):
        problem = lookup_problem(snapshot.get("problem_id", PROBLEM["id"]))
        sample = None
        if slots.acquire(blocking=False):
            try:
                sample = assess_sample(runner, snapshot, problem)
            except RunnerUnavailable:
                pass
            finally:
                slots.release()
        rubric = interviewer.assess(problem, snapshot) if interviewer.ready else None
        scorecard = build_scorecard(snapshot, sample, rubric)
        interviews.complete(identity, claim_id, scorecard)

    @app.post("/api/attempts/{attempt_id}/runs")
    def run(attempt_id: str, checkpoint: Checkpoint, user=Depends(owner)):
        row = owned(attempt_id, user)
        if row["revision"] != checkpoint.revision:
            raise HTTPException(409, "Save the latest draft before running")
        problem = lookup_problem(row["problem_id"])
        if not slots.acquire(blocking=False):
            raise HTTPException(429, "Runner busy. Try again shortly.")
        try:
            result = (
                runner.run(row["code"]) if problem is PROBLEM else runner.run(row["code"], problem=problem)
            )
        except RunnerUnavailable as exc:
            raise HTTPException(503, str(exc)) from None
        finally:
            slots.release()
        with store.engine.begin() as tx:
            evidence = store.event(
                tx,
                attempt_id,
                row["revision"],
                "sample.run",
                {"code": row["code"], "result": result, "problem_version": row["problem_version"]},
            )
        return {**result, **evidence}

    @app.post("/api/attempts/{attempt_id}/transcribe")
    async def transcribe(attempt_id: str, request: Request, user=Depends(owner)):
        owned(attempt_id, user)
        url, key = os.getenv("SPEECH_URL"), os.getenv("SPEECH_API_KEY")
        if not url or not key:
            raise HTTPException(503, "Transcription is not configured. Type your explanation below.")
        if request.headers.get("content-type", "").split(";")[0] not in (
            "audio/webm",
            "audio/mp4",
            "audio/ogg",
        ):
            raise HTTPException(415, "Unsupported recording format")
        audio = bytearray()
        async for chunk in request.stream():
            audio.extend(chunk)
            if len(audio) > 5 * 1024 * 1024:
                raise HTTPException(413, "Recording too large; use clips under one minute")
        try:
            async with httpx.AsyncClient(timeout=30) as client:
                response = await client.post(
                    url,
                    headers={"Authorization": f"Bearer {key}"},
                    files={"file": ("recording.webm", bytes(audio), request.headers["content-type"])},
                    data={"model": os.getenv("SPEECH_MODEL", "whisper-1")},
                )
            response.raise_for_status()
            text = response.json()["text"]
            if not isinstance(text, str) or len(text) > 60000:
                raise ValueError()
            return {"text": text}
        except (httpx.HTTPError, ValueError, KeyError):
            raise HTTPException(503, "Transcription failed. Continue with a typed explanation.") from None
        finally:
            audio.clear()

    if os.path.isdir("dist"):
        # API routes stay ahead of the exported frontend, including Next's /_next assets.
        app.mount("/", StaticFiles(directory="dist", html=True), name="workspace")

    return app
