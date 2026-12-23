// GET /api/admin/team: who is on the team, who is invited, and the roles and bars to pick from. Owners only.
import { methods } from "../../../_lib/core/router.js";
import { ROLES, ROLE_WORDS } from "../../../_lib/team/invite.js";
import { json, teamGet } from "../../../_lib/team/route.js";
import * as db from "../../../_lib/team/db.js";

const get = teamGet(async ({ env, acct, now }) => json({
  ok: true,
  me: { id: acct.id, name: acct.name, role: acct.role },
  members: await db.listMembers(env),
  pending: await db.listPending(env, now.toISOString()),
  venues: await db.listVenues(env),
  roles: ROLES.map((id) => ({ id, words: ROLE_WORDS[id] })),
}));

export const onRequest = methods({ GET: get });
