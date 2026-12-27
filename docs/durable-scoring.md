# Durable interview scoring

PostgreSQL-backed interviews use a durable scoring queue. The API freezes the interview input and queues the work atomically; one or more separate workers assess the saved snapshot. SQLite demo mode retains its existing in-process scoring behavior.

## Local setup

1. Start a disposable local PostgreSQL database and export its connection string as `DATABASE_URL`.
2. Run `uv sync --locked` from the repository root.
3. Run `uv run python -m server.bootstrap` to create the application schema and private scoring queue.
4. Start the API with `uv run uvicorn server.app:create_app --factory --host 127.0.0.1 --port 8000`.
5. In a second terminal, use the same `DATABASE_URL` and run `uv run python -m server.scoring_worker`.

When Gemini rubric assessment is enabled, configure the worker with `GEMINI_API_KEY`, `GEMINI_LIVE_MODEL`, and `GEMINI_SCORE_MODEL`. The scoring worker also needs the isolated sample runner available to the API's runner configuration. Do not place credentials in source control or pass them as command-line arguments.

## Recovery behavior

- A claimed job has a 180-second lease. If its worker stops, another worker can reclaim it after expiry without another finish request.
- The sample assessment and rubric assessment are checkpointed separately. A saved successful assessment is reused after retry or restart.
- Temporary failures get three retries after 2, 4 and 8 seconds. If they persist, the interview becomes `retryable`. Its partial scorecard remains visible and the worker stops claiming that job.
- The owner can POST to `/api/attempts/{attempt_id}/interviews/{identity}/retry` to resume the same snapshot. The worker reuses saved assessments and runs only missing work. Permanent sample errors and absent learner speech do not trigger automatic retries. SQLite demo scoring stays in process.
- A worker whose claim expired cannot checkpoint or publish. The scorecard uses the frozen interview snapshot even if the learner later edits the draft.
- A crash after an external assessment returns but before its checkpoint commits can cause that assessment to run again.

To verify recovery without real delays or provider calls, set `TEST_DATABASE_URL` to a disposable PostgreSQL database and run:

```powershell
uv run pytest -q tests/test_live_interview.py tests/test_postgres.py
```

The PostgreSQL integration tests exercise competing claims, lease reclamation, stale-write rejection, retry checkpoints, bootstrap adoption of existing finishing interviews, and scorecard replay. Tests use deterministic provider and runner fixtures.

## Hosting note

This change does not deploy or configure a hosted worker. A future cloud rollout must provision the worker as a separate process with the same PostgreSQL connection, securely supplied Gemini settings, access to the isolated runner, and startup ordering that drains old API processes before schema bootstrap and cutover. See [deployment.md](deployment.md) for the current host and rollback procedures; update that deployment procedure as part of a separately reviewed rollout.
