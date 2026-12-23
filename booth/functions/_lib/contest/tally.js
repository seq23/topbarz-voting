// Voting rules for a contest, with no SQL: who a voter is, what a first name may be, and who is ahead.
// A vote is a row in vote_events (append-only). The count and the tie-break are worked out from those rows, never kept as a number.
import { sha256Hex } from "../core/http.js";

export const EMAIL = /^[^@\s,;<>"]+@[^@\s,;<>"]+\.[^@\s,;<>"]+$/;

export function readVoter(body) {
  const first_name = String(body?.name ?? "").replace(/[\u0000-\u001f\u007f<>]/g, "").trim().replace(/\s+/g, " ");
  const email = String(body?.email ?? "").trim().toLowerCase();
  if (!first_name || first_name.length > 40) return { error: "name", message: "Enter your first name." };
  if (email.length > 254 || !EMAIL.test(email)) return { error: "email", message: "Enter your email." };
  return { value: { first_name, email } };
}

// One voter = first name + email + the cookie of the phone. The same person on a second phone is a second voter only if they
// also change their email; the server never learns more than these three strings and keeps only their hash as the key.
export const voterKey = (first_name, email, device_id) => sha256Hex(`${first_name.toLowerCase()}\n${email}\n${device_id}`);

// rows: [{ entry_id, created_at, id }] for ACTIVE votes. Most votes wins; a tie goes to the entry that reached that count first
// (its last counted vote is the earliest), then to the earlier entry. Returns every entry, best first.
export function standings(entries, votes) {
  const by = new Map(entries.map((e) => [e.id, { ...e, votes: 0, reached_at: null, reached_id: null }]));
  const ordered = [...votes].sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : a.id < b.id ? -1 : 1));
  for (const v of ordered) {
    const row = by.get(v.entry_id);
    if (!row) continue;
    row.votes += 1;
    row.reached_at = v.created_at;
    row.reached_id = v.id;
  }
  const key = (r) => `${r.reached_at ?? "~"}\u0000${r.reached_id ?? "~"}`;
  return [...by.values()].sort((a, b) => b.votes - a.votes || (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0) || (a.entered_at < b.entered_at ? -1 : a.entered_at > b.entered_at ? 1 : a.id < b.id ? -1 : 1));
}

// The winner is the top entry with at least one vote; a contest nobody voted in has none.
export const winnerOf = (table) => (table.length && table[0].votes > 0 ? table[0] : null);

// Voting is open only while the contest is live and its end has not passed.
export const votingOpen = (contest, now) => Boolean(contest) && contest.status === "live" && (!contest.ends_at || contest.ends_at > now.toISOString()) && (!contest.starts_at || contest.starts_at <= now.toISOString());

// A contest's id is lower-case hex: it is the segment of /vote/<id> and a pass names it, and addresses are lower-cased before they are checked.
export const CONTEST_ID = /^cst[0-9a-f]{32}$/;
export const contestId = () => `cst${[...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
