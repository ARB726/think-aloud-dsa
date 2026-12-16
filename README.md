# Think Aloud DSA

Practice original Python, JavaScript, C, C++, Java, and Rust interview problems across 18 algorithm categories while explaining your reasoning. Sign in to use the practice problem picker. Each exercise and language keeps its own draft. PR 1 adds a responsive React workspace, FastAPI, saved drafts, visible sample runs in restricted Docker containers, microphone recording, and an editable transcript.

## Run locally (PowerShell)

Requires Node 22+, Python 3.12 via [uv](https://docs.astral.sh/uv/), and Docker for student code execution.

```powershell
uv sync --locked
npm ci --ignore-scripts
docker build -t think-aloud-runner:1 runner
docker build -t think-aloud-runner-javascript:1 runner/javascript
docker build -t think-aloud-runner-compiled:1 runner/compiled
$env:DEMO_MODE = '1'
uv run uvicorn server.app:create_app --factory --host 127.0.0.1 --port 8000
```

In a second terminal, run `npm run dev` and open http://127.0.0.1:5173. Local demo sign-in: `alex@example.test` or `sam@example.test`, password `practice-local`. Demo auth is explicitly enabled, uses process-local signed sessions, and is unsuitable for public hosting. Restarting the API requires signing in again; drafts remain in `drafts.db`.

Build all three runner images above when upgrading the exercise catalog. Before starting the new application against an existing Postgres database, run `uv run python -m server.bootstrap` with the configured database connection to add the draft language column. Existing drafts default to Python.

Without Docker, the editor, drafts, recording, and typed explanations work; **Run samples** reports that the isolated runner is unavailable. There is no host execution fallback. Recording needs HTTPS or localhost and permission. Without a speech provider, audio is discarded and the UI tells you to type. Cloud transcription is configured only on the server; see [.env.example](.env.example).

## Demo PR 1

1. Sign in as Alex. Read **A quiet window**. Explain why non-negative readings make a sliding window possible.
2. Edit `quiet_window` and type an explanation. Wait for **All changes saved**, then refresh. Both return, along with the same attempt ID.
3. Click **Run samples** with Docker available. Each result cites the saved code revision. Editing afterward labels the result as older code.
4. Record a short clip (up to 60 seconds), stop, and correct the transcript. Configure a speech provider for live transcription; automated tests use deterministic fixtures.
5. Deny microphone access. The page explains the denial, and the transcript remains editable and saved.
6. Copy the attempt URL. Sign in as Sam in a separate browser profile and open it: **Attempt not found**. Sam's attempt list excludes Alex's work.
7. At 390px width, switch between Problem, Python editor, and Explanation. Tab exits the code editor; Alt+Tab inserts indentation where the OS permits it.
8. Open the same attempt in two tabs. Save in one, then edit the other. A conflict preserves the second tab's text and offers a download instead of overwriting the first.

A reference solution for the demo is in [docs/pr1-review.md](docs/pr1-review.md). Cloudflare hosting and the AWS host configuration are described in [docs/deployment.md](docs/deployment.md). Deployment remains pending account configuration.

For the PostgreSQL scoring queue, separate worker startup, and restart recovery behavior, see [docs/durable-scoring.md](docs/durable-scoring.md).

## Checks

```powershell
uv run ruff check server tests runner
uv run ruff format --check server tests runner
uv run pytest -q
npm run format:check
npm run typecheck
npm run test:cloud
npm run build
npm run cloud:check
npx playwright install chromium
npm run test:e2e
uv run cfn-lint infra/aws.yaml
git diff --check
```

Set `RUN_DOCKER_TESTS=1` to execute the real Docker suite after building the image. Set `TEST_DATABASE_URL` to a **disposable** Postgres database to run ownership/RLS tests; these bootstrap test roles and schema. CI runs both suites, the production build, worker proxy tests, and browser tests. Screenshots and failure traces are uploaded as `workspace-browser-evidence`. Local browser screenshots are in `test-results/`.

If Windows denies access to pytest's shared temporary directory, use a new workspace-local directory: `uv run pytest -q -p no:cacheprovider --basetemp=.local/pytest-your-run`. Use a fresh path for each verification run; pytest owns and clears that directory.

## Foundation and next PRs

The [architecture](docs/architecture.md) and [inception brief](docs/ai-dlc/inception.md) govern the implementation. Attempts already carry immutable IDs, owners, problem/rubric versions, topic snapshots, status, and compare-and-swap revisions. Draft saves and sample runs append immutable evidence envelopes transactionally; run events retain the exact executed code and revision.

PR 1 stores evidence envelopes in a private relational table. PR 2 will introduce the DynamoDB adapter, stable retry IDs, transcript segments/corrections, Gemini checkpoints, and cited replay. No Gemini grading, submission pipeline, or progress scores are simulated here. The AWS deployment hosts the API and Docker runner; Supabase remains the identity and relational system of record.
