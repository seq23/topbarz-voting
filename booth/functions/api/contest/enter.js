// POST /api/contest/enter { session, contest, public_ok, ad_use_ok }: the singer puts their finished song in the contest on the screen.
// The song comes from the session, the venue from the song, never from the request. Three separate choices: entering needs the
// song public; letting a brand use it in ads is its own tick and only a brand challenge asks for it.
import { requirePassBooth } from "../../_lib/core/auth.js";
import { json, readJson } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { contestAtBooth, contestById, insertEntry, makeSongPublic, songOfSession } from "../../_lib/contest/db.js";
import { CONTEST_ID, votingOpen } from "../../_lib/contest/tally.js";
import { recordEvent } from "../../_lib/core/events.js";
import { SLUG } from "../../_lib/pay/quote.js";

const refuse = (error, status, message) => json({ ok: false, error, message }, status);

async function post({ request, env, data }) {
  const body = await readJson(request);
  if (body.error) return refuse(body.error, body.error === "too_large" ? 413 : 400, "That could not be read. Try again.");
  const { session, contest: contest_id, public_ok, ad_use_ok } = body.value || {};
  if (typeof session !== "string" || !/^[A-Za-z0-9_-]{1,80}$/.test(session) || !CONTEST_ID.test(String(contest_id))) return refuse("bad_request", 400, "That did not look right. Tap again.");
  if (public_ok !== true) return refuse("public_needed", 400, "Tick the box to put your song on the public page. Needed to enter.");
  const song = await songOfSession(env, session);
  if (!song || !SLUG.test(song.booth_slug)) return refuse("no_song", 404, "Your song is not ready yet. Tap again in a moment.");
  if (requirePassBooth(data, song.booth_slug)) return refuse("BOOTH_PASS_SCOPE", 403, "That is not your booth.");
  const contest = await contestById(env, contest_id);
  const now = new Date();
  if (!contest || !votingOpen(contest, now)) return refuse("closed", 409, "That contest is over.");
  if (contest.is_sample !== song.is_sample) return refuse("sample_mixed", 409, "That contest is not for this song.");
  if (!(await contestAtBooth(env, contest, song.booth_id, song.venue_id))) return refuse("wrong_place", 409, "That contest does not run at this booth.");
  // A brand's ad use is its own question: never implied by entering, and only a brand challenge that asked for it can record a yes.
  const ad = contest.kind === "brand" && contest.separate_ad_use_consent === 1 && ad_use_ok === true;
  const r = await insertEntry(env, { contest, song, public_ok: true, ad_use_ok: ad, now: now.toISOString() });
  if (r.error === "already_in") return refuse("already_in", 409, "This song is already in a contest.");
  if (r.error) return refuse("closed", 409, "That contest is over.");
  await makeSongPublic(env, song.id);
  await recordEvent(env, { venue_id: song.venue_id, booth_id: song.booth_id, type: "entry", detail: { contest: contest.id, entry: r.id }, is_sample: song.is_sample });
  return json({ ok: true, entry: r.id, ad_use: ad });
}

export const onRequest = methods({ POST: post });
