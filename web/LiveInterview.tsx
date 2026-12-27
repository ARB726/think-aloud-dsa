"use client";

import { SlidingNumber } from "@animate-ui/react/primitives/texts/sliding-number";

import { MicrophoneWaveform } from "./MicrophoneWaveform";

import { useEffect, useRef, useState } from "react";
import type { Attempt } from "./types";

type Turn = { speaker: "learner" | "interviewer"; text: string };
type Offer = { id: string; token: string; setup: object; expires_at: number };
type Scorecard = {
  revision: number;
  sample: { passed: number; total: number } | null;
  rubric:
    | {
        category: "reasoning" | "edge_cases" | "complexity";
        score: number | null;
        evidence: { ordinal: number; text: string }[];
        feedback: string;
      }[]
    | null;
  total: number | null;
};
type ScoreStatus = {
  status: "finishing" | "complete" | "retryable";
  scorecard: Scorecard | null;
  id?: string;
};

type LiveMessage = {
  setupComplete?: object;
  goAway?: object;
  serverContent?: {
    inputTranscription?: { text?: string };
    outputTranscription?: { text?: string };
    modelTurn?: {
      parts?: { inlineData?: { data?: string; mimeType?: string } }[];
    };
    interrupted?: boolean;
    turnComplete?: boolean;
  };
};
type SessionResources = {
  audio: AudioContext;
  stream?: MediaStream;
  socket?: WebSocket;
  processor?: AudioWorkletNode;
  timeout?: ReturnType<typeof setTimeout>;
  stopping?: () => void;
  sources: Set<AudioBufferSourceNode>;
  playbackAt: number;
};
type Props = {
  attemptId: string;
  blocked: boolean;
  canStart: boolean;
  persist: () => Promise<Attempt>;
  api: (path: string, options?: RequestInit) => Promise<any>;
  onVoiceUse: (active: boolean) => void;
};

const names = {
  reasoning: "Reasoning",
  edge_cases: "Edge cases",
  complexity: "Complexity",
};
const endpoint =
  "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained";

function stopAudio(resources: SessionResources) {
  clearTimeout(resources.timeout);
  resources.stream?.getTracks().forEach((track) => track.stop());
  resources.processor?.disconnect();
  resources.socket?.close();
  if (resources.audio.state !== "closed")
    void resources.audio.close().catch(() => {});
}

function playAudio(
  resources: SessionResources,
  encoded: string,
  mimeType: string,
) {
  const sampleRate = Number(/rate=(\d+)/.exec(mimeType)?.[1] ?? 24000);
  if (sampleRate < 8000 || sampleRate > 48000 || encoded.length > 1_000_000)
    return;
  const binary = atob(encoded);
  const sampleCount = Math.floor(binary.length / 2);
  if (!sampleCount || resources.playbackAt > resources.audio.currentTime + 25)
    return;
  const buffer = resources.audio.createBuffer(1, sampleCount, sampleRate);
  const samples = buffer.getChannelData(0);
  for (let i = 0; i < sampleCount; i++) {
    const unsigned =
      binary.charCodeAt(2 * i) | (binary.charCodeAt(2 * i + 1) << 8);
    samples[i] = (unsigned >= 32768 ? unsigned - 65536 : unsigned) / 32768;
  }
  const source = resources.audio.createBufferSource();
  source.buffer = buffer;
  source.connect(resources.audio.destination);
  resources.sources.add(source);
  source.onended = () => resources.sources.delete(source);
  const start = Math.max(
    resources.playbackAt,
    resources.audio.currentTime + 0.02,
  );
  source.start(start);
  resources.playbackAt = start + buffer.duration;
}

export function LiveInterview({
  attemptId,
  blocked,
  canStart,
  persist,
  api,
  onVoiceUse,
}: Props) {
  const base = `/attempts/${attemptId}/interviews`;
  const [phase, setPhase] = useState<
    | "recovering"
    | "recovery-error"
    | "idle"
    | "connecting"
    | "live"
    | "interrupted"
    | "scoring"
    | "retry"
    | "done"
  >("recovering");
  const [recoveryCheck, setRecoveryCheck] = useState(0);
  const [retryId, setRetryId] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [muted, setMuted] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [captionLimit, setCaptionLimit] = useState(false);
  const [score, setScore] = useState<Scorecard | null>(null);
  const captured = useRef<Turn[]>([]);
  const offer = useRef<Offer | null>(null);
  const active = useRef<SessionResources | null>(null);
  const mutedRef = useRef(false);
  const pendingScore = useRef<string | null>(null);
  const latest = useRef({ base, api, onVoiceUse });
  latest.current = { base, api, onVoiceUse };
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const resources = active.current;
      active.current = null;
      if (resources) stopAudio(resources);
      const request = latest.current;
      if (offer.current)
        void request
          .api(`${request.base}/${offer.current.id}`, { method: "DELETE" })
          .catch(() => {});
      request.onVoiceUse(false);
    };
  }, []);

  function showResult(result: ScoreStatus) {
    setScore(result.scorecard);
    setPhase("done");
    if (result.status === "retryable" && result.id) {
      setRetryId(result.id);
      setMessage(
        "Scoring stopped after three retries. Saved results are shown below.",
      );
    } else {
      setRetryId(null);
      setMessage("Interview scorecard ready");
    }
  }

  async function retryMissing() {
    if (!retryId || phase !== "done") return;
    setPhase("scoring");
    setMessage("Retrying the missing assessment…");
    try {
      await api(`${base}/${retryId}/retry`, { method: "POST" });
      if (!mounted.current) return;
      setPhase("recovering");
      setRecoveryCheck((check) => check + 1);
    } catch {
      if (!mounted.current) return;
      setPhase("recovery-error");
      setMessage("Could not confirm the retry. Check the scorecard again.");
    }
  }

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    let checks = 0;

    async function recover() {
      try {
        const result: ScoreStatus | null = await latest.current.api(base);
        if (cancelled) return;
        if (result?.status === "complete" || result?.status === "retryable") {
          showResult(result);
        } else if (result?.status === "finishing" && checks++ < 45) {
          if (result.scorecard) setScore(result.scorecard);
          setMessage("Your interview scorecard is still processing?");
          timer = setTimeout(() => void recover(), 2000);
        } else if (result?.status === "finishing") {
          setPhase("recovery-error");
          setMessage(
            "Your scorecard is still processing. Check again in a moment.",
          );
        } else {
          setPhase("idle");
          setMessage("");
        }
      } catch {
        if (cancelled) return;
        setPhase("recovery-error");
        setMessage("Could not check for the last interview scorecard.");
      }
    }

    void recover();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [base, recoveryCheck]);

  function append(speaker: Turn["speaker"], text?: string) {
    if (!text) return;
    const next = [...captured.current];
    const last = next.at(-1);
    if (last?.speaker === speaker && last.text.length + text.length <= 3000) {
      next[next.length - 1] = { speaker, text: last.text + text };
    } else if (next.length < 80 && text.length <= 3000) {
      next.push({ speaker, text });
    } else {
      setCaptionLimit(true);
      return;
    }
    if (new TextEncoder().encode(JSON.stringify(next)).length > 160_000) {
      setCaptionLimit(true);
      return;
    }
    captured.current = next;
    setTurns(next);
  }

  function interrupt(resources: SessionResources, note: string) {
    if (active.current !== resources) return;
    if (resources.stopping) {
      resources.stopping();
      return;
    }
    active.current = null;
    stopAudio(resources);
    onVoiceUse(false);
    setMessage(note);
    if (offer.current && !resources.processor) {
      const identity = offer.current.id;
      setPhase("connecting");
      void api(`${base}/${identity}`, { method: "DELETE" })
        .then(() => {
          offer.current = null;
          setPhase("idle");
        })
        .catch(() => setPhase("interrupted"));
    } else {
      setPhase(offer.current ? "interrupted" : "idle");
    }
  }

  async function start() {
    if (active.current || blocked || !canStart) return;
    if (!navigator.mediaDevices?.getUserMedia || !window.AudioContext) {
      setMessage(
        "This browser cannot start live voice. You can continue by typing.",
      );
      return;
    }
    setMessage("Connecting to the live interviewer…");
    setPhase("connecting");
    onVoiceUse(true);
    setScore(null);
    setRetryId(null);
    pendingScore.current = null;
    captured.current = [];
    setTurns([]);
    setCaptionLimit(false);
    mutedRef.current = false;
    setMuted(false);
    let resources: SessionResources | undefined;
    try {
      const audio = new AudioContext();
      const session: SessionResources = {
        audio,
        sources: new Set(),
        playbackAt: 0,
      };
      resources = session;
      active.current = session;
      await audio.resume();
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true },
        video: false,
      });
      if (active.current !== session) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      session.stream = stream;
      await audio.audioWorklet.addModule("/interview-microphone.js");
      const row = await persist();
      if (active.current !== session) return;
      const info: Offer = await api(base, {
        method: "POST",
        body: JSON.stringify({ revision: row.revision }),
      });
      if (active.current !== session) {
        void api(`${base}/${info.id}`, { method: "DELETE" }).catch(() => {});
        return;
      }
      offer.current = info;
      const socket = new WebSocket(
        `${endpoint}?access_token=${encodeURIComponent(info.token)}`,
      );
      session.socket = socket;
      socket.binaryType = "arraybuffer";
      session.timeout = setTimeout(
        () =>
          interrupt(
            session,
            "Live voice did not connect. You can continue by typing.",
          ),
        15000,
      );
      socket.onopen = () => socket.send(JSON.stringify({ setup: info.setup }));
      socket.onclose = () =>
        interrupt(
          session,
          "Live voice disconnected. You can continue by typing.",
        );
      socket.onerror = () =>
        interrupt(
          session,
          "Live voice disconnected. You can continue by typing.",
        );
      socket.onmessage = (event) => {
        if (active.current !== session) return;
        try {
          const raw =
            typeof event.data === "string"
              ? event.data
              : new TextDecoder().decode(event.data);
          const data: LiveMessage = JSON.parse(raw);
          if (data.setupComplete && !session.processor) {
            clearTimeout(session.timeout);
            session.timeout = setTimeout(
              () =>
                interrupt(
                  session,
                  "The live interview reached its time limit.",
                ),
              Math.max(0, info.expires_at * 1000 - Date.now()),
            );
            const processor = new AudioWorkletNode(
              audio,
              "interview-microphone",
            );
            session.processor = processor;
            audio.createMediaStreamSource(stream).connect(processor);
            processor.connect(audio.destination);
            processor.port.onmessage = ({ data }: MessageEvent<Uint8Array>) => {
              if (
                active.current !== session ||
                session.stopping ||
                mutedRef.current ||
                socket.readyState !== WebSocket.OPEN
              )
                return;
              if (socket.bufferedAmount > 256_000) {
                interrupt(
                  session,
                  "Live voice could not keep up with the connection. You can continue by typing.",
                );
                return;
              }
              socket.send(
                JSON.stringify({
                  realtimeInput: {
                    audio: {
                      mimeType: "audio/pcm;rate=16000",
                      data: btoa(String.fromCharCode(...data)),
                    },
                  },
                }),
              );
            };
            socket.send(
              JSON.stringify({
                realtimeInput: {
                  text: "Start the practice interview with a brief question.",
                },
              }),
            );
            setPhase("live");
            setMessage("Live interviewer connected");
          }
          const content = data.serverContent;
          if (content?.interrupted) {
            session.sources.forEach((source) => source.stop());
            session.sources.clear();
            session.playbackAt = audio.currentTime;
          }
          append("learner", content?.inputTranscription?.text);
          append("interviewer", content?.outputTranscription?.text);
          if (!session.stopping) {
            for (const part of content?.modelTurn?.parts ?? []) {
              const item = part.inlineData;
              if (item?.data && item.mimeType?.startsWith("audio/pcm")) {
                playAudio(session, item.data, item.mimeType);
              }
            }
          }
          if (content?.turnComplete) session.stopping?.();
          if (data.goAway)
            interrupt(
              session,
              "The live connection is ending. You can continue by typing.",
            );
        } catch {
          interrupt(
            session,
            "Live voice could not process a response. You can continue by typing.",
          );
        }
      };
    } catch (error) {
      const note =
        error instanceof DOMException && error.name === "NotAllowedError"
          ? "Microphone permission was denied. You can continue by typing."
          : "Live voice could not start. You can continue by typing.";
      if (resources) interrupt(resources, note);
      else {
        onVoiceUse(false);
        setPhase("idle");
        setMessage(note);
      }
    }
  }

  async function finish() {
    const current = offer.current;
    if (!current || phase === "scoring") return;
    setPhase("scoring");
    setMessage("Finishing the interview and preparing your scorecard…");
    const resources = active.current;
    if (resources) {
      resources.stream?.getTracks().forEach((track) => track.stop());
      const socket = resources.socket;
      if (socket?.readyState === WebSocket.OPEN) {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 1500);
          resources.stopping = () => {
            clearTimeout(timer);
            resolve();
          };
          try {
            socket.send(
              JSON.stringify({ realtimeInput: { audioStreamEnd: true } }),
            );
          } catch {
            // The final audio marker is best effort. Score the captured turns.
            resources.stopping();
          }
        });
      }
      if (active.current === resources) {
        active.current = null;
        stopAudio(resources);
      }
    }
    onVoiceUse(false);
    if (!mounted.current) return;
    try {
      if (pendingScore.current === null) {
        const row = await persist();
        pendingScore.current = JSON.stringify({
          revision: row.revision,
          turns: captured.current,
        });
      }
      const result: Scorecard | { status: "finishing" | "retryable" } =
        await api(`${base}/${current.id}/finish`, {
          method: "POST",
          body: pendingScore.current,
        });
      const outcome: ScoreStatus =
        "status" in result
          ? await waitForScore(current.id)
          : { status: "complete", scorecard: result };
      if (!mounted.current) return;
      offer.current = null;
      showResult(outcome);
    } catch (error) {
      if (
        typeof error === "object" &&
        error &&
        "status" in error &&
        error.status === 409
      ) {
        pendingScore.current = null;
      }
      setPhase("retry");
      setMessage(
        error instanceof Error
          ? error.message
          : "The scorecard is temporarily unavailable.",
      );
    }
  }

  async function waitForScore(identity: string) {
    for (let count = 0; count < 45 && mounted.current; count++) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      if (!mounted.current) break;
      const result: ScoreStatus = await api(`${base}/${identity}`);
      if (result.status === "complete" || result.status === "retryable")
        return result;
    }
    throw new Error(
      "The scorecard is still processing. You can retry to check again.",
    );
  }

  function discard() {
    const current = offer.current;
    if (!current) return;
    setPhase("scoring");
    void api(`${base}/${current.id}`, { method: "DELETE" })
      .then(() => {
        offer.current = null;
        setPhase("idle");
        setMessage("Live interview ended. You can continue by typing.");
      })
      .catch(() => {
        setPhase("interrupted");
        setMessage(
          "Could not close the interview. Try again or continue by typing.",
        );
      });
  }

  function toggleMute() {
    mutedRef.current = !mutedRef.current;
    setMuted(mutedRef.current);
    const socket = active.current?.socket;
    if (mutedRef.current && socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
    }
  }

  const canFinish =
    phase === "live" || phase === "interrupted" || phase === "retry";
  if (!canStart && phase === "idle") {
    return (
      <p role="status">
        Live AI voice is unavailable. You can still type your explanation or
        record a clip.
      </p>
    );
  }
  return (
    <section
      className="recording-card live-interview-card"
      aria-label="Live AI interview"
    >
      <h3>Live AI interview</h3>
      <p>
        When you start, your microphone audio and saved code go to Gemini. The
        app saves interview text and scores. You can keep typing in the studio
        at any time.
      </p>
      <p className="interview-status" role="status">
        {message}
      </p>
      {phase === "live" && (
        <div className="live-microphone">
          <span>{muted ? "Microphone muted" : "Microphone live"}</span>
          <MicrophoneWaveform
            stream={muted ? null : active.current?.stream}
            audio={active.current?.audio}
          />
        </div>
      )}
      <div className="interview-actions">
        {phase === "done" && retryId && (
          <button type="button" onClick={() => void retryMissing()}>
            Retry missing assessment
          </button>
        )}
        {phase === "recovery-error" && (
          <button
            type="button"
            onClick={() => {
              setPhase("recovering");
              setRecoveryCheck((check) => check + 1);
            }}
          >
            Check for scorecard
          </button>
        )}
        {canStart &&
          (phase === "idle" ||
            phase === "done" ||
            phase === "recovery-error") && (
            <button
              type="button"
              className="record"
              disabled={blocked}
              onClick={() => void start()}
            >
              Start live interview
            </button>
          )}
        {phase === "live" && (
          <button type="button" aria-pressed={muted} onClick={toggleMute}>
            {muted ? "Unmute microphone" : "Mute microphone"}
          </button>
        )}
        {canFinish && (
          <button
            className="primary"
            type="button"
            onClick={() => void finish()}
          >
            {phase === "retry"
              ? "Retry scorecard"
              : "End interview and get score"}
          </button>
        )}
        {(phase === "interrupted" || phase === "retry") && (
          <button type="button" onClick={discard}>
            Close without a score
          </button>
        )}
      </div>
      {turns.length > 0 && (
        <ol aria-label="Live interview captions">
          {turns.map((turn, index) => (
            <li key={index}>
              <strong>
                {turn.speaker === "learner" ? "You" : "AI interviewer"}
              </strong>{" "}
              {turn.text}
            </li>
          ))}
        </ol>
      )}
      {captionLimit && (
        <p>
          The transcript reached its limit. Earlier captions remain available
          for scoring.
        </p>
      )}
      {score && (
        <section aria-label="Interview scorecard">
          <h4>Scorecard for revision {score.revision}</h4>
          {score.total === null ? (
            <p>Overall score unavailable</p>
          ) : (
            <p className="interview-score-total">
              <span className="sr-only">
                {`Overall score ${score.total} out of 100`}
              </span>
              <span aria-hidden="true">
                Overall score{" "}
                <SlidingNumber number={score.total} fromNumber={0} /> out of 100
              </span>
            </p>
          )}
          <p>
            {score.sample
              ? `Correctness: ${score.sample.passed} of ${score.sample.total} samples passed`
              : "Test correctness unavailable"}
          </p>
          {score.rubric ? (
            score.rubric.map((entry) => (
              <div key={entry.category}>
                <h5>
                  {names[entry.category]}{" "}
                  {entry.score === null ? "unavailable" : `${entry.score} of 5`}
                </h5>
                <p>{entry.feedback}</p>
                {entry.evidence.map((evidence) => (
                  <blockquote key={evidence.ordinal}>
                    {evidence.text}
                  </blockquote>
                ))}
              </div>
            ))
          ) : (
            <p>Reasoning assessment unavailable</p>
          )}
        </section>
      )}
    </section>
  );
}
