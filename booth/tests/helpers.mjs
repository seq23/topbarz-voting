// A real local D1 and R2 (Miniflare, in memory) with the booth migrations applied, and a way to send a request through the
// middleware exactly as Pages would: guard, route policy, then the matching function.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { getPlatformProxy } from "wrangler";
import { onRequest as middleware } from "../functions/_middleware.js";
import { buildSeedSql } from "../scripts/lib/seed-sql.mjs";
import { makeGateCookieValue, makeAcctCookieValue, makePass } from "../functions/_lib/core/auth.js";

export const ROOT = path.resolve(import.meta.dirname, "..");
export const SECRET = "test-session-secret-not-real";
export const GATE_PASSWORD = "test-gate-password-not-real";
export const HQ_PASSWORD = "test-hq-password-not-real";
export const VENUE_PASSWORD = "test-venue-password-not-real";

// SQL files are split on ";" except inside a BEGIN ... END trigger body.
export function splitSql(sql) {
  const text = sql.replace(/--.*$/gm, "");
  const out = [];
  let cur = "";
  let depth = 0;
  for (const part of text.split(/(;)/)) {
    if (part === ";") {
      if (depth === 0) { if (cur.trim()) out.push(cur.trim()); cur = ""; } else cur += part;
      continue;
    }
    cur += part;
    for (const w of part.toUpperCase().match(/\b(BEGIN|END|CASE)\b/g) || []) {
      if (w === "BEGIN" || w === "CASE") depth += 1;
      else depth -= 1;
    }
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

const ASSETS = {
  fetch: async (req) => {
    const p = new URL(req.url).pathname;
    if (p === "/booth.html" || p === "/booth") return new Response("<!doctype html><title>booth</title>", { headers: { "content-type": "text/html" } });
    return new Response("asset:" + p, { status: 200 });
  },
};

export async function makeEnv(extra = {}, { seed = true } = {}) {
  const proxy = await getPlatformProxy({ configPath: path.join(ROOT, "wrangler.toml"), persist: false });
  const dir = path.join(ROOT, "migrations");
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    for (const stmt of splitSql(fs.readFileSync(path.join(dir, file), "utf8"))) await proxy.env.DB.prepare(stmt).run();
  }
  const env = { DB: proxy.env.DB, MEDIA: proxy.env.MEDIA, ASSETS, APP_ENV: "test", BOOTH_MODE: "test", BOOTH_SESSION_SECRET: SECRET, BOOTH_GATE_PASSWORD: GATE_PASSWORD, ...extra };
  if (seed) await seedExample(env);
  return { env, dispose: () => proxy.dispose() };
}

export async function seedExample(env, { passwords = { hq_owner: HQ_PASSWORD, venue_owner: VENUE_PASSWORD } } = {}) {
  const data = JSON.parse(fs.readFileSync(path.join(ROOT, "seed", "example.json"), "utf8"));
  for (const stmt of await buildSeedSql(data, { passwords })) await env.DB.prepare(stmt).run();
}

// Every file under functions/ is a route, found the way Pages finds it (index.js, [param].js), so a new route needs no edit here.
const FN = path.join(ROOT, "functions");
const ROUTES = [];
for (const file of fs.readdirSync(FN, { recursive: true }).map(String).filter((f) => f.endsWith(".js") && !f.split(path.sep).some((p) => p.startsWith("_")))) {
  const names = [];
  const parts = file.replace(/\.js$/, "").split(path.sep).filter((p, i, all) => !(p === "index" && i === all.length - 1));
  const pattern = parts.map((p) => { const m = p.match(/^\[(\w+)\]$/); if (m) { names.push(m[1]); return "([^/]+)"; } return p; }).join("/");
  ROUTES.push([new RegExp(`^/${pattern}/?$`), (await import(pathToFileURL(path.join(FN, file)).href)).onRequest, names]);
}
ROUTES.sort((a, b) => a[2].length - b[2].length); // a fixed name wins over a [param]

// send(env, { method, path, headers, body, form, cookies }) -> { status, body, text, headers }
export async function send(env, { method = "GET", path: p = "/", headers = {}, body, form, cookies = {}, ip = "198.51.100.7", origin = "https://booth.test" } = {}) {
  const h = new Headers({ "cf-connecting-ip": ip, ...headers });
  const cookie = Object.entries(cookies).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join("; ");
  if (cookie) h.set("cookie", cookie);
  let payload;
  if (form) { h.set("content-type", "application/x-www-form-urlencoded"); payload = new URLSearchParams(form).toString(); }
  else if (body !== undefined) { if (!(body instanceof Uint8Array)) h.set("content-type", "application/json"); payload = typeof body === "string" || body instanceof Uint8Array ? body : JSON.stringify(body); }
  const request = new Request(`${origin}${p}`, { method, headers: h, body: payload });
  const pending = [];
  const url = new URL(request.url);
  const next = async () => {
    for (const [re, handler, names] of ROUTES) {
      const m = url.pathname.match(re);
      if (m) {
        const params = {};
        (names || []).forEach((n, i) => { params[n] = decodeURIComponent(m[i + 1]); });
        return handler({ request, env, params, data: context.data, waitUntil: (x) => pending.push(x), next: () => env.ASSETS.fetch(request) });
      }
    }
    return env.ASSETS.fetch(request);
  };
  const context = { request, env, params: {}, data: {}, waitUntil: (x) => pending.push(x), next };
  const res = await middleware(context);
  await Promise.all(pending);
  const bytes = new Uint8Array(await res.arrayBuffer());
  const text = new TextDecoder().decode(bytes);
  let parsed = null;
  try { parsed = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, body: parsed, text, bytes, headers: res.headers };
}

export const gateCookie = (env, now) => makeGateCookieValue(env, now);
export const passCookie = (env, claims, now, seconds) => makePass(env, claims, now, seconds);
export async function acctCookie(env, email) {
  const row = await env.DB.prepare("SELECT id, role, venue_id FROM accounts WHERE email = ?1").bind(email).first();
  return makeAcctCookieValue(env, row);
}
export const setCookieValue = (res, name) => {
  const all = res.headers.getSetCookie ? res.headers.getSetCookie() : [res.headers.get("set-cookie")].filter(Boolean);
  const hit = all.find((c) => c.startsWith(`${name}=`));
  return hit ? hit.split(";")[0].slice(name.length + 1) : null;
};
