# Think Aloud DSA project review

Reviewed origin/main at 46992b4 (studio problem picker). This is a source review. The live revision, distribution, worker process and provider health remain unverified.

## Follow one interview

| Boundary | What crosses it | Failure and recovery |
| --- | --- | --- |
| Browser to API | web/InterviewStudio.tsx sends login and draft requests. server/auth.py uses demo credentials locally or exchanges credentials with Supabase. server/app.py resolves the bearer token and checks attempt ownership. | A provider outage can prevent login. A missing or foreign attempt returns 404. |
| Editor to storage | web/InterviewStudio.tsx keeps a tab-local draft and queues saves. server/store.py updates an owned draft at its expected revision. | A competing save invalidates that revision. Preserve the local copy and ask the learner to reconcile before replacing it. |
| Browser to voice service | server/interviewer.py obtains a short-lived offer. web/LiveInterview.tsx sends audio directly over the voice connection and captures captions. | Losing the connection can interrupt the interview. The browser holds live resources and unsent captions, so a reload cannot recreate the conversation from a saved code draft. |
| Finish to queue | server/interview_store.py freezes the saved revision, code, language and turns. PostgreSQL commits the transition and job together. SQLite uses an in-process task in server/app.py. | A failed enqueue rolls back the claim. Repeated finish requests read the existing state. SQLite recovery depends on another request after lease expiry. |
| Queue to feedback | server/scoring_queue.py leases one eligible job for 180 seconds. server/scoring_worker.py checkpoints runner and rubric output separately. server/scoring.py combines both into one scorecard. | A replacement can reclaim an expired lease. A stale worker cannot publish. A crash before checkpointing can repeat external work. This revision allows three attempts total and publishes available results. |
| Feedback to browser | web/LiveInterview.tsx checks the interview after finish and the latest score on refresh. | The two-second loop can time out before the lease expires. A learner may see a retry action even though a worker is still processing. |

## Hosting and delivery evidence

The repository documents Cloudflare Workers serving the app and forwarding API requests through a tunnel to an EC2 host. See docs/deployment.md, cloud/worker.ts and infra/aws.yaml. The template describes an artifact bucket and host. The worker forwards authorization and content type, adds a shared secret and disables API caching. The FastAPI gateway check in server/app.py depends on configuration. The bearer token identifies the learner separately.

The requested AWS and CloudFront target needs a live mapping. To confirm it, match the public hostname to the enabled distribution, inspect the default and API behaviors and their origins, match the static release to a commit, and correlate a synthetic authenticated request with the serving API revision. Verify the scoring worker independently using a test interview and job timestamps. Record the check time and revision. A distribution hostname alone cannot establish which backend produced a score.

.github/workflows/checks.yml checks the repository, Python behavior with PostgreSQL, runner isolation, template linting, the browser build, gateway and browser flows. Its dry run checks packaging. The separate worker described in docs/durable-scoring.md needs independent release and health evidence. A build can succeed while interviews remain queued.

## Priorities

| Priority and impact | Evidence and proposed action | Effort | Verification |
| --- | --- | --- | --- |
| P0 · Missing feedback | A hosted API can accept durable work while no worker consumes it. Verify worker startup and recovery before relying on live feedback. | Medium | Finish a synthetic interview, interrupt a worker after one checkpoint, then confirm one published scorecard after reclaim. |
| P0 · Private data | Review gateway configuration, demo mode, database grants in db/ownership.sql and per-owner reads. Protect saved code, transcripts and feedback from cross-user reads and caching. | Small | With two test users, check owner access, foreign denial, direct origin rejection when configured, and no shared API cache hits. |
| P1 · Code execution | server/runner.py limits memory, processes and time, disables networking and uses a read-only filesystem. Verify these controls on each release host and bound simultaneous starts. | Medium | Run the isolated runner tests on the target image, verify cleanup and exercise parallel sample requests with synthetic input. |
| P1 · Missing feedback sections | A transient failure can leave a partial result with no way to rerun just the missing work. Preserve checkpoints and offer an owner retry. | Medium | Simulate a rubric outage, restore it and confirm one sample run across recovery. |
| P1 · Confusing progress | Consolidate the two browser loops, retain partial results and stop checking on exit or a terminal response. | Small | Delay one response past the interval and confirm there is one request in flight. Navigate away and verify no further checks. |
| P2 · Release diagnosis | Associate frontend, API and worker revisions with a smoke-test result and a rollback reference. | Small | Rehearse rollback in an isolated environment and compare all three revisions. |

## Monitoring proposal for the AWS target

Collect aggregate worker and API metrics in CloudWatch. At each observation, measure the oldest due unclaimed job's wait from its availability time, separately count expired leases, and measure end-to-end scoring time from accepted finish to publication using timestamps recorded at those transitions. Retry scheduling overwrites availability, so it cannot supply the original finish time. Count successful retry scheduling, exhausted jobs and completed jobs separately. Record manual recoveries separately from automatic retries. Use environment and outcome as dimensions. Exclude tokens, submitted code, audio, captions, raw provider responses and learner identifiers.

Start with a synthetic interview to establish a baseline. Pause the test worker, observe increasing backlog age, restore it and verify the backlog drains. Simulate a provider outage and reconcile retry and failure counts against the test fixture. A three-second interval across 30 active pages averages about ten requests per second with fast replies. Check peak alignment and database load before increasing concurrency.
