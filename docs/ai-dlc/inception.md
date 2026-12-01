# AI-DLC inception

## First unit of work

As a student preparing for a coding interview, I want to solve one Python problem while speaking through my approach, then get feedback I can trace back to my own words, code, and test results.

In Inception, review the architecture and acceptance criteria with the coding agent. During Construction, build and validate the full flow for this single problem. In Operations, deploy it and measure grading latency, job failures, duplicate results, and agreement with a set of manually scored sample attempts.

## Acceptance criteria

- A signed-in student can start an attempt for one original Python problem, talk through an approach, and run sample tests.
- The student can review and correct the transcript before submitting.
- The submission produces a saved grade with a correctness score based on hidden tests and reasoning scores based on the rubric.
- A timestamped feedback item opens the corresponding transcript segment in the saved attempt.
- A different student cannot read or modify the attempt, timeline, or grade.
- Repeating a submission request or retrying a grading job yields a single visible grade for the attempt.
- A grading failure is visible and retryable without recording the interview again.

## Decisions to validate during construction

- Put one complete attempt through real Supabase and DynamoDB integrations.
- Compare AI scores with manually graded attempts that include both correct and incorrect code.
- Select a transcription provider, grading model, and isolated runner after checking cost and latency on representative attempts.
