import test from "node:test";
import assert from "node:assert/strict";
import { activeRms, cutFrames, drumLoop, encodeWav, latencyMs, levelGain, softLimit, VOICE_LEVEL } from "../public/js/session/audio/math.js";
import { readWav } from "../functions/_lib/session/rules.js";

const RATE = 48000;

test("a voice that reached the microphone late lands exactly on the beat it was sung to", () => {
  const t0 = 100_000; // the frame the beat started at
  const late = Math.round((latencyMs({ outputLatency: 0.03, baseLatency: 0.005, inputLatency: 0.01, calibration_ms: 12 }) / 1000) * RATE);
  assert.equal(late, Math.round(0.057 * RATE));
  // The microphone hears a click for every half second of the beat, `late` frames after each.
  const chunks = [];
  for (let frame = t0 - 5000; frame < t0 + RATE * 2 + 9000; frame += 2048) {
    const samples = new Float32Array(2048);
    for (let k = 0; k < 4; k++) { const at = t0 + k * (RATE / 2) + late - frame; if (at >= 0 && at < 2048) samples[at] = 1; }
    chunks.push({ frame, samples });
  }
  const voice = cutFrames(chunks, t0 + late, RATE * 2);
  assert.equal(voice.length, RATE * 2);
  assert.deepEqual([...voice.keys()].filter((i) => voice[i] === 1), [0, 24000, 48000, 72000]);
});

test("a block that never arrived is silence in its place, not a shift", () => {
  const block = (frame, v) => ({ frame, samples: new Float32Array(100).fill(v) });
  const out = cutFrames([block(0, 1), block(200, 3)], 50, 250);
  assert.deepEqual([out[0], out[49], out[50], out[149], out[150], out[249]], [1, 1, 0, 0, 3, 3]);
});

test("latency: missing or odd numbers from a browser count as zero, and it stays between 0 and a second", () => {
  assert.equal(latencyMs({}), 0);
  assert.equal(latencyMs({ outputLatency: NaN, inputLatency: -1, calibration_ms: 20 }), 20);
  assert.equal(latencyMs({ calibration_ms: -50 }), 0);
  assert.equal(latencyMs({ outputLatency: 9 }), 1000);
});

test("a quiet singer and a loud one end at the same level; silence is not turned up", () => {
  const sing = (amp) => Float32Array.from({ length: RATE * 2 }, (_, i) => (i < RATE ? amp * Math.sin(i / 20) : 0));
  for (const amp of [0.03, 0.2, 0.9]) { const rms = activeRms(sing(amp), RATE); assert.ok(Math.abs(rms * levelGain(rms, VOICE_LEVEL, 12) - VOICE_LEVEL) < 0.002, `amp ${amp}`); }
  assert.equal(levelGain(activeRms(new Float32Array(RATE), RATE), VOICE_LEVEL, 12), 1);
});

test("peaks are rounded off below full scale", () => {
  assert.equal(softLimit(0.5), 0.5);
  for (const x of [0.7, 1, 3, 100]) assert.ok(softLimit(x) < 1 && softLimit(-x) === -softLimit(x));
});

test("the WAV the booth writes is one the server accepts", () => {
  const n = 4410;
  for (const c of [1, 2]) assert.deepEqual(readWav(encodeWav(Array.from({ length: c }, () => new Float32Array(n)), 44100)), { channels: c, rate: 44100, duration_ms: 100 });
});

test("the stand-in drum loop keeps its bpm", () => {
  const loop = drumLoop(120, 4, 8000);
  assert.equal(loop.length, 32000);
  const energy = (t) => loop.subarray(t * 8000, t * 8000 + 400).reduce((s, x) => s + x * x, 0);
  assert.ok(energy(1) > 3 * energy(1.25), "a kick on the beat, only a hat between");
});
