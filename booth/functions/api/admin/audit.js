// GET /api/admin/audit?action=&actor=&before=&limit=: the audit log, newest first, for owners and support (a viewer sees no
// people's details). Nobody can change it (database triggers). Each row says when, who, what, to what and why; a detail never
// shows an email address, a key, a link or a password, whatever was written.
import { methods } from "../../_lib/core/router.js";
import { hqGet, refuse } from "../../_lib/admin/route.js";
import { json } from "../../_lib/core/http.js";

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
  const where = [], binds = [];
  if (action) { binds.push(action); where.push(`l.action = ?${binds.length}`); }
  if (actor) { binds.push(actor); where.push(`l.actor_account_id = ?${binds.length}`); }
  if (Number.isInteger(before) && before > 0) { binds.push(before); where.push(`l.id < ?${binds.length}`); }
  binds.push(limit + 1);
  const rows = (await env.DB.prepare(
    `SELECT l.id, l.created_at, l.actor_account_id, l.actor_role, a.name AS actor_name, l.action, l.target, l.reason, l.detail
       FROM audit_log l LEFT JOIN accounts a ON a.id = l.actor_account_id
      ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY l.id DESC LIMIT ?${binds.length}`).bind(...binds).all()).results || [];
  const more = rows.length > limit;
  const page = rows.slice(0, limit).map((r) => ({
    id: r.id, at: r.created_at, who: r.actor_name || (r.actor_role ? r.actor_role : "system"), role: r.actor_role, action: r.action,
    target: r.action === "login_failed" ? null : r.target, reason: r.reason, detail: cleanDetail(r.detail),
  }));
  const actions = ((await env.DB.prepare("SELECT DISTINCT action FROM audit_log ORDER BY action").all()).results || []).map((r) => r.action);
  const people = ((await env.DB.prepare("SELECT id, name FROM accounts WHERE role LIKE 'hq_%' ORDER BY name").all()).results || []);
  return json({ ok: true, rows: page, next: more ? page[page.length - 1].id : null, actions, people });
});

export const onRequest = methods({ GET: get });
