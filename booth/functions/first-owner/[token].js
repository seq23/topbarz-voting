// GET/POST /first-owner/<token>: the person named for the FIRST headquarters account sets their own password.
// Open policy row `first-owner`: the link is the proof. It is dead once it is used, after 60 minutes, and the moment any account
// exists. Every dead link gets the same page as a dead invitation, and a database that cannot be read counts as dead.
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
  try { return await db.liveFirstLink(context.env, await tokenHash(token), now.toISOString()); } catch { return null; }
}

const page = (link, opts) => invitePage({ kind: "invite", email: link.email, name: link.name, role: "hq_owner" }, opts);

const get = async (context) => {
  const link = await live(context, new Date());
  return link ? page(link) : deadLink();
};

const post = async (context) => {
  const { request, env } = context;
  const now = new Date();
  const link = await live(context, now);
  if (!link) return deadLink();
  const form = await readForm(request);
  if (!form) return page(link, { error: "That could not be read. Try again." });
  const problem = passwordProblem(form.get("password"), form.get("again"), link.email);
  if (problem) return page(link, { error: problem });
  const record = await makePasswordRecord(form.get("password"));
  const nowIso = now.toISOString();
  const id = newId("acct");
  if (!(await db.acceptFirstLink(env, { link, account: { id }, record, nowIso }))) return deadLink();
  const acct = await accountById(env, id);
  if (!acct || acct.active !== 1) return deadLink();
  await touchLogin(env, acct.id, nowIso);
  await audit(env, { actor_account_id: acct.id, actor_role: acct.role, action: "first_owner_created", target: acct.id, detail: { link: link.id }, now: nowIso });
  const gateCookie = cookieHeader(GATE_COOKIE, await makeGateCookieValue(env, now), { maxAgeSeconds: GATE_SECONDS, url: request.url });
  if (secondRequired(env)) return sendToSecondStep(env, acct, "/", request.url, now, [gateCookie]);
  const headers = new Headers({ location: "/admin", "cache-control": "no-store" });
  headers.append("set-cookie", gateCookie);
  headers.append("set-cookie", cookieHeader(ACCT_COOKIE, await makeAcctCookieValue(env, acct, now), { maxAgeSeconds: ACCT_SECONDS, url: request.url }));
  return new Response(null, { status: 303, headers });
};

export const onRequest = methods({ GET: get, POST: post });
