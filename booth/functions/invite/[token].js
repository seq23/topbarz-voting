// GET/POST /invite/<token>: the page where an invited person (or someone given a new sign-in link) sets their own password.
// Open policy row `invite`: the link IS the proof, so no gate password is needed. A good link ends with both cookies set and the
// person on their own home page. Every dead link (unknown, used, revoked, expired) gets the same page.
import { ACCT_COOKIE, ACCT_SECONDS, GATE_COOKIE, GATE_SECONDS, makeAcctCookieValue, makeGateCookieValue, makePasswordRecord, secondRequired, secretsConfigured } from "../_lib/core/auth.js";
import { sendToSecondStep } from "../_lib/team/second.js";
import { audit, accountById, touchLogin } from "../_lib/core/db.js";
import { cookieHeader, newId, readForm } from "../_lib/core/http.js";
import { methods } from "../_lib/core/router.js";
import { deadLink, invitePage, passwordProblem, tokenHash } from "../_lib/team/invite.js";
import * as db from "../_lib/team/db.js";

const SHAPE = /^[A-Za-z0-9_-]{43}$/;

async function live(context, now) {
  const token = String(context.params.token || "");
  if (!SHAPE.test(token) || !secretsConfigured(context.env)) return null;
  try { return await db.liveInviteByHash(context.env, await tokenHash(token), now.toISOString()); } catch { return null; }
}

const get = async (context) => {
  const invite = await live(context, new Date());
  return invite ? invitePage(invite) : deadLink();
};

const post = async (context) => {
  const { request, env } = context;
  const now = new Date();
  const invite = await live(context, now);
  if (!invite) return deadLink();
  const form = await readForm(request);
  if (!form) return invitePage(invite, { error: "That could not be read. Try again." });
  const problem = passwordProblem(form.get("password"), form.get("again"), invite.email);
  if (problem) return invitePage(invite, { error: problem });
  const record = await makePasswordRecord(form.get("password"));
  const nowIso = now.toISOString();

  let acct;
  if (invite.kind === "reset") {
    if (!(await db.acceptReset(env, { invite, record, nowIso }))) return deadLink();
    acct = await accountById(env, invite.account_id);
  } else {
    const id = newId("acct");
    if (!(await db.acceptInvite(env, { invite, account: { id }, record, nowIso }))) return deadLink();
    acct = await accountById(env, id);
  }
  if (!acct || acct.active !== 1) return deadLink();
  await touchLogin(env, acct.id, nowIso);
  await audit(env, { actor_account_id: acct.id, actor_role: acct.role, action: invite.kind === "reset" ? "password_reset" : "invite_accepted", target: acct.id, detail: { invite: invite.id }, now: nowIso });
  const gateCookie = cookieHeader(GATE_COOKIE, await makeGateCookieValue(env, now), { maxAgeSeconds: GATE_SECONDS, url: request.url });
  // Headquarters: a new password opens nothing by itself. The person sets up (or enters) their second step first.
  if (acct.role.startsWith("hq_") && secondRequired(env)) return sendToSecondStep(env, acct, "/", request.url, now, [gateCookie]);
  const headers = new Headers({ location: acct.role.startsWith("hq_") ? "/admin" : "/venue" });
  headers.append("set-cookie", gateCookie);
  headers.append("set-cookie", cookieHeader(ACCT_COOKIE, await makeAcctCookieValue(env, acct, now), { maxAgeSeconds: ACCT_SECONDS, url: request.url }));
  headers.set("cache-control", "no-store");
  return new Response(null, { status: 303, headers });
};

export const onRequest = methods({ GET: get, POST: post });
