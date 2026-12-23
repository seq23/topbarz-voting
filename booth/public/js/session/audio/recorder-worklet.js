// Runs on the audio thread. Sends the microphone's samples out with the exact frame each block started at, on the same clock the
// beat is played from: that is what keeps the voice and the beat together. It never sends sound to the headphones.
class BoothRecorder extends AudioWorkletProcessor {
  constructor() {
    super();
    this.size = 2048;
    this.buf = new Float32Array(this.size);
    this.fill = 0;
    this.start = 0;
  }
  process(inputs) {
    const input = inputs[0];
    const n = input.length ? input[0].length : 128;
    if (this.fill === 0) this.start = currentFrame;
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (const channel of input) s += channel[i];
      this.buf[this.fill++] = input.length ? s / input.length : 0;
    }
    if (this.fill >= this.size) {
      this.port.postMessage({ frame: this.start, samples: this.buf }, [this.buf.buffer]);
      this.buf = new Float32Array(this.size);
      this.fill = 0;
    }
    return true;
  }
}
registerProcessor("booth-recorder", BoothRecorder);
