// What every dashboard route starts with: the venue from the signed session (never from the request), the body, and one way to refuse.
import { sessionVenue } from "../core/auth.js";
import { audit } from "../core/db.js";
import { json, readJson } from "../core/http.js";
import { venueRow } from "./db.js";

export const refuse = (error, status, message) => json({ ok: false, error, message }, status);

export const sampleOf = (url) => (new URL(url).searchParams.get("view") === "sample" ? 1 : 0);

export function venueGet(handler, { ownerOnly = false } = {}) {
  return async (context) => {
    const session = sessionVenue(context.data);
    if (!session) return refuse("BOOTH_ROLE_REFUSED", 403, "Sign in as the bar.");
    if (ownerOnly && session.role !== "venue_owner") return refuse("owner_only", 403, "Only the bar's owner can see payouts.");
    return handler(context, session);
  };
}

export const venuePost = (handler, options) => venueGet(async (context, session) => {
  const body = await readJson(context.request);
  if (body.error) return refuse(body.error, body.error === "too_large" ? 413 : 400, "That could not be read. Try again.");
  const venue = await venueRow(context.env, session);
  if (!venue) return refuse("no_booth", 404, "This bar has no booth yet.");
  return handler({ ...context, body: body.value, venue, now: new Date() }, session);
}, options);

export const note = (env, session, action, target, detail) => audit(env, { actor_account_id: session.account_id, actor_role: session.role, action, target, detail });
