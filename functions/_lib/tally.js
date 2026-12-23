// A voter let in without a code (the day's codes ran out, or the mail service failed). Outside the
// holiday party their likes are kept, and counted once they enter their email's code. They wait only
// while a code can be sent (codesOn): with codes switched off there is nothing to enter, so they count.
// A code entered at or after `endsAtMs` (voting closed) does not count them in that vote.
export const HELD_REASONS = ["mail_budget", "mail_error"];
export const likesHeld = (voter, { codesOn, endsAtMs = Infinity }) => Boolean(codesOn)
  && HELD_REASONS.includes(voter.unverified_reason)
  && !(voter.verified && !(Date.parse(voter.verified_at) >= endsAtMs));

// The count and the tie-break, from the like events alone. Pure: used by scripts/export.mjs and
// checked against the live SQL count in tests/likes.test.mjs.
//
// Rule (PRD section 6; the tie-break is PROPOSED, not yet confirmed by Scooter): most likes wins;
// tracks tied on likes are ordered by which reached that count FIRST — the time of the like that
// first brought the track to its final count. `last_reached_at` (the last time it climbed to that
// count, after any un-likes) is reported too, in case the confirmed rule reads that way.
// `likes_verified` is the part of `likes` that came from voters who entered an email code (an
// event carries `verified` = its voter's); it sits beside `likes` and never changes the order.
// The holiday party's published rule (rules section 5, Sequoia's ruling of 10 Dec 2026): "If two or
// more eligible tracks tie for the most valid votes, the tied track that was entered first wins."
// With { tieBreak: "entered" } (`npm run export -- --party`), tied tracks are ordered by when the song
// was first entered: its vote track row is made at the first entry and kept through any withdrawal
// (functions/_lib/contest.js syncEntry), so `created_at`, then `id`, is that order.
export function computeTally(tracks, events, commentCounts = {}, { tieBreak = "reached" } = {}) {
  const byTrack = new Map(tracks.map((t) => [t.id, { ...t, likes: 0, likes_verified: 0, history: [] }]));
  for (const e of [...events].sort((a, b) => a.id - b.id)) {
    const t = byTrack.get(e.track_id);
    if (!t) continue;
    t.likes += e.action === "like" ? 1 : -1;
    if (e.verified) t.likes_verified += e.action === "like" ? 1 : -1;
    if (e.action === "like") t.history.push({ count: t.likes, at: e.created_at, id: e.id });
  }
  const rows = [...byTrack.values()].map((t) => {
    const reached = t.history.filter((h) => h.count === t.likes);
    return {
      slug: t.slug, label: t.label, likes: t.likes, likes_verified: t.likes_verified, comments: commentCounts[t.id] ?? 0,
      first_reached_at: t.likes > 0 ? reached[0]?.at ?? null : null,
      last_reached_at: t.likes > 0 ? reached[reached.length - 1]?.at ?? null : null,
      _firstId: t.likes > 0 ? reached[0]?.id ?? Infinity : Infinity,
      _entered: [String(t.created_at ?? ""), Number(t.id) || 0],
    };
  });
  const entered = (a, b) => (a._entered[0] < b._entered[0] ? -1 : a._entered[0] > b._entered[0] ? 1 : a._entered[1] - b._entered[1]);
  rows.sort((a, b) => b.likes - a.likes || (tieBreak === "entered" ? entered(a, b) : a._firstId - b._firstId) || a.slug.localeCompare(b.slug));
  let rank = 0;
  return rows.map((r, i) => {
    const tiedWithPrev = i > 0 && rows[i - 1].likes === r.likes;
    const tiedWithNext = i < rows.length - 1 && rows[i + 1].likes === r.likes;
    rank = i + 1;
    const { _firstId, _entered, ...rest } = r;
    return { rank, ...rest, tie_break_order: tiedWithPrev || tiedWithNext ? rows.filter((x, j) => j <= i && x.likes === r.likes).length : "" };
  });
}
