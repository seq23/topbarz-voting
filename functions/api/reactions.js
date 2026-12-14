// POST /api/reactions: Authorization: Bearer <token>. Body: { comment: <id>, reaction: "<key>", on: true|false }
//      → { comment, reactions: { <key>: <count>, … }, mine: ["<key>", …] }
// `on` is the state wanted, so a retry changes nothing. One of each reaction per voter per comment. The
// answer is counts, and which ones are the asker's own: never a name, an id or a list of who. The voting
// window and sign-in are the comments' own. Counted by nothing in the vote.
import { END_SETTING_SQL, LIMITS, START_SETTING_SQL, votingPhase } from "../_lib/config.js";
import { HttpError, ipHash, json, readJson, route } from "../_lib/http.js";
import { assertUnderLimit, limitStatement, maybePrune } from "../_lib/ratelimit.js";
import { requireVoter } from "../_lib/token.js";
import { holidayOn, partyTrackClause } from "../_lib/party.js";
import { partsOf } from "../_lib/parts.js";
import { readReactions } from "../_lib/reactions.js";
import { reactionOf } from "../../public/js/reactions.js";
import { formatEndsLine } from "../../public/js/logic.js";
import { HOLIDAY, notOpenWords } from "../../public/js/party-copy.js";

export const onRequest = route({
  async POST(context) {
    const { request, env } = context;
    if (!partsOf(env, request).has("reactions")) throw new HttpError(404, "reactions_off", "Reactions are not switched on here.");
    const body = await readJson(request);
    const voterId = await requireVoter(request, env, body.token);
    if (!Number.isSafeInteger(body.comment) || body.comment < 1) throw new HttpError(400, "comment_required", "Say which comment.");
    if (!reactionOf(body.reaction)) throw new HttpError(400, "bad_reaction", "That reaction is not one of the choices.");
    if (typeof body.on !== "boolean") throw new HttpError(400, "bad_on", "`on` is true or false.");

    const db = env.DB;
    const now = Date.now();
    const ip = await ipHash(request, env);
    const [ipLimit, voterLimit, commentRes, voterRes, endRes, startRes] = await db.batch([
      limitStatement(db, `reactions:ip:${ip}`, LIMITS.reactionsPerIp, now),
      limitStatement(db, `reactions:voter:${voterId}`, LIMITS.reactionsPerVoter, now),
      // A hidden comment, or one on a song that is not in this vote, is as if it were not there.
      db.prepare(`SELECT c.id FROM comments c JOIN tracks t ON t.id = c.track_id WHERE c.id = ?1 AND c.hidden = 0 AND t.active = 1${partyTrackClause(env)}`).bind(body.comment),
      db.prepare("SELECT id FROM voters WHERE id = ?1").bind(voterId),
      db.prepare(END_SETTING_SQL),
      db.prepare(START_SETTING_SQL),
    ]);
    const phase = votingPhase(env, now, startRes.results[0] ?? null, endRes.results[0] ?? null);
    if (phase.closed) throw new HttpError(403, "voting_closed", "Voting has closed.");
    if (phase.notOpen) throw new HttpError(403, "voting_not_open", holidayOn(env) ? notOpenWords(formatEndsLine(phase.startsAt, HOLIDAY.dates.opensZone)) : "Voting opens Sunday, October 11, at 10 AM ET.");
    if (!voterRes.results[0]) throw new HttpError(401, "invalid_token", "Sign in again to continue.");
    assertUnderLimit(ipLimit, LIMITS.reactionsPerIp, "reactions");
    assertUnderLimit(voterLimit, LIMITS.reactionsPerVoter, "reactions");
    if (!commentRes.results[0]) throw new HttpError(404, "unknown_comment", "That comment is not here any more.");

    await (body.on
      ? db.prepare("INSERT OR IGNORE INTO comment_reactions (comment_id, voter_id, reaction, created_at) VALUES (?1, ?2, ?3, ?4)").bind(body.comment, voterId, body.reaction, new Date(now).toISOString())
      : db.prepare("DELETE FROM comment_reactions WHERE comment_id = ?1 AND voter_id = ?2 AND reaction = ?3").bind(body.comment, voterId, body.reaction)).run();
    maybePrune(context);
    return json({ comment: body.comment, ...(await readReactions(db, [body.comment], voterId)).get(body.comment) });
  },
});
