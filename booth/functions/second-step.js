// The second step of sign-in for headquarters roles: enter the six-digit code from the authenticator app. A person who has not set
// the app up yet sees the QR and the key and proves the app with its first code. Nothing opens until a code is right: the cookie
// held here is a five-minute note, and the real session is made only by this route.
import { ACCT_COOKIE, ACCT_SECONDS, GATE_COOKIE, SECOND_COOKIE, makeAcctCookieValue, readSecondChallenge, secondRequired, verifyGate } from "./_lib/core/auth.js";
import { audit, countFailedLogins, touchLogin } from "./_lib/core/db.js";
import { cookieHeader, parseCookies, readForm, safeNext, sha256Hex } from "./_lib/core/http.js";
import { methods } from "./_lib/core/router.js";
import { esc, shell } from "./_lib/team/invite.js";
import * as second from "./_lib/team/second.js";

const MAX_CALLER_FAILS = 10;
const WINDOW_MS = second.WRONG_WINDOW_MS;

const callerKey = async (request) => (await sha256Hex(`caller:${request.headers.get("cf-connecting-ip") || "unknown"}`)).slice(0, 24);
const toLogin = (code) => new Response(null, { status: 303, headers: { location: `/login?step=account&e=${code}`, "cache-control": "no-store" } });

async function load({ request, env }, now) {
  if (!secondRequired(env)) return { stop: toLogin("wrong") };
  const cookies = parseCookies(request);
  if (!(await verifyGate(env, cookies[GATE_COOKIE], now))) return { stop: toLogin("gate") };
  const challenge = await readSecondChallenge(env, cookies[SECOND_COOKIE], now);
  if (!challenge) return { stop: toLogin("expired") };
  let row;
  try { row = await second.secondRow(env, challenge.aid); } catch { return { stop: toLogin("unavailable") }; }
  if (!row || row.active !== 1 || !row.role.startsWith("hq_") || (row.second_epoch ?? 0) !== challenge.se) return { stop: toLogin("expired") };
  return { challenge, row };
}

async function page(env, row, { error = null, status = 200 } = {}) {
  const enrolled = row.second_on === 1;
  const head = `<p class="shell-sub">${enrolled ? "Enter your code" : "Set up your second step"}</p>`;
  const err = error ? `<p class="form-error" role="alert">${esc(error)}</p>` : "";
  let setup = "";
  if (!enrolled) {
    const secret = await second.secretFor(env, row.id, row.second_epoch ?? 0);
    const uri = second.otpauthUri(row.email, secret);
    setup = `<p>Headquarters needs a second step. Open an authenticator app on your phone (any one that makes six-digit codes), add an account, scan this picture or type the key, then enter the code it shows.</p>` +
      `<div class="qr-box">${second.qrSvgString(uri, "Authenticator setup code")}</div>` +
      `<p>Or type this key: <b translate="no">${esc(second.groupedSecret(secret))}</b></p>`;
  }
  const form = `<form class="card" method="post" action="/second-step"><label class="field"><span>Six-digit code</span><input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]{6,7}" maxlength="7" required autofocus></label>` +
    `<button class="btn" type="submit">${enrolled ? "Sign in" : "Confirm and sign in"}</button></form>`;
  return shell(enrolled ? "Enter your code" : "Set up your second step", head + err + setup + form + `<a class="link-btn" href="/login?step=account">Start again</a>`, status);
}

async function get(context) {
  const got = await load(context, new Date());
  return got.stop || page(context.env, got.row);
}

async function post(context) {
  const { request, env } = context;
  const now = new Date();
  const got = await load(context, now);
  if (got.stop) return got.stop;
  const { row, challenge } = got;
  const form = await readForm(request);
  if (!form) return page(env, row, { error: "That could not be read. Try again.", status: 400 });
  const who = await callerKey(request);
  const since = new Date(now.getTime() - WINDOW_MS).toISOString();
  try {
    if ((await countFailedLogins(env, who, since)) >= MAX_CALLER_FAILS || (await second.wrongCount(env, row.id, since)) >= second.MAX_WRONG) {
      return page(env, row, { error: "Too many tries. Wait a few minutes.", status: 429 });
    }
  } catch {
    return page(env, row, { error: "The booth cannot check that right now. Try again in a minute.", status: 503 }); // cannot count, so cannot let anyone try
  }
  const refuse = async () => {
    try {
      await audit(env, { actor_account_id: row.id, actor_role: row.role, action: "second_step_failed", target: row.id, now: now.toISOString() });
      await audit(env, { action: "login_failed", target: who, detail: { step: "second" }, now: now.toISOString() });
    } catch { /* the refusal stands */ }
    return page(env, row, { error: "That code did not work. Check it and try again.", status: 401 });
  };

  let step;
  try {
    const secret = await second.secretFor(env, row.id, row.second_epoch ?? 0);
    step = await second.matchStep(secret, form.get("code"), now, row.second_last_step ?? 0);
  } catch {
    return page(env, row, { error: "The booth cannot check that right now. Try again in a minute.", status: 503 });
  }
  if (step === null) return refuse();
  const enrolling = row.second_on !== 1;
  const used = enrolling ? await second.enrol(env, row.id, row.second_epoch ?? 0, step) : await second.useStep(env, row.id, row.second_epoch ?? 0, step);
  if (!used) return refuse(); // the same code a second time

  await touchLogin(env, row.id, now.toISOString());
  await audit(env, { actor_account_id: row.id, actor_role: row.role, action: enrolling ? "second_step_enrolled" : "login", target: row.id, detail: enrolling ? null : { second_step: true }, now: now.toISOString() });
  const to = safeNext(challenge.nx, request.url);
  const headers = new Headers({ location: to === "/" ? "/admin" : to, "cache-control": "no-store" });
  headers.append("set-cookie", cookieHeader(ACCT_COOKIE, await makeAcctCookieValue(env, row, now), { maxAgeSeconds: ACCT_SECONDS, url: request.url }));
  headers.append("set-cookie", cookieHeader(SECOND_COOKIE, "", { clear: true, url: request.url }));
  return new Response(null, { status: 303, headers });
}

export const onRequest = methods({ GET: get, POST: post });
