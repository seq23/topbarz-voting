// POST /api/admin/team/access { id, active }: revoke someone's access (they are signed out at their next click) or give it back.
// Owners only; never your own; never the last owner. A revoked person's waiting sign-in links stop working too.
import { methods } from "../../../_lib/core/router.js";
import { json, refuse, teamNote, teamPost } from "../../../_lib/team/route.js";
import * as db from "../../../_lib/team/db.js";

const post = teamPost(async ({ env, acct, body, now }) => {
  if (typeof body.active !== "boolean") return refuse("bad_request", 400, "Say whether access is on or off.");
  const target = await db.accountRow(env, String(body.id || ""));
  if (!target) return refuse("unknown_member", 404, "That person is not on the team.");
  if (target.id === acct.id) return refuse("not_yourself", 409, "You cannot switch off your own access.");
  if (!(await db.setActive(env, target.id, body.active))) return refuse("last_owner", 409, "There must always be one active owner.");
  if (!body.active) await db.revokeLiveForAccount(env, target.id, now.toISOString());
  await teamNote(env, acct, body.active ? "team_restore" : "team_revoke", `account:${target.id}`, { role: target.role }, now);
  return json({ ok: true, message: body.active ? `${target.name} can sign in again.` : `${target.name} no longer has access.` });
});

export const onRequest = methods({ POST: post });
