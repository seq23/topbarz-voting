// acceptedBeforeLimit counts inside ONE rate-limit window, however slow the machine is.
// A fake limiter with the real shape (fixed window, count per window) and a clock that moves one
// second on every read, starting 5 s before a window boundary: without the frozen clock the
// count crosses the boundary and the limiter lets a second batch through.
import test from "node:test";
import assert from "node:assert/strict";
import { acceptedBeforeLimit } from "./helpers.mjs";

function limiter({ window, max }) {
  const counts = new Map();
  return async () => {
    const start = Math.floor(Date.now() / 1000 / window) * window;
    const n = (counts.get(start) || 0) + 1;
    counts.set(start, n);
    return n > max ? { status: 429, body: { error: "rate_limited" }, text: "" } : { status: 200, body: {}, text: "" };
  };
}

async function withRunawayClock(startAtMs, body) {
  const real = Date.now;
  let t = startAtMs;
  Date.now = () => (t += 1000);
  try { return await body(); } finally { Date.now = real; }
}

test("the count is exactly the limit even when the clock would cross a window boundary", async () => {
  const boundary = Math.ceil(Date.now() / 60_000) * 60_000 + 60_000;
  const n = await withRunawayClock(boundary - 5_000, () => acceptedBeforeLimit(limiter({ window: 60, max: 60 }), 60));
  assert.equal(n, 60);
});

test("the limiter really does let a second batch through when the clock moves (the control)", async () => {
  const boundary = Math.ceil(Date.now() / 60_000) * 60_000 + 60_000;
  const call = limiter({ window: 60, max: 60 });
  const n = await withRunawayClock(boundary - 5_000, async () => {
    let accepted = 0;
    for (let i = 0; i < 130; i++) { if ((await call()).status === 429) return accepted; accepted++; }
    return accepted;
  });
  assert.ok(n > 60, `the fake limiter must be fooled by a moving clock, saw ${n}`);
});

test("the real clock comes back, also when the call throws", async () => {
  const before = Date.now;
  await assert.rejects(acceptedBeforeLimit(async () => { throw new Error("boom"); }, 3), /boom/);
  assert.equal(Date.now, before);
  assert.equal(await acceptedBeforeLimit(async (i) => (i < 2 ? { status: 200 } : { status: 429, body: { error: "rate_limited" } }), 2), 2);
  assert.equal(Date.now, before);
});

test("a 429 that is not the rate limit is an error, not a count", async () => {
  await assert.rejects(acceptedBeforeLimit(async () => ({ status: 429, body: { error: "other" }, text: "x" }), 3), /rate_limited code/);
});
