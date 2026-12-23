// Small web helpers shared by every route: JSON answers, cookies, base64url, hashing and constant-time compares.
// No SQL in here (hygiene.test.mjs: SQL lives only in db.js modules).

const enc = new TextEncoder();
const dec = new TextDecoder();

export const NOINDEX = "noindex, nofollow";

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-robots-tag": NOINDEX, ...headers },
  });
}

// A named stop: the answer always carries the stop's name so a person (and a test) can see exactly why.
export function stopResponse(stop, status, message, extra = {}) {
  return json({ ok: false, stop, error: stop, message, ...extra }, status);
}

export function redirect(location, status = 302, headers = {}) {
  return new Response(null, { status, headers: { location, "cache-control": "no-store", "x-robots-tag": NOINDEX, ...headers } });
}

export function b64urlEncode(input) {
  const bytes = typeof input === "string" ? enc.encode(input) : input;
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function b64urlDecodeBytes(str) {
  const pad = "=".repeat((4 - (str.length % 4)) % 4);
  const bin = atob(str.replace(/-/g, "+").replace(/_/g, "/") + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export const b64urlDecode = (str) => dec.decode(b64urlDecodeBytes(str));

// Constant-time string compare (both sides hashed to the same length first, so length does not leak).
export async function safeEqual(a, b) {
  const [ha, hb] = await Promise.all([sha256Bytes(String(a)), sha256Bytes(String(b))]);
  let diff = 0;
  for (let i = 0; i < ha.length; i++) diff |= ha[i] ^ hb[i];
  return diff === 0;
}

export async function sha256Bytes(text) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(text)));
}

export async function sha256Hex(text) {
  return [...(await sha256Bytes(text))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function hmacKey(secret) {
  return crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

export async function hmac(secret, message) {
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(secret), enc.encode(message));
  return b64urlEncode(new Uint8Array(sig));
}

export async function hmacOk(secret, message, sig) {
  if (typeof sig !== "string" || !sig) return false;
  return safeEqual(await hmac(secret, message), sig);
}

export function randomToken(bytes = 32) {
  return b64urlEncode(crypto.getRandomValues(new Uint8Array(bytes)));
}

export const newId = (prefix) => `${prefix}_${randomToken(12)}`;

export function parseCookies(request) {
  const out = {};
  for (const part of (request.headers.get("cookie") || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

// A cookie is always Secure, except for plain http on this machine's own loopback address (local dev and the browser tests: WebKit
// refuses a Secure cookie over http, Chromium allows it). Every deployed address is https, so a deployed cookie is always Secure.
export function isLoopbackHttp(requestUrl) {
  try {
    const u = new URL(requestUrl);
    return u.protocol === "http:" && (u.hostname === "127.0.0.1" || u.hostname === "localhost" || u.hostname === "[::1]");
  } catch { return false; }
}

export function cookieHeader(name, value, { maxAgeSeconds, clear = false, url } = {}) {
  const parts = [`${name}=${clear ? "" : value}`, "Path=/", "HttpOnly", ...(url && isLoopbackHttp(url) ? [] : ["Secure"]), "SameSite=Lax"];
  parts.push(`Max-Age=${clear ? 0 : Math.max(0, Math.floor(maxAgeSeconds))}`);
  return parts.join("; ");
}

// Only a same-site path may be a `next` target. Browsers drop tab, CR and LF from an address and read "\" as "/", so "/<tab>/host" is
// "//host" to them: any control character or backslash is refused, then the address is parsed the way a browser would, against the
// request's own origin. The parsed path is checked too ("/.//host" parses to "//host") and is what we send.
export function safeNext(value, requestUrl, fallback = "/") {
  if (typeof value !== "string" || value.length > 300) return fallback;
  if (!/^\/(?!\/)/.test(value) || /[\u0000-\u001f\u007f\\]/.test(value)) return fallback;
  try {
    const { origin } = new URL(requestUrl);
    const to = new URL(value, origin);
    if (to.origin !== origin || to.pathname.startsWith("//")) return fallback;
    return to.pathname + to.search + to.hash;
  } catch { return fallback; }
}

export const isApiPath = (path) => path === "/api" || path.startsWith("/api/");

// A small, capped JSON body: a caller who lies about size gets a refusal, never a huge read.
export async function readJson(request, maxBytes = 16 * 1024) {
  const len = Number(request.headers.get("content-length") || 0);
  if (len > maxBytes) return { error: "too_large" };
  const text = await request.text();
  if (text.length > maxBytes) return { error: "too_large" };
  try {
    const value = JSON.parse(text || "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? { value } : { error: "bad_json" };
  } catch {
    return { error: "bad_json" };
  }
}

export async function readForm(request, maxBytes = 8 * 1024) {
  const text = await request.text();
  if (text.length > maxBytes) return null;
  return new URLSearchParams(text);
}
