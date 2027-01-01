// The team's two downloads on /team (Scooter, 20 Nov 2026: "Add a CSV export on the team page: one
// for the line (everyone who signed up, with name, phone, email, city and Instagram), and one for
// the songs (code, title, who is on it, whether it is in the vote, and the like and comment counts)").
// Answered to a signed-in team member only (the same token as the line), never cached, never kept
// on the server: the file is made from D1 at the moment of the tap.
import { END_SETTING_SQL, START_SETTING_SQL, votingPhase } from "./config.js";
import { teamSongs } from "./contest.js";
import { guestFlags, laneOf, PARTY_TRACK_PREFIX, partyTrackClause } from "./party.js";
import { ANSWERS_SQL, ASKED_SQL } from "./questions.js";
import { countedLikesClause } from "./state.js";

// One cell. Every cell is quoted. A cell a spreadsheet would run as a formula (=, @, a tab or a
// return first; + or - followed by anything that is not a phone number's characters) gets a
// leading apostrophe, so a sign-up typed as "=HYPERLINK(…)" is text in Excel and Sheets, while a
// phone number like +1 901 555 0100 stays as it was.
export function csvCell(value) {
  let s = value === null || value === undefined ? "" : String(value);
  if (/^[=@\t\r]/.test(s) || /^[+-](?![\d\s().-]*$)/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}
// The file: a byte-order mark (Excel then reads the accents right), a header row, CRLF lines.
export const toCsv = (header, rows) => `﻿${[header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n")}\r\n`;

const iso = (ms) => (Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : "");
const LANE_WORDS = { waiting: "waiting", booth: "in the booth", upload: "at the upload station", done: "done", removed: "removed from line" };
const FLAG_WORDS = { test: "looks like a test sign-up", stale: "signed up more than 12 hours ago" };

// ── The line: everyone who signed up, one row per person (their one record), first sign-up first.
export const LINE_EXPORT_SQL = `SELECT g.id, g.name, g.phone, g.email, g.city, g.instagram, g.joined_at,
  (SELECT MIN(v.joined_at) FROM party_visits v WHERE v.guest_id = g.id) AS first_joined_at,
  (SELECT COUNT(*) FROM party_visits v WHERE v.guest_id = g.id) AS visits,
  s.status, s.done_at, s.removed_at
  FROM party_guests g LEFT JOIN party_sessions s ON s.id = g.session_id
  ORDER BY COALESCE((SELECT MIN(v.joined_at) FROM party_visits v WHERE v.guest_id = g.id), g.joined_at), g.id`;
export const LINE_HEADER = ["Name", "Phone", "Email", "City", "Instagram", "First signed up (UTC)", "Last signed up (UTC)", "Times in line", "Now", "Flags"];
export function lineRows(rows, now = Date.now()) {
  return rows.map((g) => [
    g.name, g.phone, g.email, g.city, String(g.instagram ?? "").replace(/^@+/, ""),
    iso(g.first_joined_at ?? g.joined_at), iso(g.joined_at), Math.max(1, Number(g.visits) || 0),
    LANE_WORDS[laneOf(g)] ?? "", guestFlags(g, now).map((f) => FLAG_WORDS[f] ?? f).join("; "),
  ]);
}

// ── The songs: the team's Songs list, with the counts the voting page shows (a like counts as the
// page counts it: while the party is on, only once its voter entered the 6-digit code before the
// cutoff), and the full names of the people on each (team only).
export const songCountsSql = (env, endsAtMs) => `SELECT b.code,
  (SELECT COALESCE(SUM(CASE e.action WHEN 'like' THEN 1 ELSE -1 END), 0) FROM like_events e WHERE e.track_id = b.vote_track_id AND ${countedLikesClause(env, "e", endsAtMs)}) AS likes,
  (SELECT COUNT(*) FROM comments c WHERE c.track_id = b.vote_track_id AND c.hidden = 0) AS comments
  FROM booth_tracks b WHERE b.vote_track_id IS NOT NULL`;
export const SONGS_HEADER = ["Code", "Title", "Who is on it", "People", "In the vote", "Likes", "Comments", "Last entered or withdrawn", "Uploaded (UTC)", "File", "Audio download", "Claimed on /track (name, email)"];
const voteWords = (s) => (s.entered ? "yes" : s.pulled ? "no (taken out by the team)" : s.ticked ? "no (entered, not eligible)" : s.changed ? "no (withdrawn)" : "no (never entered)");
// Who claimed a song on /track, with the email they gave: the team's CSV is where that is read.
export const CLAIMS_SQL = `SELECT t.code, p.claim_name, p.email FROM booth_people p JOIN booth_tracks t ON t.id = p.track_id WHERE p.claim_terms_at IS NOT NULL ORDER BY p.attached_at, p.id`;
export function songRows(songs, counts, origin = "", claims = []) {
  return songs.map((s) => {
    const c = counts.get(s.code) ?? { likes: 0, comments: 0 };
    const names = (s.members ?? []).map((m) => m.name ?? "someone not signed up");
    return [
      s.code, s.label, names.join(", "), names.length, voteWords(s), Math.max(0, Number(c.likes) || 0), Number(c.comments) || 0,
      s.changed ? `${s.changed.action} by ${s.changed.by} at ${s.changed.at}` : "", s.uploaded_at ?? "", s.file_name ?? "",
      s.download_url ? `${origin}${s.download_url}` : "",
      claims.filter((p) => p.code === s.code).map((p) => `${p.claim_name} <${p.email}>`).join("; "),
    ];
  });
}

// ── The confirmed votes (Scooter, 13 Dec 2026: "one row per active, email-confirmed vote: track ID,
// vote timestamp, an internal voter ID so we can count unique voters, and self-reported city if
// available. Leave out names, emails, phone numbers, votes that were undone or never confirmed, and
// other activity"). One row per voter per song whose latest action is a like, on a song in the vote
// now, counted exactly as the page counts it (countedLikesClause: email code entered, before the
// close, voter not flagged), so each song's rows add up to the likes the page shows. Its own SQL
// reads only these five columns: no name, email or phone is ever selected.
export const votesSql = (env, endsAtMs) => `SELECT t.id AS track_id,
  (SELECT MIN(b.code) FROM booth_tracks b WHERE b.vote_track_id = t.id) AS song_code,
  e.created_at AS vote_time, e.voter_id, v.city
  FROM like_events e JOIN tracks t ON t.id = e.track_id JOIN voters v ON v.id = e.voter_id
  WHERE e.action = 'like'
    AND e.id = (SELECT MAX(x.id) FROM like_events x WHERE x.voter_id = e.voter_id AND x.track_id = e.track_id)
    AND t.active = 1${partyTrackClause(env)}
    AND ${countedLikesClause(env, "e", endsAtMs)}
  ORDER BY t.sort, t.label, t.id, e.created_at, e.id`;
export const VOTES_HEADER = ["track_id", "song_code", "vote_time_utc", "voter_id", "city"];
export const voteRows = (rows) => rows.map((r) => [r.track_id, r.song_code ?? "", r.vote_time, r.voter_id, r.city ?? ""]);

// ── The voters (Scooter, 20 Dec 2026: "the full list of everyone who voted in the Top Barz holiday
// contest, one row per person ... the name, email, city, and whether they checked the box to get Top
// Barz updates when they voted. Please keep the contact details in the backend and don't publish
// anything"). One row per voter who liked a holiday song at least once (a booth song, undone likes
// included: they voted), signed-in team only, made at the tap like the line file. "Vote counted"
// says whether their likes count on the page (email code entered before the close, not flagged).
export const votersSql = (env, endsAtMs) => `SELECT v.id, v.name, v.email, v.city, v.marketing_opt_in,
  MIN(e.created_at) AS first_vote,
  CASE WHEN ${countedLikesClause(env, "e", endsAtMs)} THEN 1 ELSE 0 END AS counted
  FROM voters v JOIN like_events e ON e.voter_id = v.id JOIN tracks t ON t.id = e.track_id
  WHERE e.action = 'like' AND t.source_name LIKE '${PARTY_TRACK_PREFIX}%'
  GROUP BY v.id ORDER BY first_vote, v.id`;
export const VOTERS_HEADER = ["Name", "Email", "City", "Wants Top Barz updates", "Vote counted", "First vote (UTC)"];
export const voterRows = (rows) => rows.map((r) => [r.name, r.email, r.city, Number(r.marketing_opt_in) === 1 ? "yes" : "no", Number(r.counted) === 1 ? "yes" : "no", r.first_vote ?? ""]);

const stamp = (now) => new Date(now).toISOString().slice(0, 16).replace(/[:T]/g, "-");
const csvResponse = (body, name) => new Response(body, {
  status: 200,
  headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${name}"`, "cache-control": "no-store", "x-robots-tag": "noindex" },
});

export async function lineCsv(env, now = Date.now()) {
  const [rows, asked, said] = (await env.DB.batch([env.DB.prepare(LINE_EXPORT_SQL), env.DB.prepare(ASKED_SQL), env.DB.prepare(ANSWERS_SQL)])).map((r) => r.results ?? []);
  // The team's extra sign-up questions: one column each, removed ones included while anyone answered them.
  const by = new Map(said.map((a) => [`${a.guest_id}:${a.question_id}`, a.value]));
  const extra = (g) => asked.map((q) => by.get(`${g.id}:${q.id}`) ?? "");
  return csvResponse(toCsv([...LINE_HEADER, ...asked.map((q) => q.label)], lineRows(rows, now).map((r, i) => [...r, ...extra(rows[i])])), `topbarz-line-${stamp(now)}.csv`);
}
async function partyEnd(env, now) {
  const [start, end] = await env.DB.batch([env.DB.prepare(START_SETTING_SQL), env.DB.prepare(END_SETTING_SQL)]);
  return votingPhase(env, now, start.results?.[0] ?? null, end.results?.[0] ?? null).endsAt;
}
export async function votesCsv(env, now = Date.now()) {
  const rows = (await env.DB.prepare(votesSql(env, await partyEnd(env, now))).all()).results ?? [];
  return csvResponse(toCsv(VOTES_HEADER, voteRows(rows)), `topbarz-confirmed-votes-${stamp(now)}.csv`);
}
export async function songsCsv(env, now = Date.now(), origin = "") {
  const endsAt = await partyEnd(env, now);
  const [songs, counts, claims] = await Promise.all([teamSongs(env.DB), env.DB.prepare(songCountsSql(env, endsAt)).all(), env.DB.prepare(CLAIMS_SQL).all()]);
  const byCode = new Map((counts.results ?? []).map((r) => [r.code, r]));
  return csvResponse(toCsv(SONGS_HEADER, songRows(songs, byCode, origin, claims.results ?? [])), `topbarz-songs-${stamp(now)}.csv`);
}
export async function votersCsv(env, now = Date.now()) {
  const rows = (await env.DB.prepare(votersSql(env, await partyEnd(env, now))).all()).results ?? [];
  return csvResponse(toCsv(VOTERS_HEADER, voterRows(rows)), `topbarz-voters-${stamp(now)}.csv`);
}
