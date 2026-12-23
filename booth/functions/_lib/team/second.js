// The second step of sign-in for the team: a six-digit code from an authenticator app (RFC 6238: HMAC-SHA1, 30 seconds, 6 digits).
// No secret is stored. A person's secret is derived from the server's signing secret, their id and second_epoch (bumped on
// reset), so a reset gives a brand-new secret and the old app stops working. Each code works once: the newest
// step used is kept per person and a code at or before it is refused. Wrong codes are counted per person and per caller.
import { SECOND_COOKIE, SECOND_SECONDS, makeSecondChallenge } from "../core/auth.js";
import { cookieHeader } from "../core/http.js";
import { qrMatrix } from "../../../public/js/qr.js";

// After a right password (or a redeemed invite) for a headquarters person: hold them at the second step, signed in to nothing yet.
export async function sendToSecondStep(env, acct, next, requestUrl, now, extraCookies = []) {
  const headers = new Headers({ location: "/second-step", "cache-control": "no-store" });
  for (const c of extraCookies) headers.append("set-cookie", c);
  headers.append("set-cookie", cookieHeader(SECOND_COOKIE, await makeSecondChallenge(env, acct, next, now), { maxAgeSeconds: SECOND_SECONDS, url: requestUrl }));
  return new Response(null, { status: 303, headers });
}

export const STEP_SECONDS = 30;
export const CODE_DIGITS = 6;
export const MAX_WRONG = 5;
export const WRONG_WINDOW_MS = 15 * 60 * 1000;
export const ISSUER = "Top Barz booth";

const enc = new TextEncoder();
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32(bytes) {
  let bits = 0, value = 0, out = "";
  for (const b of bytes) {
    value = (value << 8) | b; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

async function hmacBytes(algorithm, keyBytes, data) {
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: algorithm }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, data));
}

export async function secretFor(env, accountId, epoch) {
  if (!env.BOOTH_SESSION_SECRET) throw new Error("no signing secret");
  return (await hmacBytes("SHA-256", enc.encode(env.BOOTH_SESSION_SECRET), enc.encode(`second-step.${accountId}.${epoch}`))).slice(0, 20);
}

export async function codeAt(secret, step) {
  const counter = new Uint8Array(8);
  new DataView(counter.buffer).setUint32(4, step >>> 0);
  new DataView(counter.buffer).setUint32(0, Math.floor(step / 2 ** 32));
  const mac = await hmacBytes("SHA-1", secret, counter);
  const o = mac[mac.length - 1] & 15;
  const bin = ((mac[o] & 0x7f) << 24) | (mac[o + 1] << 16) | (mac[o + 2] << 8) | mac[o + 3];
  return String(bin % 10 ** CODE_DIGITS).padStart(CODE_DIGITS, "0");
}

export const stepOf = (now) => Math.floor(now.getTime() / 1000 / STEP_SECONDS);

// The step a typed code matches (one step either side of now, for a slow clock), newer than lastStep; else null.
export async function matchStep(secret, typed, now, lastStep) {
  const code = String(typed || "").replace(/\s+/g, "");
  if (!/^\d{6}$/.test(code)) return null;
  let hit = null;
  for (const step of [stepOf(now) - 1, stepOf(now), stepOf(now) + 1]) {
    if ((await codeAt(secret, step)) === code && step > lastStep && (hit === null || step > hit)) hit = step;
  }
  return hit;
}

export const otpauthUri = (email, secret) =>
  `otpauth://totp/${encodeURIComponent(ISSUER)}:${encodeURIComponent(email)}?secret=${base32(secret)}&issuer=${encodeURIComponent(ISSUER)}&algorithm=SHA1&digits=${CODE_DIGITS}&period=${STEP_SECONDS}`;

// The QR for the authenticator app, drawn here (black on white, with its quiet border) so no script has to run on the page.
export function qrSvgString(text, label) {
  const m = qrMatrix(text), size = m.length + 8;
  const d = m.flatMap((row, y) => row.map((on, x) => (on ? `M${x + 4} ${y + 4}h1v1h-1z` : ""))).join("");
  return `<svg class="qr-svg" viewBox="0 0 ${size} ${size}" role="img" aria-label="${label}" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#fff"/><path fill="#000" d="${d}"/></svg>`;
}

export const groupedSecret = (secret) => base32(secret).match(/.{1,4}/g).join(" ");

// ── The database side ─────────────────────────────────────────────────────────────────────────────────
export const secondRow = (env, id) => env.DB.prepare("SELECT id, email, name, role, venue_id, active, second_on, second_epoch, second_last_step FROM accounts WHERE id = ?1").bind(id).first();

export async function wrongCount(env, accountId, sinceIso) {
  const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'second_step_failed' AND target = ?1 AND created_at >= ?2").bind(accountId, sinceIso).first();
  return Number(row?.n ?? 0);
}

// Use a step once. True only for the call that moved second_last_step forward (two codes typed together cannot both win).
export async function useStep(env, accountId, epoch, step) {
  const res = await env.DB.prepare("UPDATE accounts SET second_last_step = ?3 WHERE id = ?1 AND second_epoch = ?2 AND second_last_step < ?3").bind(accountId, epoch, step).run();
  return (res.meta?.changes ?? 0) === 1;
}

// First proof of the authenticator app: switch it on (the secret stays the same). True for the one call that did it.
export async function enrol(env, accountId, epoch, step) {
  const res = await env.DB.prepare("UPDATE accounts SET second_on = 1, second_last_step = ?3 WHERE id = ?1 AND second_epoch = ?2 AND second_on = 0 AND second_last_step < ?3").bind(accountId, epoch, step).run();
  return (res.meta?.changes ?? 0) === 1;
}

// An owner's reset: the authenticator app stops working, every session ends, the person enrols again at their next sign-in.
export async function reset(env, accountId) {
  const res = await env.DB.prepare("UPDATE accounts SET second_on = 0, second_epoch = second_epoch + 1, second_last_step = 0 WHERE id = ?1").bind(accountId).run();
  return (res.meta?.changes ?? 0) === 1;
}
