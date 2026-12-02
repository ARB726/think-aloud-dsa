# PR 1 review notes

## Delivered behavior

- Sign-in uses Supabase email/password in configured mode. FastAPI validates each bearer token through Supabase's `/auth/v1/user`; identity never comes from an attempt request body. Refresh tokens are rotated through the login proxy when needed.
- Explicit local demo mode supports two fixture students. It never activates as a fallback for broken cloud configuration.
- Every attempt read, draft mutation, sample run, and transcription request checks the authenticated owner. Unknown and foreign IDs both return 404. Postgres RLS permits students to read their own attempts; all writes and event reads are API-only.
- A conditional update of `(id, owner_id, revision, status)` permits only one concurrent save. Conflicts preserve local text. Session storage recovers unsaved text after refresh; sign-out first flushes the draft. Offline errors provide an explicit retry.
- Each saved draft and sample run appends an immutable event. A run stores its exact code revision, problem version, result, event ID, attempt partition, and sortable elapsed time.
- Recording requests permission only on click, stops every media track, caps clips at one minute / 5 MiB, and sends audio to a server-configured transcription endpoint. The server retains no audio record. Typed text remains available during denial, unsupported recording, or provider failure.

## Reference solution

```python
def quiet_window(readings: list[int], budget: int) -> int:
    left = total = best = 0
    for right, value in enumerate(readings):
        total += value
        while total > budget:
            total -= readings[left]
            left += 1
        best = max(best, right - left + 1)
    return best
```

All readings are non-negative. Extending the right edge cannot lower the sum; moving the left edge cannot raise it. Both pointers advance at most `n` times, so time is O(n) and extra space O(1). Zero readings and an empty list are intentional examples.

## Execution boundary

Student code is sent over stdin to a newly created Docker container, never evaluated in FastAPI or the host Python. Containers run as an unprivileged UID, with no networking, a read-only root, no capabilities, no application mounts or environment, a small tmpfs, 96 MiB container memory, an 80 MiB address-space limit, a two-second CPU limit, an eight-second wall limit, 16 processes, limited files, and capped output. Cleanup runs on success, timeout, and failure. The API limits concurrent runs to two per process.

Sample tests are visible practice feedback, not a secure grading contract: the harness and student code share the disposable container process. PR 3 must use a trusted external grader when correctness becomes authoritative. The Docker daemon is privileged on its host; deploy this API/runner on a dedicated instance, keep Docker patched, and consider stronger per-run VM isolation before opening arbitrary public workloads.

## Verification and limits

Local verification: 12 backend tests, six production-build browser tests, and four Cloudflare proxy tests pass. Ruff, Prettier, TypeScript, the production build, the Worker dry-run bundle, CloudFormation lint, and npm audit (zero advisories) pass. Eight Docker tests and one Postgres test are skipped locally because their services are unavailable. CI registers both integrations as required checks; it has not run while pushing is on hold.

The screenshots below use deterministic sample-run and transcription fixtures, not live provider or Docker results.

![Desktop interview workspace](media/workspace-desktop.png)

![Mobile explanation panel](media/workspace-mobile.png)

See README for executable checks. Browser tests use deterministic sample-run and transcription responses; the Docker suite separately executes real Python, timeouts, memory/output limits, forbidden writes, network attempts, and missing credentials. The Postgres suite separately checks real role-based visibility and stale revisions.

Live Supabase, speech, Cloudflare, and AWS smoke tests require configured accounts. On the current workstation Docker and Postgres are unavailable; those integration suites are registered in CI and skipped locally. GitHub CI executes the real Docker and Postgres checks before integration. No benchmark, live-provider success, deployment success, or grading capability is claimed.

