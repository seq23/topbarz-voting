// GET /booth/<slug>: the kiosk shell. P0 serves the page; the door, session and heartbeat scripts arrive in P1 and P2.
// An unknown slug is a plain 404; the page itself holds nothing private (it asks /api/state and /api/device/* for the rest).
import { json } from "../_lib/core/http.js";
import { methods } from "../_lib/core/router.js";
import { boothBySlug } from "../_lib/state/db.js";

async function get({ request, env, params }) {
  const slug = String(params.slug || "");
  if (!/^[a-z0-9][a-z0-9-]{0,60}$/.test(slug)) return json({ ok: false, error: "not_found" }, 404);
  let booth;
  try { booth = await boothBySlug(env, slug); } catch { return json({ ok: false, error: "unavailable" }, 503); }
  if (!booth) return json({ ok: false, error: "not_found" }, 404);
  const asset = (path) => env.ASSETS.fetch(new Request(new URL(path, request.url), { method: "GET" }));
  let res = await asset("/booth.html");
  if (res.status >= 300 && res.status < 400) res = await asset("/booth"); // the asset server's clean-URL redirect
  const out = new Response(res.body, { status: res.status, headers: res.headers });
  out.headers.set("cache-control", "no-store");
  return out;
}

export const onRequest = methods({ GET: get });
