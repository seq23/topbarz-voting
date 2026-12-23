// The sums behind a take, with no browser in them (tests/audio.test.mjs runs these directly).

// The singer hears the beat late (output) and the microphone reports late (input), so the voice arrives this many ms after the beat
// it was sung to. calibration_ms is what one booth's real iPad and headphones add, measured once.
export function latencyMs({ outputLatency = 0, baseLatency = 0, inputLatency = 0, calibration_ms = 0 }) {
  const s = [outputLatency, baseLatency, inputLatency].reduce((sum, v) => sum + (Number.isFinite(v) && v > 0 ? v : 0), 0);
  return Math.min(1000, Math.max(0, s * 1000 + calibration_ms));
}

// Cuts [start, start + length) out of blocks that each know their first frame. Anything never captured is silence, in its place.
export function cutFrames(chunks, start, length) {
  const out = new Float32Array(length);
  for (const { frame, samples } of chunks) {
    const from = Math.max(0, start - frame);
    const at = Math.max(0, frame - start);
    const n = Math.min(samples.length - from, length - at);
    if (n > 0) out.set(samples.subarray(from, from + n), at);
  }
  return out;
}

// How loud the loud parts are: silence between lines does not make a quiet singer look quieter.
export function activeRms(samples, rate) {
  const w = Math.max(1, Math.round(rate * 0.05));
  const levels = [];
  for (let i = 0; i + w <= samples.length; i += w) {
    let s = 0;
    for (let k = i; k < i + w; k++) s += samples[k] * samples[k];
    levels.push(Math.sqrt(s / w));
  }
  const top = levels.reduce((a, b) => Math.max(a, b), 0);
  const active = levels.filter((l) => l > top * 0.2);
  return active.length ? Math.sqrt(active.reduce((s, l) => s + l * l, 0) / active.length) : 0;
}

export const VOICE_LEVEL = 0.16; // about -16 dBFS: the voice sits on top
export const BEAT_LEVEL = 0.1; // about -20 dBFS
const SILENT = 0.002;

export function levelGain(rms, target, max) {
  return rms < SILENT ? 1 : Math.min(max, Math.max(0.05, target / rms));
}

// Rounds off peaks instead of clipping them. No look-ahead, so nothing moves in time.
export function softLimit(x) {
  const a = Math.abs(x);
  return a <= 0.7 ? x : Math.sign(x) * (0.7 + 0.28 * Math.tanh((a - 0.7) / 0.28));
}

// 16-bit PCM WAV from one or two channels.
export function encodeWav(channels, rate) {
  const n = channels[0].length, c = channels.length;
  const buf = new ArrayBuffer(44 + n * c * 2), v = new DataView(buf);
  const tag = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  tag(0, "RIFF"); v.setUint32(4, 36 + n * c * 2, true); tag(8, "WAVE"); tag(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, c, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * c * 2, true); v.setUint16(32, c * 2, true); v.setUint16(34, 16, true); tag(36, "data"); v.setUint32(40, n * c * 2, true);
  for (let i = 0, o = 44; i < n; i++) for (let k = 0; k < c; k++, o += 2) {
    const s = Math.max(-1, Math.min(1, channels[k][i]));
    v.setInt16(o, Math.round(s * 32767), true);
  }
  return buf;
}

// A plain drum loop for a beat whose audio has not been loaded yet (the sample bar's beats): kick, snare and hats at its bpm.
export function drumLoop(bpm, seconds, rate) {
  const out = new Float32Array(Math.round(seconds * rate));
  const beat = 60 / (bpm || 100);
  let seed = 7;
  const noise = () => { seed = (seed * 16807) % 2147483647; return seed / 1073741823.5 - 1; };
  const hit = (t, len, fn) => { const s = Math.round(t * rate); for (let i = 0; i < len * rate && s + i < out.length; i++) out[s + i] += fn(i / rate); };
  for (let i = 0; i * (beat / 2) < seconds; i++) {
    const t = i * (beat / 2);
    hit(t, 0.03, (x) => noise() * 0.12 * Math.exp(-x * 120));
    if (i % 4 === 0) hit(t, 0.25, (x) => Math.sin(2 * Math.PI * (45 * x + 6 * (1 - Math.exp(-x * 30)))) * 0.7 * Math.exp(-x * 14));
    if (i % 4 === 2) hit(t, 0.15, (x) => (noise() * 0.35 + Math.sin(2 * Math.PI * 190 * x) * 0.2) * Math.exp(-x * 26));
  }
  return out;
}
