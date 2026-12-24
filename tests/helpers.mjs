// A real local D1 and R2 (Miniflare, in memory) with the repo's migrations applied, and a way to
// call a Pages Function exactly as the runtime would.
import fs from "node:fs";
import path from "node:path";
import { getPlatformProxy } from "wrangler";
import { _resetStateMemo } from "../functions/api/state.js";

export const ROOT = path.resolve(import.meta.dirname, "..");
// Voting has started in every test environment unless a test says otherwise (the real start,
// 11 Oct 2026 10 AM ET, is in the future until then): tests/window.test.mjs sets its own.
export const LONG_OPEN = "2020-01-01T00:00:00Z";
export const SECRET = "test-secret-not-a-real-one";

// The vote window for tests is pinned open, never read off the wall clock: the real end
// (VOTING_ENDS_AT in config.js) passed on 12 Oct 2026, and from then every like/comment test
// answered 403 voting_closed. Tests that exercise the closed window pass their own end in `extra`.
export const TEST_VOTING_ENDS_AT = "2099-01-01T00:00:00Z";

// The same env with the test pin removed, so the real end (the constant) decides.
export const withRealEnd = ({ VOTING_ENDS_AT: _pinned, ...rest }) => rest;

export async function makeEnv(extra = {}) {
  const proxy = await getPlatformProxy({ configPath: path.join(ROOT, "wrangler.toml"), persist: false });
  const dir = path.join(ROOT, "migrations");
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    const sql = fs.readFileSync(path.join(dir, file), "utf8").replace(/--.*$/gm, "");
    for (const stmt of sql.split(";").map((s) => s.trim()).filter(Boolean)) await proxy.env.DB.prepare(stmt).run();
  }
  _resetStateMemo();
  const env = { DB: proxy.env.DB, MEDIA: proxy.env.MEDIA, APP_ENV: "test", VOTER_TOKEN_SECRET: SECRET, VOTING_STARTS_AT: LONG_OPEN, VOTING_ENDS_AT: TEST_VOTING_ENDS_AT, ...extra };
  return { env, dispose: () => proxy.dispose() };
}

let ipCounter = 0;
export const freshIp = () => `203.0.113.${(ipCounter++ % 250) + 1}`;

// call(handler, env, { method, path, body, token, ip, headers, params }) → { status, body, headers, text }
export async function call(handler, env, { method = "GET", path: p = "/", body, token, ip = "198.51.100.7", headers = {}, params = {} } = {}) {
  const h = new Headers({ "cf-connecting-ip": ip, ...headers });
  if (token) h.set("authorization", `Bearer ${token}`);
  if (body !== undefined) h.set("content-type", "application/json");
  const request = new Request(`https://voting.test${p}`, { method, headers: h, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
  const pending = [];
  const res = await handler({ request, env, params, waitUntil: (x) => pending.push(x), next: () => new Response("next", { status: 404 }) });
  await Promise.all(pending);
  const buf = Buffer.from(await res.arrayBuffer());
  const text = buf.toString("utf8");
  let parsed = null;
  try { parsed = JSON.parse(text); } catch {}
  return { status: res.status, body: parsed, text, bytes: buf, headers: res.headers };
}

export async function addTrack(env, slug, { label = slug[0].toUpperCase() + slug.slice(1), active = 1, sort = 0, sourceName = `${label} Example` } = {}) {
  const now = new Date().toISOString();
  await env.DB.prepare("INSERT INTO tracks (slug, label, source_name, audio_key, duration_ms, sort, active, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, 60000, ?5, ?6, ?7, ?7)")
    .bind(slug, label, sourceName, `tracks/${slug}-abc123.mp3`, sort, active, now).run();
}

export async function signUp(env, voters, { name = "Jane Doe", email, city = "Atlanta", ip = freshIp(), ...rest } = {}) {
  const res = await call(voters.onRequest, env, { method: "POST", path: "/api/voters", ip, body: { name, email, city, ...rest } });
  if (res.status !== 200) throw new Error(`sign-up failed: ${res.status} ${res.text}`);
  return res.body;
}

// Calls fn(i) until it answers 429 → how many calls were accepted first. The clock is frozen at
// its value on entry for the whole count, so every call lands in ONE fixed rate-limit window: a
// slow machine can no longer cross a window boundary mid-count and be let through twice (main
// went red on that, 23 Dec 2026: 95 accepted, not 60). The real clock is put back on the way out,
// even when fn throws. The loop bound is only a backstop for a limit that never answers 429.
export async function acceptedBeforeLimit(fn, max) {
  const realNow = Date.now;
  const frozen = realNow.call(Date);
  Date.now = () => frozen;
  try {
    for (let i = 0; i < 2 * max + 2; i++) {
      const res = await fn(i);
      if (res.status === 429) {
        if (res.body?.error !== "rate_limited") throw new Error(`429 without the rate_limited code: ${res.text}`);
        return i;
      }
    }
    return Infinity;
  } finally {
    Date.now = realNow;
  }
}

// A song owner's verified session (9 Dec 2026): the voter row a correct emailed code leaves (verified = 1)
// and the token POST /api/voters/verify hands back. The booth's routes act on this email, never a typed one.
export async function songSession(env, email) {
  const { parseEmail } = await import("../functions/_lib/validate.js");
  const { signVoterToken } = await import("../functions/_lib/token.js");
  const p = parseEmail(email);
  if (p.error) throw new Error(`songSession: ${email}: ${p.error}`);
  const row = await env.DB.prepare("INSERT INTO voters (name, email, email_key, city, created_at, verified, verified_at, unverified_reason) VALUES ('Song Owner', ?1, ?2, '', ?3, 1, ?3, NULL) ON CONFLICT (email_key) DO UPDATE SET verified = 1, unverified_reason = NULL RETURNING id").bind(p.email, p.emailKey, new Date().toISOString()).first();
  return signVoterToken(env, row.id);
}

// n counted send rows in one statement (the daily budget is in the thousands: one insert each is minutes).
export const insertSends = (db, table, column, id, n, sentAt) => n <= 0 ? null : db.prepare(
  `WITH RECURSIVE k(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM k WHERE i < ?3) INSERT INTO ${table} (${column}, sent_at) SELECT ?1, ?2 FROM k`,
).bind(id, sentAt, n).run();
