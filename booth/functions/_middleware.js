// Every request passes here first: (1) the test-mode guard, (2) the route policy (gate, pass, role), (3) the handler.
// All answers carry X-Robots-Tag: noindex. The only route that skips the gate is Stripe's webhook (it signs its own calls), and
// even that route goes through the guard first.
import { stopSales } from "./_lib/live/gate.js";
import { ACCT_COOKIE, PASS_COOKIE, PASS_SECONDS, authenticate, decide, normalizePath, policyFor } from "./_lib/core/auth.js";
import { checkGuard, isLive, STOPS } from "./_lib/core/guard.js";
import { NOINDEX, cookieHeader, isApiPath, json, redirect, stopResponse } from "./_lib/core/http.js";

const page = (title, body, status, extra = "") =>
  new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>${title}</title>` +
      `<style>body{margin:0;min-height:100vh;display:grid;place-items:center;font:18px/1.5 system-ui,sans-serif;background:#111;color:#f4f4f4;text-align:center;padding:24px}@media(prefers-color-scheme:light){body{background:#fafafa;color:#161616}}h1{font-size:2rem;margin:0 0 8px}p{margin:0;opacity:.8;max-width:30rem}.test{margin:0 0 16px;font-size:.875rem}a{display:inline-flex;align-items:center;min-height:44px;margin-top:24px;color:inherit;font-size:.875rem;opacity:.7}</style></head>` +
      `<body><main>${extra ? extra.label : ""}<h1>${title}</h1><p>${body}</p>${extra ? extra.after : ""}</main></body></html>`,
    { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": NOINDEX } },
  );

// A guest holds a link or a code from the booth, never the booth password. A guest page that will not open says what to do next
// (it never sends them to the staff password), by what the address was for: b = paying, s = a song, c = a vote.
const GUEST = {
  b: ["Scan the code again", "This payment page has run out, or the address is not complete. Scan the code on the booth screen again, or ask the bar staff. If you already paid, tell the bar staff before you pay again."],
  s: ["This link does not open", "A song opens only with its full private link, and links run out. Open the full link you were given again, or ask the bar staff."],
  c: ["Scan the code again", "This voting page has run out, or the address is not complete. Scan the code on the booth screen again, or ask the bar staff."],
};
const GUEST_REFUSAL = "This link or code has run out. Scan the code on the booth screen again, or ask the bar staff.";

// The staff still have their way in, one quiet link below: signing in is the same page and the same password as before.
const guestPage = (env, scope, status, next) =>
  page(GUEST[scope][0], GUEST[scope][1], status, {
    label: env.BOOTH_MODE === "live" ? "" : '<p class="test" role="status">TEST MODE: nothing here is real money</p>',
    after: `<a href="/login?next=${next}">Booth staff: sign in</a>`,
  });

const withNoindex = (res) => {
  const out = new Response(res.body, res);
  out.headers.set("x-robots-tag", NOINDEX);
  return out;
};

// A mismatch between the key, the environment, the secrets and the database latches the switch off: a person turns it on again.
// A database that did not answer only refuses that request; a long outage stops sales through the dead-clock rule.
const LATCHES = new Set([STOPS.LIVE_KEY, STOPS.LIVE_ENV, STOPS.KEY_NOT_LIVE, STOPS.WEBHOOK_SECRET_MISSING, STOPS.META_MISSING, STOPS.DB_NOT_LIVE]);

// A live page says it is live in its own <html> tag, so no screen calls real money a test. No mark means test.
const markLive = async (res) => {
  // 204, 205, 304 and an empty answer are never rebuilt: a new Response with a body on those statuses throws.
  if (!res.body || [204, 205, 304].includes(res.status) || !(res.headers.get("content-type") || "").startsWith("text/html")) return res;
  const headers = new Headers(res.headers);
  headers.delete("content-length");
  headers.delete("etag"); // the test page and the live page are not the same page
  return new Response((await res.text()).replace("<html", '<html data-mode="live"'), { status: res.status, headers });
};

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const api = isApiPath(url.pathname);

  // 1. The guard, first on every route.
  const guard = await checkGuard(env);
  if (!guard.ok) {
    if (env.BOOTH_MODE === "live" && LATCHES.has(guard.stop)) context.waitUntil?.(stopSales(env, `the safety check failed (${guard.stop})`).catch(() => false));
    if (guard.stop === STOPS.CLOSED && !api) return page("Coming soon", "The Top Barz booth is on its way.", 200);
    return stopResponse(guard.stop, guard.status, guard.reason);
  }

  // 2. The route policy.
  const path = normalizePath(url.pathname);
  if (path === null) return stopResponse("BOOTH_BAD_PATH", 400, "that address cannot be read");
  const policy = policyFor(path);
  if (path === "/robots.txt") return new Response("User-agent: *\nDisallow: /\n", { headers: { "content-type": "text/plain; charset=utf-8", "x-robots-tag": NOINDEX } });

  const proofs = await authenticate({ request, env, url, policy });
  const verdict = decide({ policy, path, method: request.method, proofs, env });

  if (!verdict.allow) {
    if (verdict.action === "unconfigured") return stopResponse(verdict.stop, 503, "the door is not set up yet");
    const status = verdict.action === "deny" ? 403 : 401;
    // The pages a guest has open call these routes: a refusal there is read by a guest, so it says what a guest can do.
    if (api) return stopResponse(verdict.stop, status, verdict.action === "deny" ? "not allowed" : policy.who === "api_shared" ? GUEST_REFUSAL : "sign in first");
    const back = new URL(url);
    back.searchParams.delete("pass"); // a pass that failed is never copied into the sign-in address
    const next = encodeURIComponent(back.pathname + back.search);
    if (policy.who === "pass_page" && (request.method === "GET" || request.method === "HEAD")) {
      // The song page asks for its song's details by script: that answer is read as data, not as a page.
      if (path.endsWith("/info")) return stopResponse(verdict.stop, status, GUEST_REFUSAL);
      return guestPage(env, policy.scope, status, next);
    }
    if (verdict.action === "deny") return page("Not allowed", "This link or account cannot open this page.", 403);
    return redirect(`/login?next=${next}${verdict.action === "account" ? "&step=account" : ""}`);
  }

  context.data = context.data || {};
  context.data.auth = verdict.auth;
  context.data.pass = verdict.pass;
  context.data.policy = policy.id;

  // 3. A valid ?pass= on a page is swapped for an HttpOnly cookie, and the address is cleaned.
  if (proofs.passFromQuery && !api) {
    const clean = new URL(url);
    clean.searchParams.delete("pass");
    const seconds = Math.max(60, Math.min(PASS_SECONDS, proofs.pass.exp - Math.floor(Date.now() / 1000)));
    return redirect(clean.pathname + clean.search, 302, { "set-cookie": cookieHeader(PASS_COOKIE, new URL(request.url).searchParams.get("pass"), { maxAgeSeconds: seconds, url: request.url }) });
  }

  const res = await context.next();
  return withNoindex(isLive(env) ? await markLive(res) : res);
}
