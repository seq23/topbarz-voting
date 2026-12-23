// The booth's sound: one AudioContext (made on the customer's first tap, as iOS requires), the raw microphone, the beat and the mix.
import { BEAT_LEVEL, VOICE_LEVEL, activeRms, cutFrames, drumLoop, encodeWav, latencyMs, levelGain, softLimit } from "/js/session/audio/math.js";

const OUT_RATE = 44100;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export class Engine {
  constructor() {
    this.ctx = new AudioContext({ latencyHint: "interactive" });
    this.ctx.resume();
    this.beats = new Map();
    this.previewing = null;
  }

  // Throws the browser's own error (NotAllowedError, NotFoundError ...) so the screen can say what to do.
  async openMic() {
    await this.ctx.resume();
    if (this.stream?.getAudioTracks().some((t) => t.readyState === "live")) return;
    if (!navigator.mediaDevices?.getUserMedia) throw new DOMException("no microphone here", "NotFoundError");
    // Raw sound: a phone-call filter would duck the beat, chase the level and smear the voice.
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }, video: false });
    if (!this.recorder) {
      await this.ctx.audioWorklet.addModule("/js/session/audio/recorder-worklet.js");
      this.recorder = new AudioWorkletNode(this.ctx, "booth-recorder", { numberOfInputs: 1, numberOfOutputs: 1 });
      const mute = this.ctx.createGain();
      mute.gain.value = 0;
      this.recorder.connect(mute).connect(this.ctx.destination); // Safari only runs a node that leads somewhere
    }
    this.mic?.disconnect();
    this.mic = this.ctx.createMediaStreamSource(this.stream);
    this.mic.connect(this.recorder);
  }

  async loadBeat(beat, slug, seconds) {
    if (this.beats.has(beat.id)) return this.beats.get(beat.id);
    let buffer;
    if (beat.has_file) {
      const res = await fetch(`/api/session/beat?booth=${encodeURIComponent(slug)}&id=${encodeURIComponent(beat.id)}`);
      if (!res.ok) throw new Error("beat_missing");
      buffer = await this.ctx.decodeAudioData(await res.arrayBuffer());
    } else {
      const loop = drumLoop(beat.bpm, seconds, this.ctx.sampleRate);
      buffer = this.ctx.createBuffer(1, loop.length, this.ctx.sampleRate);
      buffer.copyToChannel(loop, 0);
    }
    this.beats.set(beat.id, buffer);
    return buffer;
  }

  play(buffer, when, seconds) {
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(this.ctx.destination);
    src.start(when, 0, seconds);
    return src;
  }

  // One preview at a time.
  preview(buffer, onEnd) {
    this.stopPreview();
    const src = this.play(buffer, this.ctx.currentTime, 15);
    this.previewing = { src, onEnd };
    src.onended = () => { if (this.previewing?.src === src) this.stopPreview(); };
  }
  stopPreview() {
    const p = this.previewing;
    this.previewing = null;
    if (p) { p.src.onended = null; p.src.stop(); p.onEnd?.(); }
  }

  // Counts down, then plays the beat and keeps the voice from the same instant. onStart runs the moment recording begins and may
  // refuse it (answer false): the beat stops and nothing is kept. Answers { voice, rate, seconds } or null.
  async record({ buffer, seconds, countdown, calibration_ms, onCount, onStart, onProgress, onLevel }) {
    this.stopPreview();
    await this.ctx.resume();
    const { ctx, recorder } = this;
    const rate = ctx.sampleRate;
    const length = Math.min(seconds, buffer.duration);
    const chunks = [];
    const t0 = ctx.currentTime + Math.max(0.2, countdown);
    const first = Math.round(t0 * rate);
    const late = latencyMs({ outputLatency: ctx.outputLatency, baseLatency: ctx.baseLatency, inputLatency: this.stream.getAudioTracks()[0]?.getSettings?.().latency, calibration_ms });
    const lateFrames = Math.round((late / 1000) * rate);
    let captured = 0;
    recorder.port.onmessage = ({ data }) => {
      captured = data.frame + data.samples.length;
      let peak = 0;
      for (const s of data.samples) peak = Math.max(peak, Math.abs(s));
      onLevel?.(peak, data.frame >= first);
      if (captured > first) chunks.push(data);
    };
    const beat = this.play(buffer, t0, length);
    let end = t0 + length;
    let live = true;
    let begun = false;
    this.stop = () => { if (begun) end = Math.min(end, ctx.currentTime); };
    const interrupted = () => { if (ctx.state !== "running") live = false; };
    ctx.addEventListener("statechange", interrupted);
    try {
      while (live && ctx.currentTime < end) {
        const left = t0 - ctx.currentTime;
        if (left > 0) onCount?.(Math.ceil(left));
        else {
          if (!begun) { begun = true; Promise.resolve(onStart()).then((ok) => { if (ok === false) { live = false; begun = null; } }, () => { live = false; begun = null; }); }
          onProgress?.(ctx.currentTime - t0, length);
        }
        await wait(40);
      }
      try { beat.stop(); } catch { /* it had ended */ }
      if (!begun) return null;
      // The last words are still on their way in: wait for them, but never for long.
      const kept = Math.max(0, Math.min(Math.round(end * rate), live ? Infinity : captured) - first);
      for (let i = 0; i < 40 && live && captured < first + kept + lateFrames; i++) await wait(25);
      if (begun === null || kept < rate / 4) return null;
      return { voice: cutFrames(chunks, first + lateFrames, kept), rate, seconds: kept / rate };
    } finally {
      ctx.removeEventListener("statechange", interrupted);
      recorder.port.onmessage = null;
      this.stop = null;
    }
  }

  // Voice and beat together, level, in time. Answers both WAV files.
  async mix(buffer, { voice, rate, seconds }) {
    const frames = Math.ceil(seconds * OUT_RATE);
    const off = new OfflineAudioContext(2, frames, OUT_RATE);
    const voiceBuffer = off.createBuffer(1, voice.length, rate);
    voiceBuffer.copyToChannel(voice, 0);
    const add = (b, gain) => {
      const src = off.createBufferSource(), g = off.createGain();
      src.buffer = b;
      g.gain.value = gain;
      src.connect(g).connect(off.destination);
      src.start(0);
      return g;
    };
    const heard = buffer.getChannelData(0).subarray(0, Math.round(seconds * buffer.sampleRate));
    const beat = add(buffer, levelGain(activeRms(heard, buffer.sampleRate), BEAT_LEVEL, 4));
    beat.gain.setValueAtTime(beat.gain.value, Math.max(0, seconds - 0.3)); // a stopped take fades out, it does not click
    beat.gain.linearRampToValueAtTime(0, seconds);
    add(voiceBuffer, levelGain(activeRms(voice, rate), VOICE_LEVEL, 12));
    const mixed = await off.startRendering();
    const channels = [0, 1].map((c) => mixed.getChannelData(c).map(softLimit));
    return { mix: encodeWav(channels, OUT_RATE), vocal: encodeWav([voice], Math.round(rate)) };
  }

  close() {
    this.stopPreview();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.ctx.close();
  }
}
