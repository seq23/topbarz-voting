import { isLive } from "../../_lib/core/guard.js";
// GET /api/state: what the screens need to start. Always says it is TEST MODE. What it lists depends on who asks:
// a link pass sees only its own booth; a venue account only its own venue's booths; the gate and head office see every booth.
import { sessionVenue } from "../../_lib/core/auth.js";
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { allBooths, boothBySlug, venueBooths } from "../../_lib/state/db.js";

async function get({ env, data }) {
  const base = { ok: true, mode: isLive(env) ? "live" : "test", test_mode_label: isLive(env) ? null : "TEST MODE", now: new Date().toISOString() };
  const auth = data?.auth?.kind;
  if (auth === "pass") {
    const slug = data.pass?.b;
    const booth = slug ? await boothBySlug(env, slug) : null;
    return json({ ...base, scope: "pass", booths: booth ? [{ slug: booth.slug, name: booth.name, venue_name: booth.venue_name, sales_paused: booth.sales_paused, is_sample: booth.is_sample }] : [] });
  }
  const venue = sessionVenue(data);
  if (venue) return json({ ...base, scope: "venue", booths: await venueBooths(env, venue) });
  return json({ ...base, scope: auth === "acct" ? "hq" : "gate", booths: await allBooths(env, { tests: auth === "acct" }) });
}

export const onRequest = methods({ GET: get });
