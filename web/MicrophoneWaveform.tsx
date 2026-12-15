import { useEffect, useRef } from "react";

const barCount = 12;

export function MicrophoneWaveform({
  stream,
  audio,
}: {
  stream?: MediaStream | null;
  audio?: AudioContext;
}) {
  const waveform = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!stream || !waveform.current || !window.AudioContext) return;
    const bars = waveform.current.querySelectorAll<HTMLElement>("i");
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    let context = audio;
    let source: MediaStreamAudioSourceNode | undefined;
    let analyser: AnalyserNode | undefined;

    function stop() {
      cancelAnimationFrame(frame);
      bars.forEach((bar) => bar.style.removeProperty("transform"));
    }

    try {
      context ??= new AudioContext();
      analyser = context.createAnalyser();
      analyser.fftSize = 512;
      source = context.createMediaStreamSource(stream);
      source.connect(analyser);
      const meter = analyser;
      const samples = new Uint8Array(meter.fftSize);
      const groupSize = Math.floor(samples.length / barCount);

      function draw() {
        meter.getByteTimeDomainData(samples);
        bars.forEach((bar, index) => {
          let peak = 0;
          const start = index * groupSize;
          for (let sample = start; sample < start + groupSize; sample++) {
            peak = Math.max(peak, Math.abs(samples[sample] - 128));
          }
          bar.style.transform = `scaleY(${Math.min(1, 0.12 + peak / 36)})`;
        });
        frame = requestAnimationFrame(draw);
      }

      function updateMotion() {
        stop();
        if (!motion.matches) frame = requestAnimationFrame(draw);
      }

      if (!audio) void context.resume().catch(() => {});
      motion.addEventListener("change", updateMotion);
      updateMotion();
      return () => {
        motion.removeEventListener("change", updateMotion);
        release();
      };
    } catch {
      release();
    }

    function release() {
      stop();
      source?.disconnect();
      analyser?.disconnect();
      if (!audio && context) void context.close().catch(() => {});
    }
  }, [stream, audio]);

  return (
    <div
      className="waveform microphone-waveform"
      ref={waveform}
      aria-hidden="true"
    >
      {Array.from({ length: barCount }, (_, index) => (
        <i key={index} />
      ))}
    </div>
  );
}
