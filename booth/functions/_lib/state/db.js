// SQL for /api/state and the booth shell. Venue accounts read through scopedDb; the gate and pass read by slug only.
import { scopedDb } from "../core/db.js";

// A test bar is one whose name, or booth name, starts with TEST in capitals (what every automated check types). It is
// left off the list and the sign-in landing that the shared iPad shows; a signed-in account still sees it. No row is touched.
const NOT_TEST = "b.name NOT GLOB 'TEST *' AND v.name NOT GLOB 'TEST *'";

export async function firstBoothSlug(env) {
  const row = await env.DB.prepare(`SELECT b.slug FROM booths b JOIN venues v ON v.id = b.venue_id WHERE b.active = 1 AND ${NOT_TEST} ORDER BY b.is_sample ASC, b.created_at ASC, b.slug ASC LIMIT 1`).first();
  return row ? row.slug : null;
}

export async function boothBySlug(env, slug) {
  return env.DB.prepare("SELECT b.id, b.slug, b.name, b.device_mode, b.sales_paused, b.venue_id, b.is_sample, v.name AS venue_name FROM booths b JOIN venues v ON v.id = b.venue_id WHERE b.slug = ?1 AND b.active = 1").bind(slug).first();
}

export async function allBooths(env, { tests = false } = {}) {
  const res = await env.DB.prepare(`SELECT b.slug, b.name, b.sales_paused, b.is_sample, v.name AS venue_name FROM booths b JOIN venues v ON v.id = b.venue_id WHERE b.active = 1${tests ? "" : ` AND ${NOT_TEST}`} ORDER BY b.is_sample ASC, b.name ASC LIMIT 200`).all();
  return res.results || [];
}

export async function venueBooths(env, session) {
  return scopedDb(env, session).all("SELECT slug, name, sales_paused, is_sample FROM booths WHERE venue_id = ?1 AND active = 1 ORDER BY name ASC LIMIT 200");
}
