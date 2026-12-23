// GET /api/admin/audit?action=&actor=&before=&limit=: the audit log, newest first, for owners and support (a viewer sees no
// people's details). Nobody can change it (database triggers). Each row says when, who, what, to what and why; a detail never
// shows an email address, a key, a link or a password, whatever was written.
import { methods } from "../../_lib/core/router.js";
import { hqGet, refuse } from "../../_lib/admin/route.js";
import { json } from "../../_lib/core/http.js";
import { auditRows, auditActions, hqPeople } from "../../_lib/team/db.js";

const PAGE = 50;
const SECRETISH = /email|token|password|secret|link|key|code/i;

export function cleanDetail(raw) {
  if (!raw) return null;
  let value;
  try { value = JSON.parse(raw); } catch { return null; }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (SECRETISH.test(k)) continue;
    out[k] = typeof v === "string" ? v.slice(0, 120) : typeof v === "number" || typeof v === "boolean" || v === null ? v : "…";
  }
  return Object.keys(out).length ? out : null;
}

const get = hqGet(async ({ env, acct, url }) => {
  if (acct.role === "hq_viewer") return refuse("audit_not_for_viewers", 403, "The activity log is for owners and support.");
  const action = (url.searchParams.get("action") || "").slice(0, 60);
  const actor = (url.searchParams.get("actor") || "").slice(0, 80);
  const before = Number(url.searchParams.get("before"));
  const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || PAGE, 1), 100);
  const rows = await auditRows(env, { action, actor, before, limit });
  const more = rows.length > limit;
  const page = rows.slice(0, limit).map((r) => ({
    id: r.id, at: r.created_at, who: r.actor_name || (r.actor_role ? r.actor_role : "system"), role: r.actor_role, action: r.action,
    target: r.action === "login_failed" ? null : r.target, reason: r.reason, detail: cleanDetail(r.detail),
  }));
  return json({ ok: true, rows: page, next: more ? page[page.length - 1].id : null, actions: await auditActions(env), people: await hqPeople(env) });
});

export const onRequest = methods({ GET: get });
