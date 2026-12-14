// The counts under comments. Read only by the two comment routes; nothing that counts votes comes here.
import { REACTIONS } from "../../public/js/reactions.js";

export const noReactions = () => ({ reactions: Object.fromEntries(REACTIONS.map((r) => [r.key, 0])), mine: [] });

// → Map of comment id → { reactions: { <key>: <count> }, mine: [keys] }. A flagged voter's do not count.
// `voterId` is the asker's own (0: nobody), and the only person any of this ever says anything about.
export async function readReactions(db, ids, voterId = 0) {
  const out = new Map(ids.map((id) => [id, noReactions()]));
  if (!ids.length) return out;
  const { results } = await db.prepare(
    `SELECT r.comment_id, r.reaction, SUM(v.flagged = 0) AS n, MAX(r.voter_id = ?1) AS mine
     FROM comment_reactions r JOIN voters v ON v.id = r.voter_id
     WHERE r.comment_id IN (${ids.map((_, i) => `?${i + 2}`).join(", ")}) GROUP BY r.comment_id, r.reaction`,
  ).bind(voterId, ...ids).all();
  for (const row of results) {
    const c = out.get(row.comment_id);
    if (!(row.reaction in c.reactions)) continue; // a reaction since taken off the list
    c.reactions[row.reaction] = row.n;
    if (row.mine) c.mine.push(row.reaction);
  }
  return out;
}
