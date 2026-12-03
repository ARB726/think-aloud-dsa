class InterviewMicrophone extends AudioWorkletProcessor {
  constructor() {
    super();
    this.frame = new Int16Array(1600);
    this.offset = 0;
    this.phase = 0;
    this.sum = 0;
    this.count = 0;
  }

  process(inputs) {
    const input = inputs[0]?.[0];
    if (!input) return true;
    for (const value of input) {
      this.phase += 16000;
      this.sum += value;
      this.count++;
      if (this.phase < sampleRate) continue;
      this.phase -= sampleRate;
      const sample = Math.max(-1, Math.min(1, this.sum / this.count));
      this.frame[this.offset++] = sample < 0 ? sample * 32768 : sample * 32767;
      this.sum = this.count = 0;
      if (this.offset === this.frame.length) {
        const bytes = new Uint8Array(this.frame.length * 2);
        const view = new DataView(bytes.buffer);
        this.frame.forEach((value, index) =>
          view.setInt16(index * 2, value, true),
        );
        this.port.postMessage(bytes, [bytes.buffer]);
        this.offset = 0;
      }
    }
    return true;
  }
}

registerProcessor("interview-microphone", InterviewMicrophone);
