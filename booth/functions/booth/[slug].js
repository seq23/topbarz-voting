// GET /booth/<slug>: the kiosk shell: the door (js/door.js) and the recording screens (js/session/).
// An unknown slug is a plain 404; the page itself holds nothing private (it asks /api/state and /api/device/* for the rest).
import { json } from "../_lib/core/http.js";
import { methods } from "../_lib/core/router.js";
import { serveShell } from "../_lib/core/shell.js";
import { boothBySlug } from "../_lib/state/db.js";

async function get(context) {
  const { env, params } = context;
  const slug = String(params.slug || "");
  if (!/^[a-z0-9][a-z0-9-]{0,60}$/.test(slug)) return json({ ok: false, error: "not_found" }, 404);
  let booth;
  try { booth = await boothBySlug(env, slug); } catch { return json({ ok: false, error: "unavailable" }, 503); }
  if (!booth) return json({ ok: false, error: "not_found" }, 404);
  return serveShell(context, "booth");
}

export const onRequest = methods({ GET: get });
