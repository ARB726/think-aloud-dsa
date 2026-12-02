import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "./style.css";

type Session = { access_token: string; refresh_token: string; email: string };
type Attempt = {
  id: string;
  revision: number;
  code: string;
  transcript: string;
  updated_at: string;
};
type Problem = {
  title: string;
  topic: string;
  difficulty: string;
  description: string;
  constraints: string[];
  samples: { readings: number[]; budget: number; expected: number }[];
};
type Run = {
  revision: number;
  results: { passed: boolean; actual: unknown; expected: number }[];
  error: string | null;
};
class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

function App() {
  const [session, setSession] = useState<Session | null>(() =>
    JSON.parse(localStorage.getItem("session") || "null"),
  );
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const [config, setConfig] = useState({ demo: false, transcription: false });
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [problem, setProblem] = useState<Problem | null>(null);
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const current = useRef<Attempt | null>(null);
  const [code, setCode] = useState("");
  const [transcript, setTranscript] = useState("");
  const content = useRef({ code: "", transcript: "" });
  const [saved, setSaved] = useState("Loading draft…");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [run, setRun] = useState<Run | null>(null);
  const [tab, setTab] = useState("problem");
  const [mic, setMic] = useState("Ready to record");
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const micTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const saveQueue = useRef<Promise<unknown>>(Promise.resolve());
  const conflicted = useRef(false);
  const mounted = useRef(true);
  const recordingGeneration = useRef(0);
  const cacheKey = (id: string) => `draft:${sessionRef.current?.email}:${id}`;

  async function api(path: string, options: RequestInit = {}): Promise<any> {
    const send = () =>
      fetch(`/api${path}`, {
        ...options,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${sessionRef.current?.access_token || ""}`,
          ...options.headers,
        },
      });
    let response = await send();
    if (
      response.status === 401 &&
      sessionRef.current?.refresh_token &&
      path !== "/auth/login"
    ) {
      const refreshed = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          refresh_token: sessionRef.current.refresh_token,
        }),
      });
      if (refreshed.ok) {
        const value = await refreshed.json();
        sessionRef.current = value;
        setSession(value);
        localStorage.setItem("session", JSON.stringify(value));
        response = await send();
      }
    }
    const data = await response.json();
    if (!response.ok)
      throw new ApiError(
        response.status,
        typeof data.detail === "string"
          ? data.detail
          : "Request failed. Check your input.",
      );
    return data;
  }

  useEffect(() => {
    fetch("/api/config")
      .then((r) => r.json())
      .then(setConfig)
      .catch(() => setError("Cannot reach the interview service."));
  }, []);
  useEffect(() => {
    if (!session) return;
    let active = true;
    (async () => {
      try {
        const [p, list] = await Promise.all([
          api("/problem"),
          api("/attempts"),
        ]);
        const requested = new URLSearchParams(location.search).get("attempt");
        const row: Attempt = requested
          ? await api(`/attempts/${requested}`)
          : list[0] || (await api("/attempts", { method: "POST" }));
        if (!active) return;
        setProblem(p);
        current.current = row;
        setAttempt(row);
        history.replaceState(null, "", `?attempt=${row.id}`);
        const cached = JSON.parse(
          sessionStorage.getItem(cacheKey(row.id)) || "null",
        );
        const restored =
          cached &&
          (cached.code !== row.code || cached.transcript !== row.transcript);
        content.current = restored
          ? { code: cached.code, transcript: cached.transcript }
          : { code: row.code, transcript: row.transcript };
        conflicted.current = Boolean(
          restored && cached.revision !== row.revision,
        );
        setCode(content.current.code);
        setTranscript(content.current.transcript);
        setSaved(
          conflicted.current
            ? "Conflict · local text preserved"
            : restored
              ? "Recovered local edits · saving…"
              : "All changes saved",
        );
        if (conflicted.current)
          setError(
            "A newer draft exists. Your local text is preserved. Copy it before loading the saved version.",
          );
        else if (restored) void persist().catch(showError);
      } catch (e) {
        if (active) showError(e);
      }
    })();
    return () => {
      active = false;
    };
  }, [session?.email]);

  useEffect(() => {
    mounted.current = true;
    const warn = (event: BeforeUnloadEvent) => {
      if (
        recording ||
        transcribing ||
        (current.current &&
          (content.current.code !== current.current.code ||
            content.current.transcript !== current.current.transcript))
      ) {
        event.preventDefault();
      }
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      mounted.current = false;
      window.removeEventListener("beforeunload", warn);
    };
  }, [recording, transcribing]);
  useEffect(
    () => () => {
      recordingGeneration.current++;
      clearTimeout(micTimer.current);
      clearTimeout(saveTimer.current);
      if (recorder.current?.state === "recording") recorder.current.stop();
      stream.current?.getTracks().forEach((t) => t.stop());
    },
    [],
  );

  function showError(e: unknown) {
    setError(
      e instanceof Error
        ? e.message
        : "Something went wrong. Your text is preserved.",
    );
  }
  function edit(field: "code" | "transcript", value: string) {
    content.current = { ...content.current, [field]: value };
    if (field === "code") setCode(value);
    else setTranscript(value);
    const row = current.current;
    if (!row) return;
    try {
      sessionStorage.setItem(
        cacheKey(row.id),
        JSON.stringify({ revision: row.revision, ...content.current }),
      );
    } catch {
      setError(
        "Local recovery storage is unavailable. Keep this tab open until changes are saved.",
      );
    }
    setSaved(
      conflicted.current ? "Conflict · local text preserved" : "Saving…",
    );
    clearTimeout(saveTimer.current);
    if (!conflicted.current)
      saveTimer.current = setTimeout(() => {
        void persist().catch(showError);
      }, 600);
  }
  function persist(): Promise<Attempt> {
    clearTimeout(saveTimer.current);
    const task = saveQueue.current
      .catch(() => {})
      .then(async () => {
        const row = current.current;
        if (!row) throw new Error("No draft loaded");
        if (conflicted.current)
          throw new Error("Resolve the draft conflict before continuing.");
        const snapshot = { ...content.current };
        if (
          snapshot.code === row.code &&
          snapshot.transcript === row.transcript
        ) {
          setSaved("All changes saved");
          return row;
        }
        try {
          const updated: Attempt = await api(`/attempts/${row.id}`, {
            method: "PUT",
            body: JSON.stringify({ revision: row.revision, ...snapshot }),
          });
          current.current = updated;
          setAttempt(updated);
          const unchanged =
            content.current.code === snapshot.code &&
            content.current.transcript === snapshot.transcript;
          if (unchanged) sessionStorage.removeItem(cacheKey(row.id));
          else
            sessionStorage.setItem(
              cacheKey(row.id),
              JSON.stringify({
                revision: updated.revision,
                ...content.current,
              }),
            );
          setSaved(unchanged ? "All changes saved" : "Saving…");
          return updated;
        } catch (e) {
          if (e instanceof ApiError && e.status === 409)
            conflicted.current = true;
          setSaved(
            conflicted.current
              ? "Conflict · local text preserved"
              : "Offline · local text preserved",
          );
          throw e;
        }
      });
    saveQueue.current = task;
    return task;
  }
  async function login(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const value = await api("/auth/login", {
        method: "POST",
        body: JSON.stringify({ email, password }),
      });
      sessionRef.current = value;
      localStorage.setItem("session", JSON.stringify(value));
      setSession(value);
      setPassword("");
    } catch (e) {
      showError(e);
    } finally {
      setBusy(false);
    }
  }
  async function signOut() {
    setError("");
    try {
      await persist();
      recordingGeneration.current++;
      stream.current?.getTracks().forEach((t) => t.stop());
      localStorage.removeItem("session");
      sessionStorage.removeItem(cacheKey(current.current!.id));
      sessionRef.current = null;
      setSession(null);
      current.current = null;
      setAttempt(null);
      setRun(null);
      history.replaceState(null, "", "/");
    } catch (e) {
      showError(e);
    }
  }
  async function runSamples() {
    setBusy(true);
    setError("");
    try {
      const row = await persist();
      setRun(
        await api(`/attempts/${row.id}/runs`, {
          method: "POST",
          body: JSON.stringify({ revision: row.revision }),
        }),
      );
    } catch (e) {
      showError(e);
    } finally {
      setBusy(false);
    }
  }
  async function startRecording() {
    const generation = ++recordingGeneration.current;
    setMic("Requesting microphone…");
    try {
      if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder)
        throw new Error(
          "Recording is unavailable in this browser. Type your explanation below.",
        );
      const media = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (generation !== recordingGeneration.current || !mounted.current) {
        media.getTracks().forEach((t) => t.stop());
        return;
      }
      stream.current = media;
      const mimeType = ["audio/webm", "audio/mp4", "audio/ogg"].find((t) =>
        MediaRecorder.isTypeSupported(t),
      );
      if (!mimeType) {
        media.getTracks().forEach((t) => t.stop());
        throw new Error(
          "No supported recording format. Type your explanation below.",
        );
      }
      const rec = new MediaRecorder(media, { mimeType });
      recorder.current = rec;
      let chunks: Blob[] = [];
      let size = 0;
      rec.ondataavailable = (e) => {
        size += e.data.size;
        if (size <= 5 * 1024 * 1024) chunks.push(e.data);
        else if (rec.state === "recording") rec.stop();
      };
      rec.onerror = () => {
        setMic("Recording failed. Type your explanation below.");
        media.getTracks().forEach((t) => t.stop());
        setRecording(false);
      };
      rec.onstop = async () => {
        clearTimeout(micTimer.current);
        media.getTracks().forEach((t) => t.stop());
        setRecording(false);
        if (generation !== recordingGeneration.current || !mounted.current) {
          chunks = [];
          return;
        }
        if (size > 5 * 1024 * 1024) {
          chunks = [];
          setMic("Clip too large. Try a shorter recording or type below.");
          return;
        }
        if (!config.transcription) {
          chunks = [];
          setMic(
            "Recording finished. Transcription is not configured; type your explanation below. Audio discarded.",
          );
          return;
        }
        setMic("Transcribing…");
        setTranscribing(true);
        try {
          const blob = new Blob(chunks, { type: mimeType });
          chunks = [];
          const result = await api(
            `/attempts/${current.current!.id}/transcribe`,
            {
              method: "POST",
              headers: { "Content-Type": mimeType },
              body: blob,
            },
          );
          if (generation === recordingGeneration.current) {
            edit(
              "transcript",
              [content.current.transcript, result.text]
                .filter(Boolean)
                .join("\n"),
            );
            setMic("Transcript ready to edit · audio discarded");
          }
        } catch (e) {
          setMic(
            e instanceof Error
              ? e.message
              : "Transcription failed. Type below.",
          );
        } finally {
          setTranscribing(false);
        }
      };
      rec.start(1000);
      setRecording(true);
      setMic("Recording · maximum 60 seconds");
      micTimer.current = setTimeout(() => {
        if (rec.state === "recording") rec.stop();
      }, 60000);
    } catch (e) {
      stream.current?.getTracks().forEach((t) => t.stop());
      setMic(
        e instanceof DOMException && e.name === "NotAllowedError"
          ? "Microphone denied. You can type your explanation below."
          : e instanceof Error
            ? e.message
            : "Microphone unavailable. Type below.",
      );
    }
  }

  if (!session)
    return (
      <main className="login-shell">
        <div className="login-story">
          <a className="brand" href="/">
            ◒ think aloud<span>DSA</span>
          </a>
          <div>
            <p className="eyebrow">YOUR THINKING IS THE WORK</p>
            <h1>
              Good code starts
              <br />
              with a clear thought.
            </h1>
            <p>
              A quiet space to practice Python, talk through decisions, and
              build your interview confidence.
            </p>
            <div className="story-line">
              Read the problem. Find your approach. Think out loud.
            </div>
          </div>
          <small>One problem. Room to think.</small>
        </div>
        <section className="login-card">
          <p className="eyebrow">INTERVIEW STUDIO</p>
          <h2>Welcome back.</h2>
          <p>Sign in to start or resume your saved practice.</p>
          <form onSubmit={login}>
            <label>
              Email
              <input
                autoComplete="username"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </label>
            <label>
              Password
              <input
                autoComplete="current-password"
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
            <button className="primary" disabled={busy}>
              {busy ? "Signing in…" : "Sign in"}
            </button>
          </form>
          {config.demo && (
            <aside className="demo">
              <strong>Local practice mode</strong>
              <p>
                Use alex@example.test or sam@example.test
                <br />
                Password: practice-local
              </p>
              <p>Demo accounts only. No cloud identity connected.</p>
            </aside>
          )}
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
        </section>
      </main>
    );

  return (
    <div className="app-shell">
      <header>
        <a className="brand" href="/">
          ◒ think aloud<span>DSA</span>
        </a>
        <div className="header-right">
          <span className="account">{session.email}</span>
          <button
            className="quiet"
            disabled={recording || transcribing}
            onClick={signOut}
          >
            Sign out
          </button>
        </div>
      </header>
      <div className="workspace-heading">
        <div>
          <p className="eyebrow">PRACTICE / INTERVIEW WORKSPACE</p>
          <h1>Make your thinking visible.</h1>
          <p>Work at your own pace. Explain the decisions behind your code.</p>
        </div>
        <div className="save-state" role="status">
          <span
            className={
              saved === "All changes saved" ? "saved-dot" : "pending-dot"
            }
          />
          {saved}
        </div>
      </div>
      {config.demo && (
        <div className="mode-banner">
          LOCAL PRACTICE{" "}
          <span>
            Drafts are saved on this server. Cloud sign-in and transcription
            require configuration.
          </span>
        </div>
      )}
      {error && (
        <div className="error-bar" role="alert">
          {error}{" "}
          <button
            onClick={() => {
              setError("");
              void persist().catch(showError);
            }}
          >
            Retry save
          </button>
          {conflicted.current && (
            <button
              onClick={() => {
                const blob = new Blob(
                  [code + "\n\n# Explanation\n" + transcript],
                  { type: "text/plain" },
                );
                const a = document.createElement("a");
                a.href = URL.createObjectURL(blob);
                a.download = "local-draft.txt";
                a.click();
                URL.revokeObjectURL(a.href);
              }}
            >
              Download local text
            </button>
          )}
        </div>
      )}
      {!problem || !attempt ? (
        <main className="loading">
          <h2>{error ? "Workspace unavailable" : "Opening your workspace…"}</h2>
          {error && (
            <button
              onClick={() => {
                localStorage.removeItem("session");
                setSession(null);
              }}
            >
              Return to sign in
            </button>
          )}
        </main>
      ) : (
        <>
          <nav className="mobile-tabs" aria-label="Workspace panels">
            {["problem", "code", "explanation"].map((t) => (
              <button
                key={t}
                aria-pressed={tab === t}
                onClick={() => setTab(t)}
              >
                {t === "code"
                  ? "Python editor"
                  : t[0].toUpperCase() + t.slice(1)}
              </button>
            ))}
          </nav>
          <main className="workspace">
            <section
              className={`panel problem-panel ${tab === "problem" ? "active" : ""}`}
              aria-label="Problem"
            >
              <div className="panel-title">
                <h2>The problem</h2>
                <span>01 / 01</span>
              </div>
              <div className="problem-body">
                <div className="tags">
                  <span>{problem.difficulty}</span>
                  <span>{problem.topic}</span>
                  <span>Original problem</span>
                </div>
                <h2>{problem.title}</h2>
                <p>{problem.description}</p>
                <h3>Your function</h3>
                <code className="signature">
                  quiet_window(readings, budget) → int
                </code>
                <h3>Examples</h3>
                {problem.samples.map((s, i) => (
                  <div className="example" key={i}>
                    <strong>Example {i + 1}</strong>
                    <code>
                      readings = {JSON.stringify(s.readings)}
                      <br />
                      budget = {s.budget}
                      <br />
                      <span>Output: {s.expected}</span>
                    </code>
                    {i === 0 && (
                      <p>
                        The window [3, 1, 1] has total noise 5 and length 3.
                      </p>
                    )}
                  </div>
                ))}
                <h3>Constraints</h3>
                <ul>
                  {problem.constraints.map((c) => (
                    <li key={c}>{c}</li>
                  ))}
                </ul>
                <div className="prompt-note">
                  Talk it through: what changes when a reading is zero?
                </div>
              </div>
            </section>
            <section
              className={`panel editor-panel ${tab === "code" ? "active" : ""}`}
              aria-label="Python editor"
            >
              <div className="panel-title">
                <h2>Solution.py</h2>
                <span className="language">Python 3.12</span>
              </div>
              <div className="editor-wrap">
                <div className="line-numbers" aria-hidden="true">
                  {code.split("\n").map((_, i) => (
                    <div key={i}>{i + 1}</div>
                  ))}
                </div>
                <textarea
                  aria-label="Python code"
                  className="code-editor"
                  value={code}
                  maxLength={30000}
                  spellCheck={false}
                  autoCapitalize="off"
                  autoCorrect="off"
                  onChange={(e) => edit("code", e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Tab" && !e.shiftKey && e.altKey) {
                      e.preventDefault();
                      const el = e.currentTarget;
                      const pos = el.selectionStart;
                      edit(
                        "code",
                        code.slice(0, pos) +
                          "    " +
                          code.slice(el.selectionEnd),
                      );
                      requestAnimationFrame(() => {
                        el.selectionStart = el.selectionEnd = pos + 4;
                      });
                    }
                  }}
                />
              </div>
              <div className="editor-toolbar">
                <span>Alt + Tab to indent · Tab to navigate</span>
                <button
                  className="primary"
                  onClick={runSamples}
                  disabled={busy}
                >
                  {busy ? "Running…" : "Run samples"}
                </button>
              </div>
              <div className="results" aria-live="polite">
                <div className="results-heading">
                  <h3>Sample results</h3>
                  <span>
                    {run
                      ? `Revision ${run.revision}${run.revision !== attempt.revision || code !== attempt.code ? " · code has changed" : ""}`
                      : "Ready when you are"}
                  </span>
                </div>
                {run ? (
                  <>
                    <div className="test-chips">
                      {run.results.map((r, i) => (
                        <span key={i} className={r.passed ? "pass" : "fail"}>
                          Sample {i + 1} ·{" "}
                          {r.passed
                            ? "Passed"
                            : `Expected ${r.expected}, got ${String(r.actual)}`}
                        </span>
                      ))}
                    </div>
                    {run.error && <p className="error">{run.error}</p>}
                  </>
                ) : (
                  <p>
                    Run the visible examples to check your approach.
                    <br />
                    Your code runs in an isolated Python environment.
                  </p>
                )}
              </div>
            </section>
            <section
              className={`panel transcript-panel ${tab === "explanation" ? "active" : ""}`}
              aria-label="Explanation"
            >
              <div className="panel-title">
                <h2>Think out loud</h2>
                <span>YOUR EXPLANATION</span>
              </div>
              <div className="transcript-body">
                <div className="mic-symbol" aria-hidden="true">
                  {recording ? "●" : "◉"}
                </div>
                <h3>
                  {recording ? "You’re recording." : "Give your ideas a voice."}
                </h3>
                <p>
                  Explain your approach, tradeoffs, and edge cases. Record a
                  short clip or type directly.
                </p>
                <button
                  className={recording ? "record stop" : "record"}
                  disabled={transcribing || mic === "Requesting microphone…"}
                  onClick={() =>
                    recording ? recorder.current?.stop() : void startRecording()
                  }
                >
                  {recording
                    ? "Stop recording"
                    : transcribing
                      ? "Transcribing…"
                      : "Start recording"}
                </button>
                <p className="mic-status" role="status">
                  {mic}
                </p>
                <label className="transcript-label" htmlFor="transcript">
                  Editable transcript <span>Autosaved</span>
                </label>
                <textarea
                  id="transcript"
                  className="transcript-editor"
                  placeholder="I’ll start by looking at what makes a window valid…"
                  value={transcript}
                  maxLength={60000}
                  onChange={(e) => edit("transcript", e.target.value)}
                />
                <p className="privacy-note">
                  Your explanation is yours to edit. Audio is discarded after
                  transcription. Speaking style is never scored.
                </p>
              </div>
              <div className="next-note">
                <span>COMING NEXT</span>
                <strong>A question that follows your thinking.</strong>
                <p>
                  Adaptive follow-up and evidence review arrive in the next
                  milestone.
                </p>
              </div>
            </section>
          </main>
          <footer>
            <span>Stay curious. Say the quiet part out loud.</span>
            <span>
              Draft {attempt.id.slice(0, 8)} · Revision {attempt.revision}
            </span>
          </footer>
        </>
      )}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
