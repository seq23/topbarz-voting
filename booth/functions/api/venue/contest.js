// POST /api/venue/contest { name, prompt, prize, ends }: launches the bar's quick contest (`ends` is the bar's own wall time).
// POST /api/venue/contest { end: <id> }: ends it now. POST { confirm: <id> }: the bar confirms the winner once voting is over.
// POST { contest: <id>, disqualify: <entry>, reason } takes an entry out; POST { contest: <id>, prize_status: "handed_over" | "owed" } moves the prize.
// The bar's owner only: POST { feature: <entry> } pins that song to the top of the bar's contest page, { feature: null } takes it down.
// GET /api/venue/contest: the bar's latest contest as voters see it, the address (and QR text) voters scan, the winner and the prize, and
// the three contests before it.
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { confirmWinner, contestById, featuredSong, featureSong, unfeatureSong } from "../../_lib/contest/db.js";
import { voteUrl } from "../../_lib/contest/link.js";
import { disqualify, markPrize, standing } from "../../_lib/contest/prize.js";
import { isOver, settle } from "../../_lib/contest/run.js";
import { CONTEST_ID, contestId } from "../../_lib/contest/tally.js";
import { earlierContests, endContest, insertContest, latestContest } from "../../_lib/venue/db.js";
import { note, refuse, sampleOf, venueGet, venuePost } from "../../_lib/venue/route.js";
import { readContest } from "../../_lib/venue/rules.js";

async function read({ request, env }, session) {
  const sample = sampleOf(request.url);
  const latest = await latestContest(env, session, sample);
  if (!latest) return json({ ok: true, contest: null });
  const contest = await contestById(env, latest.id);
  const now = new Date();
  const view = await standing(env, contest, now);
  const earlier = [];
  for (const row of await earlierContests(env, session, sample, latest.id)) {
    const past = await standing(env, await contestById(env, row.id), now);
    if (past.over) earlier.push(past);
  }
  // The featured song is the venue's, not one contest's, so every block shows the same one.
  const pinned = await featuredSong(env, session.venue_id);
  const shown = { featured: pinned ? { entry_id: pinned.entry_id, title: pinned.title, name: pinned.name } : null, can_feature: session.role === "venue_owner" && !sample };
  return json({ ok: true, earlier, contest: { ...shown, ...view, vote_url: isOver(contest, now) ? null : await voteUrl(env, new URL(request.url).origin, contest, now), has_flyer: Boolean(contest.flyer_key) } });
}

// This bar's own real contest, or nothing: the venue comes from the session, never from the request.
async function own(env, session, id) {
  const contest = await contestById(env, String(id));
  return contest && contest.kind === "bar" && contest.venue_id === session.venue_id && !contest.is_sample ? contest : null;
}

export const onRequest = methods({
  GET: venueGet(read),
  POST: venuePost(async ({ env, body, venue, now }, session) => {
    if (body.feature !== undefined) {
      if (session.role !== "venue_owner") return refuse("owner_only", 403, "Only the bar's owner picks the featured song.");
      if (body.feature === null) {
        if (await unfeatureSong(env, session.venue_id)) await note(env, session, "song_unfeatured", session.venue_id, null);
        return json({ ok: true });
      }
      const ref = String(body.feature);
      if (!(await featureSong(env, { venue_id: session.venue_id, ref, by: session.account_id, now: now.toISOString() }))) return refuse("not_featurable", 409, "Only a public song in one of your contests can be featured.");
      await note(env, session, "song_featured", ref, null);
      return json({ ok: true });
    }
    if (body.disqualify !== undefined || body.prize_status !== undefined) {
      const contest = await own(env, session, body.contest);
      if (!contest) return refuse("not_found", 404, "That contest was not found.");
      const out = body.disqualify !== undefined;
      const done = out
        ? await disqualify(env, contest, { entry_id: body.disqualify, reason: body.reason, by: session.account_id, now })
        : await markPrize(env, contest, { status: String(body.prize_status), by: session.account_id, now });
      if (!done.ok) return refuse(done.error, done.status, done.message);
      await note(env, session, out ? "contest_entry_disqualified" : "contest_prize_marked", out ? String(body.disqualify) : contest.id,
        out ? { contest: contest.id, reason: done.reason } : { status: String(body.prize_status) });
      return json({ ok: true });
    }
    if (body.end !== undefined) {
      const id = String(body.end);
      if (!CONTEST_ID.test(id) || !(await endContest(env, session, id, now.toISOString()))) return refuse("not_live", 409, "That contest is not running.");
      await note(env, session, "contest_ended", id, null);
      return json({ ok: true });
    }
    if (body.confirm !== undefined) {
      const id = String(body.confirm);
      const contest = CONTEST_ID.test(id) ? await contestById(env, id) : null;
      if (!contest || contest.kind !== "bar" || contest.venue_id !== session.venue_id) return refuse("not_found", 404, "That contest was not found.");
      if (!isOver(contest, now)) return refuse("still_open", 409, "Voting is still open.");
      await settle(env, contest, now);
      if (!(await confirmWinner(env, { contest_id: id, venue_id: session.venue_id, by: session.account_id, now: now.toISOString() }))) return refuse("nothing_to_confirm", 409, "There is no winner to confirm.");
      await note(env, session, "contest_winner_confirmed", id, null);
      return json({ ok: true });
    }
    const wanted = readContest(body, { timeZone: venue.timezone, now });
    if (wanted.error) return refuse(wanted.error, 400, wanted.message);
    const id = contestId();
    if (!(await insertContest(env, session, { id, ...wanted.value, now: now.toISOString() }))) return refuse("already_live", 409, "A contest is already running. End it first.");
    await note(env, session, "contest_launched", id, wanted.value);
    return json({ ok: true, id, ...wanted.value });
  }),
});
