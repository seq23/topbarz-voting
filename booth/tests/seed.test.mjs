import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { buildSeedSql } from "../scripts/lib/seed-sql.mjs";
import { ROOT } from "./helpers.mjs";

const SEED = path.join(ROOT, "scripts", "seed.mjs");
const example = JSON.parse(fs.readFileSync(path.join(ROOT, "seed", "example.json"), "utf8"));
const run = (...args) => spawnSync(process.execPath, [SEED, ...args], { cwd: ROOT, encoding: "utf8", env: { PATH: process.env.PATH } });

test("seed script: production is refused by name, in every spelling", () => {
  for (const t of ["production", "prod"]) {
    const r = run("--target", t);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /SEED_REFUSED/);
  }
  assert.equal(run("--target", "staging").status, 2);
  assert.equal(run().status, 2);
});

test("seed script: a private file inside the repo is refused; one outside loads (dry run)", () => {
  const inside = path.join(ROOT, "seed", "private-copy.json");
  fs.writeFileSync(inside, JSON.stringify(example));
  try {
    const r = run("--target", "preview", "--file", inside, "--dry-run");
    assert.equal(r.status, 2);
    assert.match(r.stderr, /outside the repo/);
  } finally { fs.rmSync(inside, { force: true }); }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "booth-seed-test-"));
  const outside = path.join(dir, "demo.json");
  fs.writeFileSync(outside, JSON.stringify(example));
  try {
    const r = run("--target", "preview", "--file", outside, "--dry-run");
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /a private file/);
    assert.ok(!r.stdout.includes(dir), "the private path is never printed");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("seed script: the placeholder file loads as a dry run with no password set", () => {
  const r = run("--target", "local", "--dry-run");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /seed\/example\.json/);
});

test("seed sql: no password means no account, and a password is only ever hashed", async () => {
  const none = await buildSeedSql(example, { passwords: {} });
  assert.ok(!none.some((s) => /INSERT INTO accounts/.test(s)));
  const withPw = await buildSeedSql(example, { passwords: { hq_owner: "plain-secret-xyz", venue_owner: "other-secret-abc" } });
  const accounts = withPw.filter((s) => /INSERT INTO accounts/.test(s));
  assert.equal(accounts.length, 2);
  const all = withPw.join("\n");
  assert.ok(!all.includes("plain-secret-xyz") && !all.includes("other-secret-abc"));
});

test("seed sql: every row is an upsert and every row says it is a sample", async () => {
  const stmts = await buildSeedSql(example, { passwords: { hq_owner: "a-b-c-d", venue_owner: "e-f-g-h" } });
  for (const s of stmts) assert.match(s, /ON CONFLICT|^INSERT OR|^INSERT INTO meta/i, s.slice(0, 60));
  assert.ok(stmts.some((s) => /INSERT INTO meta/.test(s) && /'mode'.*'test'/.test(s)));
  for (const s of stmts.filter((x) => /INSERT INTO (venues|booths|prices)/.test(x))) assert.match(s, /\b1,\s*'[^']*'\)/, "is_sample is written as 1");
});

test("seed sql: odd input is refused, not guessed at", async () => {
  await assert.rejects(buildSeedSql({}), /SEED_INVALID/);
  await assert.rejects(buildSeedSql({ ...example, venue: { ...example.venue, venue_share_percent: 101 } }), /SEED_INVALID/);
  await assert.rejects(buildSeedSql({ ...example, venue: { ...example.venue, share_basis: "wrong" } }), /SEED_INVALID/);
  await assert.rejects(buildSeedSql({ ...example, pricing: {} }), /SEED_INVALID/);
});

test("seed sql: a quote in a name cannot break out of the statement", async () => {
  const stmts = await buildSeedSql({ ...example, venue: { ...example.venue, name: "O'Neil'); DROP TABLE venues; --" } }, { passwords: {} });
  const v = stmts.find((s) => /INSERT INTO venues/.test(s) && /O''Neil/.test(s));
  assert.ok(v, "the quote is doubled");
  assert.ok(!/'\); DROP/.test(v.replace(/''/g, "")), "no unquoted break-out");
});
