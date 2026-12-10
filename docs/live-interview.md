# Live interview setup and verification

Create a key in [Google AI Studio](https://aistudio.google.com/apikey) and save it as `GEMINI_API_KEY` in the server's secret configuration. Use the same Google project when checking which models the key can access.

Set `GEMINI_API_KEY`, `GEMINI_LIVE_MODEL`, and `GEMINI_SCORE_MODEL` in the FastAPI server environment, then restart the server. Keep the key out of the browser build and source control. Choose a Gemini Live model that supports bidirectional audio, transcription, and ephemeral tokens, and a scoring model that supports structured JSON output. Confirm both models are available with your Gemini credentials.

Live voice is available to signed-in learners on their own drafts when the server has all three settings. Use HTTPS for a deployed studio so the browser can request microphone permission. The browser sends live audio directly to Gemini using a short-lived token. The app stores transcript and scorecard evidence without storing raw audio.

## Release check

1. Use a signed-in test learner and a draft with sample tests. Run a sample first to confirm the isolated runner is available.
2. Start a live interview and grant microphone access after reading the disclosure. Answer two interviewer questions aloud in the same session. Confirm that you hear the interviewer and see captions for both speakers.
3. End the interview and confirm that the scorecard reports the saved revision, sample correctness, and rubric feedback that refers to the learner's explanation. Edit the draft afterward and confirm the saved scorecard still reflects the original revision.
4. Record the date, environment, model IDs, and outcome in the release record. Keep credentials, audio, code, and transcript content out of the record.

The repository's automated checks use provider and browser fixtures. Run `uv run pytest -q tests/test_live_interview.py`, then `npm run build` and `npm run test:e2e -- e2e/live-interview.spec.ts`. Before release, complete the spoken check with a consenting tester and the configured Gemini provider.
