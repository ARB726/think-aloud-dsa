# AI-DLC inception

## Product intent

A student preparing for coding interviews wants to practice explaining decisions, then see which parts of the explanation helped or hurt their score. The signature loop is **solve out loud → answer an adaptive follow-up → replay grading evidence → improve on the next attempt**.

The first milestone uses one original Python problem, one accepted Gemini follow-up, and one saved grade. Follow-up milestones add failure recovery under concurrent workers and a dashboard that rolls up scores by topic and problem. See the [architecture](../architecture.md) for service and data ownership.

## Units of work

| Pull request | Scope | Acceptance gate |
| --- | --- | --- |
| 1. Interview and saved draft | Original problem, saved attempt, Python editor, sample runs, recording, and editable transcript. | A student can start, type or record, run an example, recover a draft after refresh, and continue after denied mic permission. A second student cannot access the attempt. |
| 2. Gemini follow-up and evidence replay | One context-aware question, timestamped transcript and code snapshots, and clickable review evidence. | A relevant question appears at a checkpoint. A response to an outdated code or transcript revision is suppressed. In preview, a fixture feedback link opens the exact saved evidence. PR 3 connects the real grade. |
| 3. Durable grading | Independent hidden-test and Gemini stages, worker claims and fencing, versioned rubric, and grade finalization. | Duplicate submit produces one attempt grade. A second worker recovers an expired claim. A late result is rejected. A Gemini timeout leaves the completed test result reusable. A crash after stage completion still allows finalization. |
| 4. Catalog and progress | Topic preferences, difficulty filters, finalized grades and averages, progress events, and attempt comparisons. | A multi-topic attempt counts once overall and once in each assigned topic. Duplicate events leave counts unchanged. Two attempts show per-problem average, latest, and best. Rebuilding progress reproduces the same totals. |
| 5. Evaluation and operations | Human-scored examples, staging checks, and a load and recovery benchmark. | Report observed provider results, throughput, p95 grading time, and recovery time for one worker and multiple workers. Confirm one visible grade and one progress contribution per attempt. |

The first complete demo lands when the interview, follow-up, replay, and durable grading PRs work together. Build each PR from the current main branch when its dependencies have merged. Keep code and tests reviewable with small commits and record changes to the accepted design in the same PR.

## Construction and review

| Gate | Coverage |
| --- | --- |
| Unit | Practice grade thresholds, average calculations, rubric bounds, eligible evidence references, checkpoint invalidation, retry classification, and aggregation rules. |
| Integration | Postgres migrations and ownership, DynamoDB event ordering and duplicate writes, submission idempotency, stale draft saves, concurrent worker claims, and finalizer recovery. Start two workers and terminate one after a claim. |
| Progress integration | Multiple topics, repeated solved problems, out-of-order finalization, duplicate outbox events, and reconciliation from finalized grades. |
| Browser | Use deterministic fixtures for microphone and Gemini behavior. Exercise the full interview through feedback replay and progress, including keyboard use, narrow-screen layout, denied mic permission, and refresh recovery. |
| Build | Run repository validation, all registered suites, and the production build before merging. Add each suite and its required check in the same PR as the component it covers. |

Use a feature branch per unit of work and open a PR into `main`. Include the test results and a screenshot or short recording for visible UI changes. Keep `main` protected by a required PR and passing checks, with the branch kept up to date. The starter workflow currently runs `Repository checks` and packages verified source on pushes to `main`. Add application suites as the features land.

After the first PR runs `Repository checks`, activate the checked-in `.github/main-ruleset.json` once with GitHub administrator access. Check for an existing ruleset before creating one. Run the following from the feature branch before merging:

```powershell
gh api --method POST "repos/{owner}/{repo}/rulesets" --input .github/main-ruleset.json
```

Use `gh pr checks --required` to inspect the merge gate. Keep Gemini, transcription, and cloud credentials in server-side or CI secret configuration. PR tests use deterministic provider fixtures. Run live provider checks separately in staging with synthetic attempts.

## Operations

Build once from a verified commit on `main`. Once a hosting target is selected, deploy that build to staging, run migration and smoke checks, and promote the same application artifact after verification. Track the model, prompt, and rubric versions for each release. Record the transcription provider, Gemini model, and runner choices after measuring representative attempts.

| Evidence to collect | Release or demo check |
| --- | --- |
| Grader agreement | Score a small set of synthetic interviews by hand. Compare Gemini's score differences and cited evidence before releasing a model, prompt, or rubric change. |
| Worker recovery | Stop a claimed worker during grading. Verify another worker recovers the stage, a successful stage is reused, and one grade becomes visible. Record recovery time. |
| Progress freshness | Observe final-grade-to-dashboard lag. Replay an event to check deduplication, then rebuild the projections and compare the figures. |
| Performance | Compare one worker with multiple workers on the same workload. Record attempt count, throughput, p95 completion time, and test conditions. |
| Demo | Complete one interview, replay a specific deduction, retry the problem, and show the new result in overall, topic, and problem progress. |

Use measured results in the README and portfolio. Keep the planned benchmarks separate from completed results during review.
