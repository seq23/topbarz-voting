// Who may open what. Three kinds of proof, each signed with BOOTH_SESSION_SECRET (WebCrypto HMAC-SHA256), none readable by a client:
//   booth_gate  `v1.<exp>.<sig>`          the shared door password was typed; 30 days. The signature includes a hash of the gate
//                                          password, so changing the password signs every device out.
//   booth_pass  `p1.<b64url json>.<sig>`  a 2-hour link pass scoped to ONE booth, song or contest; opens only its own page and the
//                                          shared api areas; it never opens /admin, /venue or the booth shell.
//   booth_acct  `a1.<b64url json>.<sig>`  an account sign-in, 12 hours. The role and venue are RELOADED from the accounts row on
//                                          every request; the cookie's copy must match or it is refused.
// The master password (BOOTH_MASTER_PASSWORD, owner's ruling 25 Dec 2026): one password, held by the two owners of this app, that
// opens the door and any active account, with no second step. Unset or shorter than 12 characters, it opens nothing. Every use is
// an audit row marked master, wrong tries count toward the same lock, and changing it ends every session it opened.
// If either secret is unset the gate refuses everything gated (it never opens by accident).
import { accountById } from "./db.js";
import { b64urlDecode, b64urlEncode, hmac, hmacOk, parseCookies, safeEqual, sha256Hex } from "./http.js";

export const GATE_COOKIE = "booth_gate";
export const PASS_COOKIE = "booth_pass";
export const ACCT_COOKIE = "booth_acct";
export const SECOND_COOKIE = "booth_second";
export const ME_COOKIE = "booth_me";
export const SECOND_SECONDS = 5 * 60;
export const GATE_SECONDS = 30 * 24 * 3600;
export const PASS_SECONDS = 2 * 3600;
export const ACCT_SECONDS = 12 * 3600;
export const ME_SECONDS = 30 * 60;
export const PBKDF2_ITERATIONS = 100000; // the most the Workers runtime allows

export const HQ_ROLES = ["hq_owner", "hq_support", "hq_viewer"];
export const VENUE_ROLES = ["venue_owner", "venue_manager"];

export const secretsConfigured = (env) => Boolean(env.BOOTH_SESSION_SECRET && env.BOOTH_GATE_PASSWORD);
// The clock's own proof: a long random token set on the server and on the scheduled Worker. A short or missing one opens nothing.
const clockConfigured = (env) => typeof env.BOOTH_CLOCK_TOKEN === "string" && env.BOOTH_CLOCK_TOKEN.length >= 32;

// ── Route policy: ONE table, tested row by row (tests/auth.test.mjs) ────────────────────────────────────
// who: webhook (Stripe signs it; the handler checks the signature) | clock (the scheduled Worker's token) | open | hq | venue |
//      pass_page | api_shared | gate
const under = (p, base) => p === base || p.startsWith(`${base}/`);
const exact = (...list) => (p) => list.includes(p);
const anyUnder = (...bases) => (p) => bases.some((b) => under(p, b));

export const ROUTE_POLICY = [
  { id: "stripe-webhook", who: "webhook", test: exact("/api/stripe/webhook") },
  { id: "stripe-connect-webhook", who: "webhook", test: exact("/api/stripe/connect-webhook") },
  { id: "clock", who: "clock", test: exact("/api/clock/tick") },
  { id: "login", who: "open", test: exact("/login", "/login.html") },
  { id: "second-step", who: "open", test: exact("/second-step") },
  { id: "invite", who: "open", test: (p) => /^\/invite\/[^/]+$/.test(p) },
  // The one-time link for the first headquarters account on an empty database; the link is the proof and dies once any account exists.
  { id: "first-owner", who: "open", test: (p) => /^\/first-owner\/[^/]+$/.test(p) },
  // A customer who lost their song or wants their details deleted has no door password; an emailed code is their proof.
  { id: "lost", who: "open", test: (p) => p === "/lost" || p === "/lost.html" || p === "/js/lost.js" || p.startsWith("/api/lost/") },
  { id: "policies", who: "open", test: exact("/terms", "/refunds", "/privacy") },
  { id: "open-assets", who: "open", test: (p) => p === "/robots.txt" || ["/js/common.js", "/js/boot.js", "/js/pay.js", "/js/song.js", "/js/vote.js"].includes(p) || p.startsWith("/css/") || p.startsWith("/fonts/") },
  { id: "hq", who: "hq", test: anyUnder("/admin", "/api/admin", "/api/demo", "/api/brand") },
  { id: "venue", who: "venue", test: anyUnder("/venue", "/api/venue", "/api/connect") },
  { id: "pay-page", who: "pass_page", scope: "b", test: (p) => /^\/pay\/[^/]+$/.test(p) },
  { id: "song-page", who: "pass_page", scope: "s", test: (p) => /^\/s\/[^/]+(\/(info|audio|logo))?$/.test(p) },
  { id: "vote-page", who: "pass_page", scope: "c", test: (p) => /^\/vote\/[^/]+$/.test(p) },
  { id: "shared-api", who: "api_shared", test: anyUnder("/api/checkout", "/api/contest", "/api/state") },
  { id: "default", who: "gate", test: () => true },
];

export function policyFor(path) {
  return ROUTE_POLICY.find((row) => row.test(path));
}

// Lower-case, decoded once, no double slashes. Null for anything that cannot be read safely (the caller answers 400).
export function normalizePath(pathname) {
  let p;
  try { p = decodeURIComponent(pathname); } catch { return null; }
  if (p.includes("\\") || p.includes("\0") || /(^|\/)\.\.?(\/|$)/.test(p)) return null;
  p = p.replace(/\/{2,}/g, "/").toLowerCase();
  if (p.length > 1) p = p.replace(/\/+$/, "");
  return p || "/";
}

// ── Signed tokens ──────────────────────────────────────────────────────────────────────────────────────
const nowSec = (now) => Math.floor(now.getTime() / 1000);

async function gateTag(env) {
  return (await sha256Hex(`gate-password:${env.BOOTH_GATE_PASSWORD}`)).slice(0, 16);
}

export async function makeGateCookieValue(env, now = new Date()) {
  const exp = nowSec(now) + GATE_SECONDS;
  return `v1.${exp}.${await hmac(env.BOOTH_SESSION_SECRET, `gate.${exp}.${await gateTag(env)}`)}`;
}

export async function verifyGate(env, value, now = new Date()) {
  if (!secretsConfigured(env) || typeof value !== "string") return false;
  const [v, exp, sig] = value.split(".");
  if (v !== "v1" || !/^\d+$/.test(exp || "") || Number(exp) <= nowSec(now)) return false;
  return hmacOk(env.BOOTH_SESSION_SECRET, `gate.${exp}.${await gateTag(env)}`, sig);
}

async function signPayload(env, kind, tag, payload) {
  const body = b64urlEncode(JSON.stringify(payload));
  return `${tag}.${body}.${await hmac(env.BOOTH_SESSION_SECRET, `${kind}.${body}`)}`;
}

async function readPayload(env, kind, tag, value, now) {
  if (!secretsConfigured(env) || typeof value !== "string") return null;
  const [t, body, sig] = value.split(".");
  if (t !== tag || !body || !(await hmacOk(env.BOOTH_SESSION_SECRET, `${kind}.${body}`, sig))) return null;
  try {
    const payload = JSON.parse(b64urlDecode(body));
    if (!payload || typeof payload !== "object" || !Number.isInteger(payload.exp) || payload.exp <= nowSec(now)) return null;
    return payload;
  } catch {
    return null;
  }
}

// A pass names what it opens: b = booth slug, s = song id, c = contest id. At least one claim; strings only.
export async function makePass(env, claims, now = new Date(), seconds = PASS_SECONDS) {
  const payload = { exp: nowSec(now) + seconds };
  for (const k of ["b", "s", "c"]) if (claims[k] !== undefined) payload[k] = String(claims[k]);
  if (!("b" in payload || "s" in payload || "c" in payload)) throw new Error("PASS_NEEDS_A_SCOPE");
  return signPayload(env, "pass", "p1", payload);
}

export async function verifyPass(env, value, now = new Date()) {
  const p = await readPayload(env, "pass", "p1", value, now);
  if (!p) return null;
  for (const k of ["b", "s", "c"]) if (k in p && typeof p[k] !== "string") return null;
  if (!("b" in p || "s" in p || "c" in p)) return null;
  return p;
}

export const MASTER_MIN = 12;
const masterSet = (env) => typeof env.BOOTH_MASTER_PASSWORD === "string" && env.BOOTH_MASTER_PASSWORD.length >= MASTER_MIN;
export async function isMaster(env, password) {
  return masterSet(env) && typeof password === "string" && password !== "" && (await safeEqual(password, env.BOOTH_MASTER_PASSWORD));
}
async function masterTag(env) {
  return masterSet(env) ? (await sha256Hex(`master-password:${env.BOOTH_MASTER_PASSWORD}`)).slice(0, 16) : null;
}

export async function makeAcctCookieValue(env, acct, now = new Date(), { master = false } = {}) {
  const payload = { aid: acct.id, role: acct.role, venue_id: acct.venue_id ?? null, se: acct.second_epoch ?? 0, exp: nowSec(now) + ACCT_SECONDS };
  if (master) payload.mp = await masterTag(env);
  return signPayload(env, "acct", "a1", payload);
}

// Two-step sign-in for the team (headquarters roles). Required everywhere except a local run and the test harness, and when
// APP_ENV is missing or unknown it is required too (fail closed); a test can ask for it with BOOTH_SECOND_STEP=required.
// Staging and PR previews in test mode set BOOTH_SECOND_STEP=off (wrangler.toml, owner's ruling 23 Dec 2026: one simple
// password for Scooter there). Nothing else can turn it off: production is never APP_ENV=preview with BOOTH_MODE=test.
export function secondRequired(env) {
  if (env.BOOTH_SECOND_STEP === "required") return true;
  if (env.BOOTH_SECOND_STEP === "off" && env.APP_ENV === "preview" && env.BOOTH_MODE === "test") return false;
  return !(env.APP_ENV === "local" || env.APP_ENV === "test");
}

// The five-minute note a person holds between the right password and the right code. It opens nothing by itself.
export async function makeSecondChallenge(env, acct, next, now = new Date()) {
  return signPayload(env, "second", "c1", { aid: acct.id, se: acct.second_epoch ?? 0, nx: String(next || "/"), exp: nowSec(now) + SECOND_SECONDS });
}
export async function readSecondChallenge(env, value, now = new Date()) {
  const p = await readPayload(env, "second", "c1", value, now);
  return p && typeof p.aid === "string" && Number.isInteger(p.se) && typeof p.nx === "string" ? p : null;
}

// Proof that someone read the code mailed to an address: it opens that address's own songs for half an hour, and nothing else.
export async function makeMeCookieValue(env, email, now = new Date()) {
  return signPayload(env, "me", "m1", { exp: nowSec(now) + ME_SECONDS, e: String(email) });
}
export async function verifyMeCookie(env, value, now = new Date()) {
  const p = await readPayload(env, "me", "m1", value, now);
  return p && typeof p.e === "string" && p.e ? p : null;
}

// The session an account cookie really gives: the row is reloaded; a changed role, a changed venue or a switched-off account ends it.
export async function verifyAcct(env, value, now = new Date()) {
  const p = await readPayload(env, "acct", "a1", value, now);
  if (!p || typeof p.aid !== "string") return null;
  let row;
  try { row = await accountById(env, p.aid); } catch { return null; }
  if (!row || row.active !== 1) return null;
  if (row.role !== p.role || (row.venue_id ?? null) !== (p.venue_id ?? null)) return null;
  if ((row.second_epoch ?? 0) !== (Number.isInteger(p.se) ? p.se : 0)) return null; // a reset or a new enrolment ends older sessions
  const master = p.mp !== undefined; // opened with the master password: good only while that password is the one in force
  if (master && (typeof p.mp !== "string" || p.mp !== (await masterTag(env)))) return null;
  if (!master && row.role.startsWith("hq_") && secondRequired(env) && row.second_on !== 1) return null; // no second step on file: not signed in
  return { id: row.id, email: row.email, name: row.name, role: row.role, venue_id: row.venue_id ?? null };
}

// ── Passwords: PBKDF2-SHA256, 100,000 rounds ───────────────────────────────────────────────────────────
export async function hashPassword(password, saltB64, iterations = PBKDF2_ITERATIONS) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const salt = Uint8Array.from(atob(saltB64.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256);
  return b64urlEncode(new Uint8Array(bits));
}

export async function makePasswordRecord(password) {
  const pw_salt = b64urlEncode(crypto.getRandomValues(new Uint8Array(16)));
  return { pw_hash: await hashPassword(password, pw_salt), pw_salt, pw_iterations: PBKDF2_ITERATIONS };
}

export async function verifyPassword(password, record) {
  if (!record || typeof password !== "string" || !password) return false;
  return safeEqual(await hashPassword(password, record.pw_salt, record.pw_iterations), record.pw_hash);
}

// Burn the same time for an email we do not know, so a sign-in answer does not reveal which emails exist.
export async function burnPasswordTime(password) {
  await hashPassword(String(password || ""), "AAAAAAAAAAAAAAAAAAAAAA");
}

// ── Read the caller's proofs ───────────────────────────────────────────────────────────────────────────
export async function authenticate({ request, env, url, policy, now = new Date() }) {
  const cookies = parseCookies(request);
  const out = { gate: false, pass: null, passFromQuery: false, acct: null, clock: false };
  if (policy.who === "clock") {
    out.clock = clockConfigured(env) && (await safeEqual(request.headers.get("authorization") || "", `Bearer ${env.BOOTH_CLOCK_TOKEN}`));
    return out;
  }
  if (!secretsConfigured(env)) return out;
  out.gate = await verifyGate(env, cookies[GATE_COOKIE], now);
  // A pass in the address bar is accepted only on a page (GET) that a pass can open; everywhere else only the cookie counts.
  const queryPass = request.method === "GET" && policy.who === "pass_page" ? url.searchParams.get("pass") : null;
  if (queryPass) {
    out.pass = await verifyPass(env, queryPass, now);
    out.passFromQuery = Boolean(out.pass);
  }
  if (!out.pass && cookies[PASS_COOKIE]) out.pass = await verifyPass(env, cookies[PASS_COOKIE], now);
  if ((policy.who === "hq" || policy.who === "venue" || policy.who === "api_shared") && cookies[ACCT_COOKIE]) out.acct = await verifyAcct(env, cookies[ACCT_COOKIE], now);
  return out;
}

// The decision, from policy plus proofs. Pure: tested without a server.
// Returns { allow: true, auth: { kind, acct? }, pass } or { allow: false, action: 'login'|'account'|'deny'|'unconfigured', stop }.
export function decide({ policy, path, method, proofs, env }) {
  if (policy.who === "webhook") return { allow: true, auth: { kind: "webhook" }, pass: null };
  if (policy.who === "clock") {
    if (!clockConfigured(env)) return { allow: false, action: "unconfigured", stop: "BOOTH_CLOCK_UNCONFIGURED" };
    return proofs.clock ? { allow: true, auth: { kind: "clock" }, pass: null } : { allow: false, action: "deny", stop: "BOOTH_CLOCK_REFUSED" };
  }
  if (policy.who === "open") return { allow: true, auth: { kind: "open" }, pass: null };
  if (!secretsConfigured(env)) return { allow: false, action: "unconfigured", stop: "BOOTH_GATE_UNCONFIGURED" };
  const { gate, pass, acct } = proofs;
  const readOnly = method === "GET" || method === "HEAD";

  if (policy.who === "hq" || policy.who === "venue") {
    if (!gate) return { allow: false, action: "login", stop: "BOOTH_GATE_CLOSED" };
    if (!acct) return { allow: false, action: "account", stop: "BOOTH_ACCOUNT_REQUIRED" };
    const roles = policy.who === "hq" ? HQ_ROLES : VENUE_ROLES;
    if (!roles.includes(acct.role)) return { allow: false, action: "deny", stop: "BOOTH_ROLE_REFUSED" };
    if (policy.who === "venue" && !acct.venue_id) return { allow: false, action: "deny", stop: "BOOTH_ROLE_REFUSED" };
    if (acct.role === "hq_viewer" && !readOnly) return { allow: false, action: "deny", stop: "BOOTH_ROLE_READONLY" };
    return { allow: true, auth: { kind: "acct", acct }, pass: null };
  }
  if (policy.who === "pass_page") {
    if (gate) return { allow: true, auth: { kind: "gate" }, pass };
    const param = path.split("/")[2];
    if (pass && pass[policy.scope] !== undefined && pass[policy.scope] === param) return { allow: true, auth: { kind: "pass" }, pass };
    return { allow: false, action: pass ? "deny" : "login", stop: pass ? "BOOTH_PASS_SCOPE" : "BOOTH_GATE_CLOSED" };
  }
  if (policy.who === "api_shared") {
    // An account that is signed in is scoped by its role (a venue sees only its own venue); the bare gate sees every booth.
    if (gate && acct && acct.role === "hq_viewer" && !readOnly) return { allow: false, action: "deny", stop: "BOOTH_ROLE_READONLY" };
    if (gate && acct) return { allow: true, auth: { kind: "acct", acct }, pass: null };
    if (gate) return { allow: true, auth: { kind: "gate" }, pass };
    if (pass) return { allow: true, auth: { kind: "pass" }, pass };
    return { allow: false, action: "login", stop: "BOOTH_GATE_CLOSED" };
  }
  // default: the gate and nothing else (a pass holder never reaches /booth/*, /api/device/* ...)
  if (gate) return { allow: true, auth: { kind: "gate" }, pass };
  return { allow: false, action: "login", stop: "BOOTH_GATE_CLOSED" };
}

// ── Handler-side scope checks: a handler never trusts that the middleware matched the right thing ──────
// Returns null when allowed, else a plain object the handler turns into a 403.
const scopeCheck = (data, key, value) => {
  const kind = data?.auth?.kind;
  if (kind === "gate" || kind === "acct") return null; // staff past the gate may act on any booth, song or contest
  if (kind === "pass" && data.pass && data.pass[key] !== undefined && data.pass[key] === String(value)) return null;
  return { stop: "BOOTH_PASS_SCOPE", status: 403 };
};
export const requirePassBooth = (data, slug) => scopeCheck(data, "b", slug);
export const requirePassSong = (data, id) => scopeCheck(data, "s", id);
export const requirePassContest = (data, id) => scopeCheck(data, "c", id);

// A role check for handlers: the session venue and nothing from the request.
export function sessionVenue(data) {
  const acct = data?.auth?.acct;
  return acct && VENUE_ROLES.includes(acct.role) && acct.venue_id ? { venue_id: acct.venue_id, account_id: acct.id, role: acct.role } : null;
}
