// POST /api/admin/team/invite { email, name, role, venue_id? }: email a one-use link where the person sets their own password.
// Owners only. When the mail cannot go out (not on the test allow-list, not set up, over the daily cap) the answer carries the link
// so the owner can pass it on by hand; when it did go out the link is never in the answer.
import { methods } from "../../../_lib/core/router.js";
import { makeLink, readPerson } from "../../../_lib/team/invite.js";
import { isResponse, json, readRole, refuse, teamNote, teamPost } from "../../../_lib/team/route.js";
import * as db from "../../../_lib/team/db.js";

const post = teamPost(async ({ env, acct, body, request, now }) => {
  const person = readPerson(body);
  if (person.error) return refuse(person.error, 400, person.message);
  const r = await readRole(env, body);
  if (isResponse(r)) return r;
  if (await db.accountEmailTaken(env, person.email)) return refuse("already_member", 409, "That person already has an account. Use Send a new sign-in link instead.");
  const made = await makeLink(env, { by: acct, kind: "invite", email: person.email, name: person.name, role: r.role, venue_id: r.venue_id, origin: new URL(request.url).origin, now });
  await teamNote(env, acct, "team_invite", `invite:${made.id}`, { role: r.role, venue: r.venue_id, mail: made.mail_status }, now);
  return json({ ok: true, invite: { id: made.id, mail_status: made.mail_status, expires_at: made.expires_at }, link: made.link,
    message: made.mail_status === "accepted" ? `Invite sent to ${person.email}.` : "The email could not be sent from here. Copy the link below and send it yourself; it works once." });
});

export const onRequest = methods({ POST: post });
