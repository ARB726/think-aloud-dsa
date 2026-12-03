import os
import secrets
from contextlib import asynccontextmanager
from threading import BoundedSemaphore

import httpx
from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from server.auth import Auth
from server.problem import PROBLEM
from server.runner import DockerRunner, RunnerUnavailable
from server.store import Store


class Credentials(BaseModel):
    email: str = Field(default="", max_length=254)
    password: str = Field(default="", max_length=1024)
    refresh_token: str | None = Field(default=None, max_length=4096)


class Draft(BaseModel):
    revision: int = Field(ge=0)
    code: str = Field(max_length=30000)
    transcript: str = Field(max_length=60000)


class Checkpoint(BaseModel):
    revision: int = Field(ge=0)
    language: str = Field(default="python3", max_length=32)


def create_app(store=None, auth=None, runner=None):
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
        return {"demo": auth.demo, "transcription": bool(os.getenv("SPEECH_URL"))}

    @app.post("/api/auth/login")
    def login(body: Credentials):
        return auth.login(body.email, body.password, body.refresh_token)

    @app.get("/api/problem")
    def problem(user=Depends(owner)):
        return PROBLEM

    @app.get("/api/attempts")
    def list_attempts(user=Depends(owner)):
        return store.list(user)

    @app.post("/api/attempts", status_code=201)
    def create(user=Depends(owner)):
        return store.create(user, PROBLEM)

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

    @app.post("/api/attempts/{attempt_id}/runs")
    def run(attempt_id: str, checkpoint: Checkpoint, user=Depends(owner)):
        row = owned(attempt_id, user)
        if row["revision"] != checkpoint.revision:
            raise HTTPException(409, "Save the latest draft before running")
        if checkpoint.language not in DockerRunner.images:
            raise HTTPException(422, "No isolated runner is available for this language")
        if not slots.acquire(blocking=False):
            raise HTTPException(429, "Runner busy. Try again shortly.")
        try:
            result = (
                runner.run(row["code"])
                if checkpoint.language == "python3"
                else runner.run(row["code"], checkpoint.language)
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
                {
                    "code": row["code"],
                    "language": checkpoint.language,
                    "result": result,
                    "problem_version": row["problem_version"],
                },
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
