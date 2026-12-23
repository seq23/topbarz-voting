// POST /api/admin/team/link { id }: a new sign-in link for someone who forgot their password. Owners only. The password is still
// typed by the person on the link's page; nobody else ever sees it. Only for active members (a revoked person gets access back first).
import { methods } from "../../../_lib/core/router.js";
import { makeLink } from "../../../_lib/team/invite.js";
import { json, refuse, teamNote, teamPost } from "../../../_lib/team/route.js";
import * as db from "../../../_lib/team/db.js";

const post = teamPost(async ({ env, acct, body, request, now }) => {
  const target = await db.accountRow(env, String(body.id || ""));
  if (!target) return refuse("unknown_member", 404, "That person is not on the team.");
  if (target.active !== 1) return refuse("access_revoked", 409, "Give their access back first.");
  const made = await makeLink(env, { by: acct, kind: "reset", email: target.email, name: target.name, role: target.role, venue_id: target.venue_id, account: target, origin: new URL(request.url).origin, now });
  await teamNote(env, acct, "team_link", `account:${target.id}`, { mail: made.mail_status }, now);
  return json({ ok: true, link: made.link, invite: { id: made.id, mail_status: made.mail_status, expires_at: made.expires_at },
    message: made.mail_status === "accepted" ? `New link sent to ${target.email}.` : "The email could not be sent from here. Copy the link below and send it yourself; it works once." });
});

export const onRequest = methods({ POST: post });
