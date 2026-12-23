// POST /api/contest/vote { contest, entry, name, email }: one vote for one song. A voter is first name + email + this phone's cookie
// (only the hash is kept as the key). A vote is never undone. The server closes voting at the contest's end, whatever the page says.
import { requirePassContest } from "../../_lib/core/auth.js";
import { cookieHeader, json, parseCookies, randomToken, readJson } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { contestById, entryOfContest, insertVote } from "../../_lib/contest/db.js";
import { CONTEST_ID, readVoter, voterKey, votingOpen } from "../../_lib/contest/tally.js";

const DEVICE_COOKIE = "tbzb_voter";
const refuse = (error, status, message, headers) => json({ ok: false, error, message }, status, headers);

async function post({ request, env, data }) {
  const body = await readJson(request);
  if (body.error) return refuse(body.error, body.error === "too_large" ? 413 : 400, "That could not be read. Try again.");
  const { contest: contest_id, entry: entry_id } = body.value || {};
  if (!CONTEST_ID.test(String(contest_id)) || typeof entry_id !== "string" || !/^ent_[A-Za-z0-9_-]{1,40}$/.test(entry_id)) return refuse("bad_request", 400, "That did not look right. Tap again.");
  if (requirePassContest(data, contest_id)) return refuse("BOOTH_PASS_SCOPE", 403, "Scan the contest code again to vote.");
  const voter = readVoter(body.value);
  if (voter.error) return refuse(voter.error, 400, voter.message);
  const contest = await contestById(env, contest_id);
  const now = new Date();
  if (!contest || !votingOpen(contest, now)) return refuse("closed", 403, "Voting has closed.");
  const entry = await entryOfContest(env, contest_id, entry_id);
  if (!entry) return refuse("no_entry", 404, "That song is not in this contest.");
  if (String(entry.customer_email || "").toLowerCase() === voter.value.email) return refuse("own_song", 403, "You cannot vote for your own song.");

  const device = parseCookies(request)[DEVICE_COOKIE];
  const device_id = /^[A-Za-z0-9_-]{20,64}$/.test(device || "") ? device : randomToken(24);
  const headers = device_id === device ? {} : { "set-cookie": cookieHeader(DEVICE_COOKIE, device_id, { maxAgeSeconds: 30 * 86400, url: request.url }) };
  const r = await insertVote(env, {
    contest_id, entry_id, voter_key: await voterKey(voter.value.first_name, voter.value.email, device_id), first_name: voter.value.first_name,
    email: voter.value.email, device_id, now: now.toISOString(), is_sample: contest.is_sample,
  });
  if (r.error === "already_voted") return refuse("already_voted", 409, "You already voted for this song.", headers);
  if (r.error) return refuse("closed", 403, "Voting has closed.", headers);
  return json({ ok: true }, 200, headers);
}

export const onRequest = methods({ POST: post });
