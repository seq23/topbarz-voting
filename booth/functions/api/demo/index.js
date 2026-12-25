// GET /api/demo: what the test controls show. POST /api/demo { action, ... }: runs one. Every action asks the test-mode guard again at the
// moment it runs, so a live key or a live database stops it even if the page was already open. Reset is for an owner only.
import { makePass } from "../../_lib/core/auth.js";
import { recordEvent } from "../../_lib/core/events.js";
import { checkTestOnly } from "../../_lib/core/guard.js";
import { newId } from "../../_lib/core/http.js";
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import * as db from "../../_lib/admin/db.js";
import { findBooth, hqGet, hqPost, note, refuse } from "../../_lib/admin/route.js";
import { sampleRows } from "../../_lib/admin/sample.js";
import { contestId } from "../../_lib/contest/tally.js";
import { clearSims, setSim, allSims } from "../../_lib/health/db.js";
import { SIMS } from "../../_lib/health/rules.js";

const get = hqGet(async ({ env, url, acct, now }) => {
  const [rows, sims, counts, spec, challenges] = await Promise.all([db.booths(env, 0), allSims(env), db.counts(env), db.sampleSpec(env), db.brandChallenges(env)]);
  const booths = await Promise.all(rows.map(async (b) => ({
    slug: b.slug, name: b.name, sims: sims.filter((s) => s.booth_id === b.id).map((s) => s.kind), contest: (await db.liveBarContest(env, b.venue_id, now.toISOString()))?.name || null,
    booth_url: `${url.origin}/booth/${b.slug}`, pay_url: `${url.origin}/pay/${b.slug}?pass=${await makePass(env, { b: b.slug }, now)}`,
  })));
  return json({ ok: true, me: { name: acct.name, role: acct.role }, booths, sims: SIMS, counts, has_sample_spec: Boolean(spec), challenges, links: { venue: `${url.origin}/venue`, admin: `${url.origin}/admin` } });
});

const ACTIONS = {
  async reset({ env, acct, body }) {
    if (acct.role !== "hq_owner") return refuse("owner_only", 403, "Only an owner can reset the demo.");
    const { live_orders, inside } = await db.counts(env);
    if (body.confirm !== "RESET") return refuse("confirm_first", 409, `This deletes ${live_orders} test visit${live_orders === 1 ? "" : "s"} with their songs, votes and payouts.${inside ? " Someone is in a booth right now." : ""} Sample data, booths and sign-ins stay.`);
    await note(env, acct, "demo_reset", null, { detail: { live_orders } });
    const tables = await db.resetLive(env);
    let files = 0;
    for (;;) { // the rows are gone, so nothing points at these any more; asked again until the folder is empty
      const page = await env.MEDIA.list({ prefix: "live/", limit: 500 });
      if (!page.objects.length) break;
      await env.MEDIA.delete(page.objects.map((o) => o.key));
      files += page.objects.length;
    }
    return json({ ok: true, tables: tables.length, files, message: `Reset. ${live_orders} test visit${live_orders === 1 ? "" : "s"} and ${files} sound file${files === 1 ? "" : "s"} deleted.` });
  },
  async sample_load({ env, acct, now }) {
    const spec = await db.sampleSpec(env);
    if (!spec) return refuse("no_sample_spec", 409, "The seed file had no sample booths. Seed the database again first.");
    await db.clearSample(env); // loading twice never doubles it
    const real = (await db.booths(env, 0)).map((b) => ({ id: b.id, venue_id: b.venue_id, timezone: b.timezone, ...spec.venue }));
    const { beats } = await db.songFilters(env, 1);
    const rows = sampleRows(spec, { real, beat_id: beats[0]?.id || null, now });
    await db.runBatch(env, Object.entries(rows).flatMap(([table, list]) => (list.length ? db.bulkInsert(env, table, list) : [])));
    await note(env, acct, "sample_loaded", null, { detail: { orders: rows.orders.length } });
    return json({ ok: true, orders: rows.orders.length, message: `Loaded ${rows.booths.length} sample booths and ${rows.orders.length} sample visits. Switch to Sample data to see them.` });
  },
  async sample_clear({ env, acct }) {
    await db.clearSample(env);
    await note(env, acct, "sample_cleared", null);
    return json({ ok: true, message: "Sample data cleared." });
  },
  async challenge({ env, acct, body }) {
    const done = await db.switchChallenge(env, String(body.id || ""), body.on === true);
    if (!done) return refuse("no_challenge", 409, "There is no brand challenge to switch.");
    await note(env, acct, "challenge_switched", null, { detail: { on: body.on === true } });
    return json({ ok: true, message: body.on === true ? "The brand challenge is on." : "The brand challenge is off." });
  },
};
const AT_BOOTH = {
  async simulate({ env, acct, body, booth, now }) {
    const iso = now.toISOString();
    if (body.kind === "door_opened") await recordEvent(env, { venue_id: booth.venue_id, booth_id: booth.id, type: "door_opened_by_team", detail: { simulated: true }, is_sample: 0, now: iso });
    else if (!Object.hasOwn(SIMS, body.kind)) return refuse("bad_simulation", 400, "Pick one from the list.");
    else if (body.on === false) await clearSims(env, booth.id, [body.kind]);
    else await setSim(env, booth.id, body.kind, iso);
    await note(env, acct, "simulated", booth.slug, { detail: { kind: body.kind, on: body.on !== false } });
    return json({ ok: true, message: body.kind === "door_opened" ? "SIMULATED: the door opened." : `SIMULATED: ${SIMS[body.kind]} is ${body.on === false ? "off" : "on"} at ${booth.name}.` });
  },
  async contest({ env, acct, body, booth, now }) {
    const iso = now.toISOString();
    if (body.on !== true) await db.stopContests(env, booth.venue_id, iso);
    else if (await db.liveBarContest(env, booth.venue_id, iso)) return refuse("already_live", 409, "A contest is already on.");
    else await db.startContest(env, { id: newId("cts"), venue_id: booth.venue_id, now: iso, ends_at: new Date(now.getTime() + 7 * 86400000).toISOString() });
    await note(env, acct, "contest_switched", booth.slug, { detail: { on: body.on === true } });
    return json({ ok: true, message: body.on === true ? "Test contest is on for 7 days." : "The contest is off." });
  },
  async votes({ env, acct, booth, now }) {
    const entry = await db.newestEntry(env, booth.venue_id);
    if (!entry) return refuse("no_entry", 409, "No song is in a live contest here yet. Record one and enter it first.");
    const at = now.toISOString();
    const rows = [1, 2, 3, 4, 5].map((n) => { const id = newId("vote"); return { id, contest_id: entry.contest_id, entry_id: entry.id, voter_key: id, first_name: `Test vote ${n}`, email: `${id.toLowerCase()}@test.invalid`, device_id: "test-controls", flag: "test_vote", active: 1, created_at: at, is_sample: 0 }; });
    await db.runBatch(env, db.bulkInsert(env, "vote_events", rows));
    await note(env, acct, "test_votes", booth.slug, { detail: { contest: entry.contest_id } });
    return json({ ok: true, message: `5 TEST votes added to the newest song in ${entry.contest}.` });
  },
};
const post = hqPost(async (context) => {
  const guard = await checkTestOnly(context.env);
  if (!guard.ok) return refuse(guard.stop, 503, "Test controls only run in test mode.");
  const { action } = context.body;
  if (Object.hasOwn(ACTIONS, action)) return ACTIONS[action](context);
  if (!Object.hasOwn(AT_BOOTH, action)) return refuse("bad_action", 400, "Pick something to do.");
  const booth = await findBooth(context.env, context.body.booth);
  if (!booth || booth.sample_health) return refuse("unknown_booth", 404, "Pick one of the two test booths.");
  return AT_BOOTH[action]({ ...context, booth });
});
export const onRequest = methods({ GET: get, POST: post });
