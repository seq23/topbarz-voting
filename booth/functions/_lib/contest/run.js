// What a contest looks like to a voter, and the settling of its winner. No email, no voter detail ever leaves here.
import { activeVotes, entriesOf, insertWinner, winnerRow } from "./db.js";
import { standings, votingOpen, winnerOf } from "./tally.js";

export const isOver = (contest, now) => contest.status === "ended" || Boolean(contest.ends_at && contest.ends_at <= now.toISOString());

// Once a contest is over the winner is written once (INSERT OR IGNORE), from the votes as they stood at the end.
export async function settle(env, contest, now) {
  const table = standings(await entriesOf(env, contest.id), await activeVotes(env, contest.id));
  if (!isOver(contest, now)) return { table, winner: null, confirmed: false };
  const top = winnerOf(table);
  if (top) await insertWinner(env, { contest_id: contest.id, entry_id: top.id, votes: top.votes, now: now.toISOString(), is_sample: contest.is_sample });
  const row = await winnerRow(env, contest.id);
  return { table, winner: row ? table.find((t) => t.id === row.entry_id) || null : null, confirmed: Boolean(row?.confirmed_at) };
}

export async function contestView(env, contest, now) {
  const { table, winner, confirmed } = await settle(env, contest, now);
  return {
    id: contest.id, kind: contest.kind, name: contest.name, prompt: contest.prompt, prize_text: contest.prize_text, ends_at: contest.ends_at,
    presented_by: contest.kind === "brand" ? contest.brand_name : null, accent_color: contest.kind === "brand" ? contest.accent_color : null,
    open: votingOpen(contest, now), over: isOver(contest, now), has_flyer: Boolean(contest.flyer_key),
    entries: table.filter((t) => t.public_ok).map((t, i) => ({ id: t.id, rank: i + 1, title: t.title, name: t.display_name, votes: t.votes })),
    winner: winner ? { entry_id: winner.id, title: winner.title, name: winner.display_name, votes: winner.votes, confirmed } : null,
  };
}
