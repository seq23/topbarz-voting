// The sign-in form posts here (two plain forms, no script needed): step=gate (the shared password) then step=account (email +
// password). Wrong answers go back to /login?e=<code>; nothing here says which part was wrong. Ten failures in 15 minutes from one
// caller lock that caller out for the rest of the window (counted from audit_log). The master password (core/auth.js) is right at
// both steps: it opens the door, and with the email of any active account it opens that account with no second step.
import { ACCT_SECONDS, GATE_SECONDS, GATE_COOKIE, ACCT_COOKIE, burnPasswordTime, isMaster, makeAcctCookieValue, makeGateCookieValue, secondRequired, secretsConfigured, verifyGate, verifyPassword } from "./_lib/core/auth.js";
import { sendToSecondStep } from "./_lib/team/second.js";
import { accountByEmail, audit, countFailedLogins, touchLogin } from "./_lib/core/db.js";
import { cookieHeader, parseCookies, readForm, redirect, safeEqual, safeNext, sha256Hex } from "./_lib/core/http.js";
import { methods } from "./_lib/core/router.js";
import { firstBoothSlug } from "./_lib/state/db.js";

export const MAX_FAILS = 10;
export const WINDOW_MS = 15 * 60 * 1000;

const back = (code, next, step) => {
  const q = new URLSearchParams({ e: code });
  if (next && next !== "/") q.set("next", next);
  if (step) q.set("step", step);
  return redirect(`/login?${q}`, 303);
};

async function callerKey(request) {
  return (await sha256Hex(`caller:${request.headers.get("cf-connecting-ip") || "unknown"}`)).slice(0, 24);
}

async function post({ request, env }) {
  const form = await readForm(request);
  if (!form) return back("bad");
  // Sign out: ends the account sign-in on this device. The shared door password stays, so a booth iPad keeps its door page.
  if (form.get("step") === "signout") {
    return redirect("/login?step=account", 303, { "set-cookie": cookieHeader(ACCT_COOKIE, "", { clear: true, url: request.url }) });
  }
  const next = safeNext(form.get("next") || "/", request.url);
  const step = form.get("step") === "account" ? "account" : "gate";
  if (!secretsConfigured(env)) return back("unconfigured", next, step);

  const who = await callerKey(request);
  const now = new Date();
  try {
    if ((await countFailedLogins(env, who, new Date(now.getTime() - WINDOW_MS).toISOString())) >= MAX_FAILS) return back("locked", next, step);
  } catch {
    return back("unavailable", next, step); // cannot count, so cannot let anyone try
  }
  const fail = async () => {
    try { await audit(env, { action: "login_failed", target: who, detail: { step } }); } catch { /* the refusal stands */ }
    return back("wrong", next, step);
  };

  if (step === "gate") {
    const password = form.get("password") || "";
    if (!password || !((await safeEqual(password, env.BOOTH_GATE_PASSWORD)) || (await isMaster(env, password)))) return fail();
    const value = await makeGateCookieValue(env, now);
    let to = next;
    if (to === "/") {
      try { const slug = await firstBoothSlug(env); if (slug) to = `/booth/${slug}`; } catch { /* the home page still works */ }
    }
    return redirect(to, 303, { "set-cookie": cookieHeader(GATE_COOKIE, value, { maxAgeSeconds: GATE_SECONDS, url: request.url }) });
  }

  // step === "account": the gate cookie must already be there (the middleware does not guard /login, so check it here).
  if (!(await verifyGate(env, parseCookies(request)[GATE_COOKIE], now))) return back("gate", next, "gate");
  const email = String(form.get("email") || "").trim().toLowerCase();
  const password = form.get("password") || "";
  const acct = email && email.length < 255 ? await accountByEmail(env, email).catch(() => null) : null;
  if (!acct || acct.active !== 1) { await burnPasswordTime(password); return fail(); }
  const own = await verifyPassword(password, acct);
  const master = !own && (await isMaster(env, password));
  if (!own && !master) return fail();
  if (!master && acct.role.startsWith("hq_") && secondRequired(env)) {
    // Headquarters: the password alone opens nothing. The person goes on to the second step, which makes the session.
    await audit(env, { actor_account_id: acct.id, actor_role: acct.role, action: "password_ok", target: acct.id });
    return sendToSecondStep(env, acct, next, request.url, now);
  }
  await touchLogin(env, acct.id, now.toISOString());
  await audit(env, { actor_account_id: acct.id, actor_role: acct.role, action: "login", target: acct.id, ...(master ? { detail: { master: true } } : {}) });
  const value = await makeAcctCookieValue(env, acct, now, { master });
  const home = acct.role.startsWith("hq_") ? "/admin" : "/venue";
  return redirect(next === "/" ? home : next, 303, { "set-cookie": cookieHeader(ACCT_COOKIE, value, { maxAgeSeconds: ACCT_SECONDS, url: request.url }) });
}

export const onRequest = methods({ GET: (context) => context.next(), POST: post });
