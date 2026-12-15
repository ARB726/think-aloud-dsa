import { useEffect, useState } from "react";
import type { GuestDraft, Problem } from "./types";

type PreviewProblem = Pick<Problem, "title" | "description" | "starter">;

export function GuestPractice({
  draft,
  onBack,
  onContinue,
}: {
  draft: GuestDraft | null;
  onBack: (draft: GuestDraft | null) => void;
  onContinue: (draft: GuestDraft) => void;
}) {
  const [problem, setProblem] = useState<PreviewProblem | null>(null);
  const [code, setCode] = useState(draft?.code ?? "");
  const [transcript, setTranscript] = useState(draft?.transcript ?? "");
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const request = new AbortController();
    setError(false);
    void (async () => {
      try {
        const response = await fetch("/api/practice-preview", {
          signal: request.signal,
        });
        if (!response.ok) throw new Error();
        const preview: PreviewProblem = await response.json();
        if (request.signal.aborted) return;
        setProblem(preview);
        setCode(draft?.code ?? preview.starter);
      } catch {
        if (!request.signal.aborted) setError(true);
      }
    })();
    return () => request.abort();
  }, [draft, retry]);

  const currentDraft = () => ({
    id: draft?.id ?? crypto.randomUUID(),
    code,
    transcript,
  });

  return (
    <main className="guest-practice">
      <button
        type="button"
        className="quiet"
        onClick={() => onBack(problem ? currentDraft() : draft)}
      >
        Back to sign in
      </button>
      {error ? (
        <div role="alert">
          <p>Could not load the practice problem.</p>
          <button type="button" onClick={() => setRetry((count) => count + 1)}>
            Try again
          </button>
        </div>
      ) : problem ? (
        <>
          <h1>{problem.title}</h1>
          <p>{problem.description}</p>
          <div className="guest-practice-fields">
            <label>
              Python code
              <textarea
                className="transcript-editor guest-code"
                value={code}
                onChange={(event) => setCode(event.target.value)}
                maxLength={30000}
                spellCheck={false}
                autoCapitalize="off"
                autoCorrect="off"
              />
            </label>
            <label>
              Your explanation
              <textarea
                className="transcript-editor"
                value={transcript}
                onChange={(event) => setTranscript(event.target.value)}
                maxLength={60000}
                placeholder="Explain how you would approach the problem."
              />
            </label>
          </div>
          <p>Sign in to save this as a new draft and run sample tests.</p>
          <button
            type="button"
            className="primary"
            onClick={() => onContinue(currentDraft())}
          >
            Continue to sign in
          </button>
        </>
      ) : (
        <p role="status">Loading practice problem…</p>
      )}
    </main>
  );
}
