import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "../e2e/spawn-local.mjs";

const BUSY = { status: 1, stderr: "✘ [ERROR] database is locked: SQLITE_BUSY", stdout: "" };
const play = (...answers) => { const seen = []; return { seen, start: (cmd) => { seen.push(cmd); return answers[Math.min(seen.length, answers.length) - 1]; } }; };

test("a locked database is tried again and the good answer is returned", () => {
  const { seen, start } = play(BUSY, BUSY, { status: 0, stdout: "ok", stderr: "" });
  assert.equal(spawnSync("x", [], {}, { waitMs: 1, start }).status, 0);
  assert.equal(seen.length, 3);
});
test("any other failure is returned the first time", () => {
  const { seen, start } = play({ status: 1, stderr: "no such table: guests", stdout: "" });
  assert.equal(spawnSync("x", [], {}, { waitMs: 1, start }).status, 1);
  assert.equal(seen.length, 1);
});
test("a database that stays locked fails, with its own words", () => {
  const { seen, start } = play(BUSY);
  const r = spawnSync("x", [], {}, { tries: 3, waitMs: 1, start });
  assert.equal(r.status, 1); assert.match(r.stderr, /SQLITE_BUSY/); assert.equal(seen.length, 3);
});
