# Architecture

A student signs in, opens a Python problem, and starts an attempt. They think out loud in the browser and can run sample tests while they work. Before submitting, they can correct transcription errors. Submission starts grading. The result shows code correctness, rubric scores, and links to the parts of the timeline that support the feedback.

```mermaid
flowchart TD
    Browser["React editor and microphone"] --> Auth["Supabase Auth"]
    Browser --> API["FastAPI"]
    API --> DB["Supabase Postgres"]
    API --> Events["DynamoDB timeline"]
    API --> Speech["Speech-to-text provider"]
    Worker["Grading worker"] --> DB
    Worker --> Events
    Worker --> Runner["Isolated Python runner"]
    Worker --> Model["LLM rubric grader"]
```

## What each component owns

| Component | Responsibility | Example read |
| --- | --- | --- |
| Supabase Auth | Student sign-in and identity | Who is making this request? |
| Supabase Postgres | Problem versions, attempt ownership and status, submitted code, hidden-test summary, final grades, and grading jobs | Show my last five grades. |
| DynamoDB | Timestamped transcript segments, corrections, and sample test runs | Open the transcript segment cited in this feedback. |
| FastAPI | Authenticated API, attempt lifecycle, timeline access, and transcription | Submit this attempt after checking ownership. |
| Grading worker | Hidden-test execution, rubric evaluation, and result persistence | Process the next ungraded submission. |

The attempt ID links Postgres and DynamoDB. In DynamoDB, use `ATTEMPT#<id>` as the partition key and a zero-padded relative timestamp plus the event ID as the sort key. The browser preserves event IDs across retries. FastAPI verifies the student's identity and attempt ownership before reading or writing the timeline. Postgres row-level security protects student-facing attempt and grade reads.

Postgres alone would cover the first milestone. DynamoDB is included to practice designing a cloud NoSQL read path around a specific query. That choice adds cross-store coordination, which makes the submission boundary important.

## From submission to grade

1. The browser waits for outstanding timeline writes to finish and sends the submitted code and IDs of the transcript segments and corrections to grade. FastAPI verifies that those events belong to the attempt and that all referenced items exist.
2. FastAPI saves the code, problem version, transcript event references, and grading job in a single Postgres transaction. The grading inputs use immutable event references, so events that arrive later cannot change the evaluation.
3. The worker claims the job and sends the submitted Python to a dedicated, isolated runner with resource limits, network disabled, and no application credentials. The runner reports hidden-test outcomes.
4. The LLM reads the rubric, code, and selected transcript. It returns structured scores and evidence references. The worker validates category limits and evidence IDs and calculates correctness directly from the test report.
5. The worker saves the grade and marks the job complete in one Postgres transaction. A unique grade per attempt protects against duplicate results when jobs retry. The UI can poll for progress and show a retryable failure if grading fails.

## Practice rubric

| Category | Points | Evidence |
| --- | ---: | --- |
| Correctness | 40 | Hidden test outcomes |
| Approach | 25 | Reasoning and fit to problem constraints |
| Communication | 15 | Clarity of the explanation and decisions |
| Edge cases | 10 | Cases discussed or exercised |
| Complexity | 10 | Time and space analysis that matches the code |

Feedback references a transcript event, a code line, or a test result. Missing spoken evidence is recorded explicitly. Accent, pauses, and speaking speed carry zero weight. Transcript text is reviewable before submission. The first milestone plans to discard audio once transcription finishes and retain the transcript for feedback replay.
