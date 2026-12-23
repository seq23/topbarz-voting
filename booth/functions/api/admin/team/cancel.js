// POST /api/admin/team/cancel { id }: cancel an invite or sign-in link that has not been used. Owners only.
import { methods } from "../../../_lib/core/router.js";
import { json, refuse, teamNote, teamPost } from "../../../_lib/team/route.js";
import * as db from "../../../_lib/team/db.js";

const post = teamPost(async ({ env, acct, body, now }) => {
  const id = String(body.id || "");
  if (!/^inv_[A-Za-z0-9_-]{1,40}$/.test(id) || !(await db.revokeInvite(env, id, now.toISOString()))) return refuse("not_pending", 404, "That invite is already used, expired or cancelled.");
  await teamNote(env, acct, "team_cancel", `invite:${id}`, null, now);
  return json({ ok: true, message: "Invite cancelled." });
});

export const onRequest = methods({ POST: post });
