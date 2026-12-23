// What every team route starts with: an owner, and nobody else (the middleware already refused anyone without an hq account).
// Even a viewer's GET is refused: the team list holds everyone's email address.
import { audit } from "../core/db.js";
import { json } from "../core/http.js";
import { hqPost, hqGet, refuse } from "../admin/route.js";
import { ROLES } from "./invite.js";
import * as db from "./db.js";

const ownerOnly = (handler) => (context) => (context.acct.role === "hq_owner" ? handler(context) : refuse("owner_only", 403, "Only an owner can manage the team."));
export const teamGet = (handler) => hqGet(ownerOnly(handler));
export const teamPost = (handler) => hqPost(handler, { ownerOnly: true });

export const teamNote = (env, acct, action, target, detail = null, now = new Date()) =>
  audit(env, { actor_account_id: acct.id, actor_role: acct.role, action, target, detail, now: now.toISOString() });

// A role and, for a venue role, its venue (which must exist). Returns { role, venue_id } or a refusal Response.
export async function readRole(env, body) {
  const role = String(body.role || "");
  if (!ROLES.includes(role)) return refuse("bad_role", 400, "Pick a role from the list.");
  if (role.startsWith("hq_")) return { role, venue_id: null };
  const venue = String(body.venue_id || "");
  if (!venue || !(await db.venueExists(env, venue))) return refuse("bad_venue", 400, "Pick the bar this person belongs to.");
  return { role, venue_id: venue };
}

export const isResponse = (v) => v instanceof Response;
export { json, refuse };
