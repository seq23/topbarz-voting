#!/usr/bin/env node
// Writes two tiny test files for the later booth journeys (P1+): an 8 second click-beat and an 8 second "voice" tone, as 16-bit mono WAV.
// Nothing here is a real recording. The WAVs are git-ignored; run this before a journey that needs them.
import fs from "node:fs";
import path from "node:path";

const RATE = 22050;
const SECONDS = 8;
const OUT = process.argv[2] || path.join(import.meta.dirname, "out");

function wav(samples) {
  const data = Buffer.alloc(samples.length * 2);
  samples.forEach((s, i) => data.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(s * 32767))), i * 2));
  const head = Buffer.alloc(44);
  head.write("RIFF", 0); head.writeUInt32LE(36 + data.length, 4); head.write("WAVE", 8); head.write("fmt ", 12);
  head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(RATE, 24);
  head.writeUInt32LE(RATE * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write("data", 36); head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}

const n = RATE * SECONDS;
const beat = Array.from({ length: n }, (_, i) => {
  const t = i / RATE, inBeat = (t % 0.5) / 0.5; // 120 bpm click
  return inBeat < 0.04 ? Math.sin(2 * Math.PI * 1000 * t) * (1 - inBeat / 0.04) * 0.6 : 0;
});
const voice = Array.from({ length: n }, (_, i) => Math.sin(2 * Math.PI * 220 * (i / RATE)) * 0.3 * (Math.sin(Math.PI * (i / n)) ** 0.5));

fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, "beat.wav"), wav(beat));
fs.writeFileSync(path.join(OUT, "voice.wav"), wav(voice));
console.log(`wrote beat.wav and voice.wav (${SECONDS}s each) to ${OUT}`);
