// The prize on a finished contest, and taking an entry out of the running with a reason. A bar works its own contest; headquarters works
// sponsored challenges. No email of any singer or voter is read into an answer.
import { disqualifiedOf, disqualifyEntry, prizeRow, setPrize, winnerRow } from "./db.js";
import { contestView, settle } from "./run.js";

const PRIZE_STATES = ["owed", "handed_over"];

export function readReason(value) {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return text.length >= 3 && text.length <= 200 ? text : null;
}

// What the bar or headquarters sees: the public view, plus where the prize is and who is out.
export async function standing(env, contest, now) {
  const view = await contestView(env, contest, now);
  const row = await prizeRow(env, contest.id);
  const handed = row?.status === "handed_over";
  const owed = view.winner && (contest.kind === "brand" || view.winner.confirmed);
  return {
    ...view,
    prize: handed || owed ? {
      status: handed ? "handed_over" : "owed",
      at: handed ? row.at : null,
      by: handed ? (String(row.role).startsWith("hq_") ? "Top Barz" : row.name) : null,
    } : null,
    disqualified: await disqualifiedOf(env, contest.id),
  };
}

const no = (error, status, message) => ({ error, status, message });

export async function disqualify(env, contest, { entry_id, reason, by, now }) {
  const why = readReason(reason);
  if (!why) return no("reason", 400, "Say why in a few words.");
  const id = String(entry_id);
  if (await disqualifyEntry(env, { contest_id: contest.id, entry_id: id, reason: why, by, now: now.toISOString() })) {
    await settle(env, contest, now);
    return { ok: true, reason: why };
  }
  const winner = await winnerRow(env, contest.id);
  if (winner?.entry_id === id && (await prizeRow(env, contest.id))?.status === "handed_over") {
    return no("handed_over", 409, "The prize has already been handed over. Mark it not handed over first.");
  }
  return no("not_standing", 409, "That entry is not in the running.");
}

export async function markPrize(env, contest, { status, by, now }) {
  if (!PRIZE_STATES.includes(status)) return no("bad_status", 400, "That is not a prize step.");
  await settle(env, contest, now);
  if (await setPrize(env, { contest_id: contest.id, status, by, now: now.toISOString() })) return { ok: true };
  return no("no_change", 409, "Nothing changed. The prize needs a confirmed winner, or it is already marked that way.");
}
