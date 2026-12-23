// POST /api/admin/team/role { id, role, venue_id? }: change someone's role. Owners only; never your own; never the last owner.
// The person's open sessions end by themselves: the cookie's role is compared with this row on every request.
import { methods } from "../../../_lib/core/router.js";
import { isResponse, json, readRole, refuse, teamNote, teamPost } from "../../../_lib/team/route.js";
import * as db from "../../../_lib/team/db.js";

const post = teamPost(async ({ env, acct, body, now }) => {
  const target = await db.accountRow(env, String(body.id || ""));
  if (!target) return refuse("unknown_member", 404, "That person is not on the team.");
  if (target.id === acct.id) return refuse("not_yourself", 409, "Ask another owner to change your own role.");
  const r = await readRole(env, body);
  if (isResponse(r)) return r;
  if (!(await db.setRole(env, target.id, r.role, r.venue_id))) return refuse("last_owner", 409, "There must always be one active owner.");
  await teamNote(env, acct, "team_role", `account:${target.id}`, { from: target.role, to: r.role, venue: r.venue_id }, now);
  return json({ ok: true, message: `${target.name} is now ${r.role}.` });
});

export const onRequest = methods({ POST: post });
