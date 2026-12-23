// POST /api/admin/team/second-step { id }: reset someone's second step (a lost or replaced phone). Their authenticator app stops
// working, every session of theirs ends, and at their next sign-in (password, then the setup page) they set it up again.
// Owners only; never your own (you could not sign back in without it); only headquarters roles have a second step.
import { methods } from "../../../_lib/core/router.js";
import { json, refuse, teamNote, teamPost } from "../../../_lib/team/route.js";
import * as db from "../../../_lib/team/db.js";
import * as second from "../../../_lib/team/second.js";

const post = teamPost(async ({ env, acct, body, now }) => {
  const target = await db.accountRow(env, String(body.id || ""));
  if (!target) return refuse("unknown_member", 404, "That person is not on the team.");
  if (target.id === acct.id) return refuse("not_yourself", 409, "Ask another owner to reset yours, so you are not locked out.");
  if (!target.role.startsWith("hq_")) return refuse("no_second_step", 409, "Only headquarters accounts have a second step.");
  if (!(await second.reset(env, target.id))) return refuse("unknown_member", 404, "That person is not on the team.");
  await teamNote(env, acct, "second_step_reset", `account:${target.id}`, { role: target.role }, now);
  return json({ ok: true, message: `${target.name} will set up their second step again at their next sign-in.` });
});

export const onRequest = methods({ POST: post });
