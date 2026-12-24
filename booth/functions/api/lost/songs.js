// GET /api/lost/songs: the proven address's own songs, each with a fresh private link, and whether it can be deleted yet.
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { holdsAnything, holdsOf, pendingJobFor, songsOf } from "../../_lib/customers/db.js";
import { HOLD_SAY, WHAT_GOES, WHAT_STAYS } from "../../_lib/customers/erase.js";
import { me, notSignedIn } from "../../_lib/customers/lost.js";
import { songLink } from "../../_lib/session/deliver.js";

async function get(context) {
  const { env, request } = context;
  const email = await me(context);
  if (!email) return notSignedIn();
  const now = new Date();
  const origin = new URL(request.url).origin;
  const songs = [];
  for (const g of await songsOf(env, email)) {
    const link = g.mix_key ? await songLink(env, g, origin, now) : null;
    songs.push({ title: g.title || "Untitled", venue: g.venue_name, at: g.created_at, url: link?.url || null, days: link?.days || null });
  }
  return json({
    ok: true, email, songs,
    anything: await holdsAnything(env, email),
    pending: !!(await pendingJobFor(env, email)),
    holds: (await holdsOf(env, email, now.toISOString())).map((h) => HOLD_SAY[h]),
    goes: WHAT_GOES, stays: WHAT_STAYS,
  });
}
export const onRequest = methods({ GET: get });
