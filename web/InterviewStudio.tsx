"use client";

import React, { useEffect, useRef, useState } from "react";

import { LiveInterview } from "./LiveInterview";
import { StudioView } from "./StudioView";
import type {
  Attempt,
  GuestDraft,
  Problem,
  ProblemSummary,
  Run,
  Session,
} from "./types";

const guestImportKey = "practice-preview-import";

class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export default function InterviewStudio() {
  const [session, setSession] = useState<Session | null>(() =>
    JSON.parse(localStorage.getItem("session") || "null"),
  );
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const [config, setConfig] = useState({
    demo: false,
    transcription: false,
    live_interview: false,
  });
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [problem, setProblem] = useState<Problem | null>(null);
  const [catalog, setCatalog] = useState<ProblemSummary[]>([]);
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const current = useRef<Attempt | null>(null);
  const guestImport = useRef<GuestDraft | null>(null);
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
  const [liveVoice, setLiveVoice] = useState(false);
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
    if (response.status === 204) return undefined;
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
        const [problems, list]: [ProblemSummary[], Attempt[]] =
          await Promise.all([api("/problems"), api("/attempts")]);
        if (!active) return;
        const parameters = new URLSearchParams(location.search);
        const requested = parameters.get("attempt");
        const selected = parameters.get("problem");
        const language = parameters.get("language") ?? "python3";
        const pending = guestImport.current ?? readGuestImport();
        const row: Attempt = pending
          ? await api("/attempts", {
              method: "POST",
              body: JSON.stringify(pending),
            })
          : requested
            ? await api(`/attempts/${requested}`)
            : selected
              ? (list.find(
                  (attempt) =>
                    attempt.problem_id === selected &&
                    attempt.language === language,
                ) ??
                (await api(
                  `/attempts?${new URLSearchParams({ problem_id: selected, language })}`,
                  { method: "POST" },
                )))
              : list[0] || (await api("/attempts", { method: "POST" }));
        const problem: Problem = await api(
          `/problem?${new URLSearchParams({ problem_id: row.problem_id, language: row.language })}`,
        );
        if (!active) return;
        setCatalog(problems);
        setProblem(problem);
        current.current = row;
        setAttempt(row);
        history.replaceState(null, "", `?attempt=${row.id}`);
        if (pending) {
          guestImport.current = null;
          try {
            sessionStorage.removeItem(guestImportKey);
          } catch {
            // The imported draft is already saved on the server.
          }
        }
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
  function readGuestImport(): GuestDraft | null {
    try {
      return JSON.parse(sessionStorage.getItem(guestImportKey) || "null");
    } catch {
      return null;
    }
  }

  function importGuestDraft(draft: GuestDraft) {
    guestImport.current = draft;
    try {
      sessionStorage.setItem(guestImportKey, JSON.stringify(draft));
    } catch {
      // Keep the draft in memory when this tab cannot use storage.
    }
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
  async function openProblem(id: string, language: string) {
    if (
      (id === problem?.id && language === attempt?.language) ||
      busy ||
      recording ||
      transcribing ||
      liveVoice
    )
      return;
    setBusy(true);
    setError("");
    try {
      await persist();
      location.assign(`?${new URLSearchParams({ problem: id, language })}`);
    } catch (error) {
      showError(error);
      setBusy(false);
    }
  }

  async function runSamples() {
    setBusy(true);
    setError("");
    try {
      const row = await persist();
      setRun({
        ...(await api(`/attempts/${row.id}/runs`, {
          method: "POST",
          body: JSON.stringify({ revision: row.revision }),
        })),
        code: row.code,
      });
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

  function saveDraft() {
    setError("");
    void persist().catch(showError);
  }

  function downloadDraft() {
    const draft = new Blob([code + "\n\n# Explanation\n" + transcript], {
      type: "text/plain",
    });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(draft);
    link.download = "local-draft.txt";
    link.click();
    URL.revokeObjectURL(link.href);
  }

  return (
    <StudioView
      {...{
        session,
        config,
        email,
        password,
        problem,
        attempt,
        code,
        transcript,
        saved,
        error,
        busy,
        run,
        tab,
        mic,
        recording,
        transcribing,
      }}
      clipStream={recording ? stream.current : null}
      conflict={conflicted.current}
      liveVoice={liveVoice}
      liveInterview={
        attempt ? (
          <LiveInterview
            key={attempt.id}
            attemptId={attempt.id}
            canStart={config.live_interview}
            blocked={
              recording || transcribing || mic === "Requesting microphone…"
            }
            api={api}
            persist={persist}
            onVoiceUse={setLiveVoice}
          />
        ) : null
      }
      catalog={catalog}
      onOpenProblem={openProblem}
      onGuestDraft={importGuestDraft}
      onEmail={setEmail}
      onPassword={setPassword}
      onTab={setTab}
      onLogin={login}
      onSignOut={signOut}
      onEdit={edit}
      onRun={runSamples}
      onRecord={startRecording}
      onStop={() => {
        if (recorder.current?.state === "recording") recorder.current.stop();
      }}
      onSave={saveDraft}
      onDownload={downloadDraft}
      onReturnToLogin={() => {
        localStorage.removeItem("session");
        setSession(null);
        setError("");
      }}
    />
  );
}
