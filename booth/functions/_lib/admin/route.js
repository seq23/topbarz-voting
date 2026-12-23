// What every headquarters route starts with. The middleware already refused anyone without an hq account and any write by a viewer;
// this asks again, so a route can never be opened by a policy slip, and adds the owner-only line.
import { HQ_ROLES } from "../core/auth.js";
import { audit } from "../core/db.js";
import { json, readJson } from "../core/http.js";
import { boothBySlug } from "./db.js";
import { period } from "./periods.js";

export const refuse = (error, status, message, extra = {}) => json({ ok: false, error, message, ...extra }, status);

export const hqGet = (handler) => async (context) => {
  const acct = context.data?.auth?.acct;
  if (!acct || !HQ_ROLES.includes(acct.role)) return refuse("BOOTH_ROLE_REFUSED", 403, "Sign in as the Top Barz team.");
  const url = new URL(context.request.url);
  return handler({ ...context, url, acct, sample: url.searchParams.get("view") === "sample" ? 1 : 0, now: new Date() });
};

export const hqPost = (handler, { ownerOnly = false } = {}) => hqGet(async (context) => {
  if (context.acct.role === "hq_viewer") return refuse("BOOTH_ROLE_READONLY", 403, "Your account can look but not change anything.");
  if (ownerOnly && context.acct.role !== "hq_owner") return refuse("owner_only", 403, "Only an owner can do that.");
  const body = await readJson(context.request);
  if (body.error) return refuse(body.error, body.error === "too_large" ? 413 : 400, "That could not be read. Try again.");
  return handler({ ...context, body: body.value });
});

export const whenOf = (url, now) => period(url.searchParams.get("range") || "week", now, { from: url.searchParams.get("from"), to: url.searchParams.get("to") });
export const findBooth = async (env, slug) => (/^[a-z0-9][a-z0-9-]{0,80}$/.test(slug || "") ? boothBySlug(env, slug) : null);
// Who did what, to which booth, and why. Nobody can edit it (database triggers).
export const note = (env, acct, action, slug, { reason = null, detail = null } = {}) => audit(env, { actor_account_id: acct.id, actor_role: acct.role, action, target: slug ? `booth:${slug}` : null, reason, detail });
