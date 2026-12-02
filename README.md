# Think Aloud DSA API

The [architecture](docs/architecture.md) governs this interview workspace. This branch adds authenticated, owner-checked, revisioned drafts for one original Python problem and an isolated Docker sample runner. The React workspace follows in the next PR.

## Run locally

```powershell
uv sync --locked
docker build -t think-aloud-runner:1 runner
$env:DEMO_MODE = '1'
uv run uvicorn server.app:create_app --factory --host 127.0.0.1 --port 8000
```

Local demo accounts: `alex@example.test` and `sam@example.test`, password `practice-local`. Demo mode is explicit and must never be publicly deployed. Production requires Supabase Auth and a TLS Postgres connection; see `.env.example`. Run `uv run python -m server.bootstrap` against the configured database to create tables and ownership policies transactionally.

## Verify

Run `uv run ruff check server tests runner`, `uv run ruff format --check server tests runner`, and `uv run pytest -q`. Set `TEST_DATABASE_URL` to a disposable Postgres database for real RLS verification. Set `RUN_DOCKER_TESTS=1` after building the image to run actual Python and hostile-program tests. CI supplies both services. A Windows temp ACL issue can be avoided with a fresh project-local directory: `uv run pytest -q -p no:cacheprovider --basetemp=.local/pytest-your-run`.

Every attempt route checks the verified owner. Saves use a conditional revision update; stale saves return 409. Draft saves and sample runs retain immutable evidence envelopes for the future DynamoDB/replay adapter. Code runs only in network-disabled, resource-limited Docker containers with no app mounts or credentials; no host execution fallback exists. Sample feedback is not an authoritative grading contract.
