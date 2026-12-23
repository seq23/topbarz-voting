import test from "node:test";
import assert from "node:assert/strict";
import jsQR from "jsqr";
import { qrMatrix } from "../public/js/qr.js";

function read(m, scale = 4) {
  const size = (m.length + 8) * scale, px = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    if (m[Math.floor(y / scale) - 4]?.[Math.floor(x / scale) - 4]) px.set([0, 0, 0], (y * size + x) * 4);
  }
  return jsQR(px, size, size)?.data;
}

test("another decoder reads back what the booth draws, at every length a booth link can have", () => {
  for (const n of [1, 14, 15, 40, 84, 122, 150, 180, 213, 214, 290, 400, 600]) {
    const text = `https://booth.test/${"aZ9-_.?=&".repeat(80)}`.slice(0, n);
    assert.equal(read(qrMatrix(text)), text, `${n} characters`);
  }
});

test("too long is an error, never a code that cannot be scanned", () => {
  assert.throws(() => qrMatrix("x".repeat(700)), /QR_TOO_LONG/);
});
