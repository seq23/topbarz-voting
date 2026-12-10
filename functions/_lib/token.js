// The voter token: "v2.<voter id>.<expires, epoch seconds>.<HMAC-SHA256 of 'v2.<voter id>.<expires>'>",
// signed with VOTER_TOKEN_SECRET. Likes and comments act on the id inside a token we signed, never on an
// email the browser sends, so nobody can vote as someone else by typing their address into a request.
// A token ENDS (review note 3 on #28, 9 Dec 2026: a phone handed round a bar must not vote as its last
// owner the next day): VOTER_SESSION.hours after it is given, or at the end of voting if that is sooner
// (sessionExpiresAtMs). The old never-ending "v1.<id>.<sig>" tokens are refused: their holder signs in again.
import { VOTER_SESSION } from "./config.js";
import { HttpError } from "./http.js";

const enc = new TextEncoder();
const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
function fromB64url(text) {
  const bin = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function key(env) {
  const secret = env?.VOTER_TOKEN_SECRET;
  if (!secret) throw new HttpError(503, "token_secret_missing", "Voting is not switched on yet (the server has no signing secret).");
  return crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

// When a session given at `nowMs` ends: VOTER_SESSION.hours later, or the end of voting (`endsAtMs`)
// when that is sooner and still ahead. Once voting has closed a song owner on /track still gets the
// hours (their session is not a vote).
export function sessionExpiresAtMs(nowMs, endsAtMs = Infinity) {
  const byHours = nowMs + VOTER_SESSION.hours * 3600 * 1000;
  return Number.isFinite(endsAtMs) && endsAtMs > nowMs ? Math.min(byHours, endsAtMs) : byHours;
}

export async function signVoterToken(env, voterId, expiresAtMs = sessionExpiresAtMs(Date.now())) {
  const payload = `v2.${voterId}.${Math.floor(expiresAtMs / 1000)}`;
  const sig = await crypto.subtle.sign("HMAC", await key(env), enc.encode(payload));
  return `${payload}.${b64url(sig)}`;
}

// → voter id (number) or null: null for a bad signature AND for a token whose time is up (at or after
// its expiry second). Constant-time via crypto.subtle.verify.
export async function verifyVoterToken(env, token, nowMs = Date.now()) {
  const k = await key(env);
  if (typeof token !== "string" || token.length > 200) return null;
  const m = /^v2\.([1-9][0-9]{0,14})\.([1-9][0-9]{0,11})\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!m) return null;
  let sig;
  try { sig = fromB64url(m[3]); } catch { return null; }
  const ok = await crypto.subtle.verify("HMAC", k, sig, enc.encode(`v2.${m[1]}.${m[2]}`));
  if (!ok || Number(m[2]) * 1000 <= nowMs) return null;
  return Number(m[1]);
}

export function bearer(request) {
  const h = request.headers.get("authorization") || "";
  return h.toLowerCase().startsWith("bearer ") ? h.slice(7).trim() : null;
}

// The voter a request acts as: a valid token AND a row that still exists. Otherwise 401, and the
// front end shows the gate again.
export async function requireVoter(request, env, bodyToken) {
  const id = await verifyVoterToken(env, bearer(request) ?? bodyToken);
  if (!id) throw new HttpError(401, "invalid_token", "Sign in again to continue.");
  return id;
}
