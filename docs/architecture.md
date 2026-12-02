# Think Aloud DSA architecture

Think Aloud DSA is an interactive mock coding interview. A student chooses a topic, solves an original Python problem while explaining their thinking, answers a targeted follow-up, and receives a grade with replayable evidence. On the next attempt, the student can compare scores and see which skill improved. The [AI-DLC inception plan](ai-dlc/inception.md) defines the delivery sequence and acceptance tests.

## Product flow

| Screen | What the student can do |
| --- | --- |
| Practice dashboard | Choose topics, filter original problems by topic and difficulty, resume an unfinished attempt, and see overall and topic grades. |
| Interview workspace | Read the problem, edit Python, run sample tests, record and correct a transcript, and answer a Gemini follow-up. |
| Grading status | Leave or refresh the page after submitting. The saved attempt shows whether grading is queued, in progress, ready, or needs a retry. |
| Evidence review | Click a rubric item and jump to the associated transcript, code revision, or sample run. See a concrete next step and start another attempt. |
| Progress detail | Drill from overall progress to a topic, a problem, and the individual attempts. Compare average, latest, and best scores where applicable. |

The desktop workspace keeps the problem, editor, and interview transcript in view, with tabs on narrow screens. Keep recording and grading state visible, label the mic and transport controls, and support keyboard navigation, visible focus, reduced motion, and text entry if the microphone is unavailable. The replay timeline synchronizes code and transcript as the student navigates between evidence. The first release replays text and code and discards app-held audio after transcription.

## Services and storage

```mermaid
flowchart TD
    Browser["React interview workspace"] --> Auth["Supabase Auth"]
    Browser --> API["FastAPI"]
    API --> SQL["Supabase Postgres"]
    API --> Timeline["DynamoDB timeline"]
    API --> Speech["Speech-to-text provider"]
    API --> Gemini["Gemini API"]
    Workers["Grading and progress workers"] --> SQL
    Workers --> Timeline
    Workers --> Gemini
    Workers --> Runner["Isolated Python runner"]
```

| Component | What it owns |
| --- | --- |
| Supabase Auth and Postgres | Identity, preferences, catalog, draft revisions, attempt ownership and status, frozen submissions, stage jobs and results, final grades, and progress summaries. |
| DynamoDB | Timestamped transcript segments and corrections, code snapshots, sample test results, and accepted interview exchanges. The attempt ID joins the timeline to Postgres. |
| FastAPI | Authenticated routes, draft concurrency, transcript ingestion, adaptive question requests, sample runs through the runner, submission, replay, and progress reads. |
| Grading and progress workers | Independently retryable grading, grade finalization, and application of completed grades to dashboard summaries. |
| Gemini API | Structured follow-up questions during the interview and structured reasoning scores after submission. |
| Speech-to-text provider and Python runner | Transcription and isolated execution of student code. These are separate boundaries with independent timeouts. |

### Postgres records

| Record group | Key decisions |
| --- | --- |
| Catalog | Version problems and rubrics. Map each problem version to one or more topics. Use stable pagination for topic and difficulty filters. Keep hidden test fixtures accessible only to the runner's grading path. |
| Profiles and drafts | Keep student topic preferences and a draft revision number. Autosaves include the expected revision. A stale revision returns a conflict and the UI preserves the local edit for recovery. |
| Attempts and submissions | Give every attempt an owner and immutable ID. The submitted record stores code, problem version, rubric and prompt versions, a snapshot of its topic IDs, and the exact timeline references used for grading. |
| Grading | Key each job and stage result by attempt ID and stage. Key final grades by attempt ID. Preserve stage status, retry count, lease information, model identifier, and evidence references. |
| Progress | Keep overall, per-topic, and per-problem summaries. Retain the finalized grades as the source of truth for rebuilding summaries. |

Student-facing Postgres data uses row-level policies. FastAPI verifies attempt ownership on every draft, interview, submission, and replay request. Students access the DynamoDB timeline through FastAPI. Provider keys, service credentials, hidden tests, and student content stay out of client bundles, Git, and application logs. The runner uses time, memory, and output limits, disabled networking, and no app credentials.

### Timeline and replay

Use `ATTEMPT#<id>` as the DynamoDB partition key and `<zero-padded elapsed milliseconds>#<event_id>` as the sort key. Use stable event IDs across retries. Store immutable events with conditional writes. Represent transcript corrections as new events referencing the original segment. Persist code snapshots at meaningful checkpoints such as a sample run, an interviewer question, and submission.

Replay opens the specific references saved with a rubric item instead of searching for similar text. Code citations include a revision and line range. Sample-run citations include the run event ID. Transcript citations include the segment ID and the accepted correction when one exists. Paginate long timelines and fetch cited items by key. Submission waits for pending timeline writes and verifies the referenced items on the base table before freezing the grading inputs.

## Adaptive Gemini interview

1. At a natural checkpoint, such as completing a sample run or requesting a follow-up, flush the current code and transcript. Capture a checkpoint ID with the draft revision and eligible transcript references.
2. FastAPI sends Gemini the problem constraints, the checkpoint code, and selected transcript text. Ask for one concise question about an edge case, a tradeoff, or complexity. Give it the visible problem and avoid private test fixtures. Treat transcript and code content as student data inside the prompt.
3. Require structured output with a question, a focus area, and the checkpoint evidence references. Validate them server-side. Verify that the attempt is editable and the checkpoint is still current. Before displaying the asynchronous response, the browser checks that the code and transcript still match the checkpoint, including edits that have yet to autosave. An updated transcript or code revision invalidates the old checkpoint.
4. Record the accepted question and spoken or typed answer on the timeline using stable event IDs. Use a single conditional acceptance slot per attempt to prevent overlapping requests from accepting multiple questions. A timeout or invalid reply leaves the student free to continue. Limit the first milestone to one accepted Gemini follow-up per attempt.

## Durable grading pipeline

```mermaid
flowchart TD
    Submit["Freeze submission"] --> Tests["Hidden-test stage"]
    Submit --> Reasoning["Gemini reasoning stage"]
    Tests --> Grade["Finalize grade"]
    Reasoning --> Grade
    Grade --> Progress["Update progress summaries"]
```

1. Submit with an idempotency key. In one Postgres transaction, freeze the inputs and create the hidden-test and reasoning jobs. Return `202 Accepted` with the attempt status URL after commit. A replay of the same payload returns the existing attempt status. A conflicting payload for a frozen attempt returns a conflict. A missing timeline reference keeps the attempt editable.
2. Workers claim eligible jobs with `FOR UPDATE SKIP LOCKED` in a short transaction. Each claim gets an expiration and a unique token. Renew leases for long work. Run provider calls and code execution outside the claim transaction. Guard all stage completion and failure writes with the current token and unexpired lease, so a worker that returns after recovery cannot overwrite the new worker.
3. Run both stages against the immutable submission. The Python runner supplies the correctness score. Gemini returns structured rubric scores and evidence references from the frozen transcript and submitted code. Validate category ranges and verify that every reference belongs to the submission and resolves to an eligible event or code line. Reuse successful stage results when another stage retries.
4. A finalizer polls for ungraded attempts with two successful stage results, so it can resume even if a stage worker exits after saving its result. To finalize, lock the attempt row and recheck both durable results. Insert one final grade, mark the attempt graded, and record a `GradeCompleted` outbox event in a single transaction. The unique grade and outbox constraints protect against concurrent finalization. The status API reads persisted state.
5. Retry transient errors with bounded backoff. Expose an explicit retry after exhaustion and reset only the failed stage. Preserve the original submission. A student can refresh or leave while grading runs.

Use Postgres as the initial job queue. Revisit separate messaging when queue age, job-claim contention, or workload isolation justify it. An SQS design would publish durable outbox events and keep idempotency at the consumer.

### Score contract

| Category | Points | Authority |
| --- | ---: | --- |
| Correctness | 40 | Isolated runner: fraction of hidden tests passed |
| Approach | 25 | Gemini rubric with evidence |
| Communication | 15 | Gemini rubric with evidence |
| Edge cases | 10 | Gemini rubric with evidence |
| Complexity | 10 | Gemini rubric with evidence |

The backend combines the validated stage scores. Speech scoring concerns the substance of the explanation. Accent, speaking speed, and pauses carry zero weight. Record missing evidence explicitly. Store the score components, rubric version, prompt version, and model identifier with the grade so later evaluations can compare grading versions. Keep historical grades stable when the rubric changes.

## Progress projections

| View | Calculation |
| --- | --- |
| Overall | Average of finalized attempt scores. Show graded-attempt count and distinct problems solved. |
| Topic | Average and rubric breakdown per assigned topic, with graded-attempt count. Use the topic snapshot saved with the submission. |
| Problem | Average, latest, and best finalized scores and grades, with attempt history. Determine latest by submission time and attempt ID so late grading cannot reorder history. |

Calculate the letter grade from the numeric result before display rounding. Use A at 90 or above, B at 80, C at 70, D at 60, and F below 60. Give empty summaries an explicit empty state. A multi-topic attempt counts once overall, once for its problem, and once per assigned topic. Drafts, pending work, and failed grading contribute no scores. A problem counts as solved when an attempt passes all hidden tests, with at most one solved count for that problem in each relevant view.

The progress worker applies a `GradeCompleted` event and records its event ID in the same transaction. Store count and score sum for averages, and use unique solved-problem keys for distinct counts. Duplicate delivery becomes a no-op. Student-facing progress may briefly trail the final grade, so show a pending refresh state when applicable.

To rebuild, pause the projector and generate replacement summaries and applied-event IDs from the same consistent snapshot of finalized grades and outbox records. Compare totals with the live projection, switch over after verification, and resume processing later events. Keep the original grades available for reconciliation.

## Evaluation and observability

- Compare Gemini scores and evidence with a small human-scored set. Keep fixed grading fixtures in PR checks and run a separate live evaluation before releasing model, prompt, or rubric changes.
- Track queue age, submission-to-grade p50 and p95, stage timeouts, recovered claims, progress lag, and stale follow-up suppressions. Record IDs and timing in logs without transcript or code contents.
- Benchmark one worker against multiple workers on the same fixture workload. Record queue size, worker count, throughput, p95 completion time, and recovery time after stopping a worker. Report measured results and the environment in which they were observed.
