#!/usr/bin/env node
// The final tally and the contact list, as two CSVs in exports/<env>-<time>/ (git-ignored: voter
// data never enters the repo).
//   node scripts/export.mjs --env production
// tally.csv:    rank, track, slug, likes, likes_verified, comments, tie_break_order, first_reached_at, last_reached_at
// contacts.csv: name, email, city, marketing_opt_in, first_interaction_at, flagged, flag_reason, verified
// entries.csv:  entry, first_name, last_name, city, email, phone, instagram, track_title, in_group, rules_agreed_at, track_file, entered_at
// entry-members.csv: entry, first_name, last_name, email (the other people in a group recording)
// (9 Oct 2026, the contest entry at /entry; the tally is skipped while there are no tracks, the entries are not)
//   node scripts/export.mjs --env production --party --votes
// confirmed-votes.csv ONLY (13 Dec 2026, Scooter: "a staff-only CSV of verified votes"): track_id,
// song_code, vote_time_utc, voter_id, city; one row per vote that counts on the page now, the same
// query as /team's "Download the confirmed votes" (functions/_lib/party-export.js votesSql). No name,
// email or phone is read. Stops (exit 2) when there is no confirmed vote yet.
// Likes from flagged voters and hidden comments are not counted. One row per voter (email is unique).
// `likes` counts every voter who is not flagged and not waiting on a code (what the page shows, and what the rank uses;
// while some voter was let in without a code, the site is asked whether codes are on and when voting ends);
// `likes_verified` is the part of it from voters who entered an email code. `verified` is "yes",
// or "no (<why>)": before_verification, pending (sent a code, never let in), mail_budget,
// mail_error, verification_off.
import fs from "node:fs";
import path from "node:path";
import { HELD_REASONS, computeTally, likesHeld } from "../functions/_lib/tally.js";
import { SITE_ORIGIN } from "../public/js/site.js";
import { PARTY_TRACK_PREFIX } from "../functions/_lib/party.js";
import { PARTY_END_KEY, PARTY_VOTING_ENDS_AT } from "../functions/_lib/config.js";
import { ROOT, d1, parseArgs, stopOnError, targets } from "./lib/cf.mjs";
import { VOTES_HEADER, toCsv as safeCsv, voteRows, votesSql } from "../functions/_lib/party-export.js";
import { toCsv } from "./lib/csv.mjs";

export function tallyCsv(rows) {
  return toCsv(
    ["rank", "track", "slug", "likes", "likes_verified", "comments", "tie_break_order", "first_reached_at", "last_reached_at"],
    rows.map((r) => [r.rank, r.label, r.slug, r.likes, r.likes_verified, r.comments, r.tie_break_order, r.first_reached_at ?? "", r.last_reached_at ?? ""]),
  );
}
// "yes", or "no (<why>)". A row that says neither is a bug in the data, so it is named, not hidden.
export function verifiedCell(v) {
  return v.verified ? "yes" : `no (${v.unverified_reason || "unknown"})`;
}
export function contactsCsv(voters) {
  const yn = (v) => (v ? "yes" : "no");
  return toCsv(
    ["name", "email", "city", "marketing_opt_in", "first_interaction_at", "flagged", "flag_reason", "verified"],
    voters.map((v) => [v.name, v.email, v.city, yn(v.marketing_opt_in), v.created_at, yn(v.flagged), v.flag_reason ?? "", verifiedCell(v)]),
  );
}

export function entriesCsv(rows) {
  return toCsv(
    ["entry", "first_name", "last_name", "city", "email", "phone", "instagram", "track_title", "in_group", "rules_agreed_at", "track_file", "entered_at"],
    rows.map((r) => [r.id, r.first_name, r.last_name, r.city, r.email, r.phone, r.instagram, r.track_title, r.in_group ? "yes" : "no", new Date(r.rules_agreed_at).toISOString(), r.file_name, new Date(r.created_at).toISOString()]),
  );
}
export function entryMembersCsv(rows) {
  return toCsv(["entry", "first_name", "last_name", "email"], rows.map((r) => [r.entry_id, r.first_name, r.last_name, r.email]));
}
export const ENTRIES_SQL = "SELECT e.id, e.first_name, e.last_name, e.city, e.email, e.phone, e.instagram, e.track_title, e.in_group, e.rules_agreed_at, e.created_at, u.file_name FROM entries e JOIN entry_uploads u ON u.id = e.upload_id ORDER BY e.id";
// Which like events the tally takes (the party's rule, else the one the page counts by).
export const tallyCounts = (e, { party, partyEnd, codesOn, endsAtMs }) => (party ? partyCounts(e, partyEnd) : !likesHeld(e, { codesOn, endsAtMs }));

const SITE = { production: SITE_ORIGIN, preview: "https://staging.topbarz-voting.pages.dev", local: "http://localhost:8788" };
// What the page counts by outside the party: whether codes are on, and when voting ends. This script
// cannot see the site's settings, so it asks the site; an answer it cannot read stops the export.
export async function siteVoting(url, get = fetch) {
  let body = null;
  try {
    const res = await get(`${url}/api/state`);
    if (res.ok) body = await res.json();
  } catch { /* unread: refused below */ }
  const codesOn = body?.verification?.available;
  const endsAtMs = body?.voting_ends_at === null ? Infinity : Date.parse(body?.voting_ends_at);
  if (typeof codesOn !== "boolean" || Number.isNaN(endsAtMs)) {
    throw new Error(`could not read from ${url} whether codes are on and when voting ends, so the tally cannot be counted. Nothing written.`);
  }
  return { codesOn, endsAtMs };
}
// A party like counts: its voter entered a code, before the end, and the like itself is before it.
export function partyCounts(e, endsAt = PARTY_VOTING_ENDS_AT) {
  const end = Date.parse(endsAt ?? "");
  if (!e.verified) return false;
  if (!Number.isFinite(end)) return true;
  return Date.parse(e.created_at) < end && (!e.verified_at || Date.parse(e.verified_at) < end);
}

// The party's end for the tally: the team's saved end (settings party_voting_ends_at, moved on /team)
// when it is a real time, else the default. A saved value that is not a time never means "no end".
export const partyEndFrom = (saved) => (saved && Number.isFinite(Date.parse(saved)) ? saved : PARTY_VOTING_ENDS_AT);

export const ENTRY_MEMBERS_SQL = "SELECT entry_id, first_name, last_name, email FROM entry_members ORDER BY entry_id, id";

if (import.meta.url === `file://${process.argv[1]}`) {
  stopOnError();
  const args = parseArgs(process.argv.slice(2), { env: "value", party: "flag", votes: "flag" });
  if (!args.env) { console.error("STOPPED: say which data: --env local | preview | production"); process.exit(2); }
  const target = targets(args.env);
  if (args.votes) {
    if (!args.party) { console.error("STOPPED: --votes is the holiday contest's confirmed votes: add --party"); process.exit(2); }
    const saved = (await d1(target, `SELECT value FROM settings WHERE key = '${PARTY_END_KEY}'`))[0]?.value;
    const rows = await d1(target, votesSql({ HOLIDAY_EVENT: "on" }, Date.parse(partyEndFrom(saved))));
    if (rows.length === 0) { console.error(`STOPPED: ${target.db} has no confirmed vote yet; nothing written.`); process.exit(2); }
    const dir = path.join(ROOT, "exports", `${args.env}-${new Date().toISOString().replace(/[:.]/g, "-")}`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "confirmed-votes.csv"), safeCsv(VOTES_HEADER, voteRows(rows)), { mode: 0o600 });
    const perSong = new Map();
    for (const r of rows) perSong.set(r.song_code ?? r.track_id, (perSong.get(r.song_code ?? r.track_id) ?? 0) + 1);
    console.log(`${args.env}: ${rows.length} confirmed vote(s) from ${new Set(rows.map((r) => r.voter_id)).size} voter(s) on ${perSong.size} song(s): ${[...perSong].map(([k, n]) => `${k} ${n}`).join(", ")}.`);
    console.log(`VOTES OK ${rows.length} written: ${dir}/confirmed-votes.csv (as of ${new Date().toISOString()})`);
    process.exit(0);
  }
  // --party: the holiday party's tally, its own songs only (the vote the page shows while the party is on).
  const tracks = (await d1(target, "SELECT id, slug, label, source_name, created_at FROM tracks WHERE active = 1")).filter((t) => !args.party || t.source_name.startsWith(PARTY_TRACK_PREFIX));
  // The party's votes count only after the 6-digit email code (Scooter, 18 Nov 2026), entered before
  // voting closed (19 Nov 2026: "make sure votes after the cutoff don't count"), as on the page.
  // The end is the team's saved one when they moved it on /team (party_window_changes), else the default.
  const savedEnd = args.party ? (await d1(target, `SELECT value FROM settings WHERE key = '${PARTY_END_KEY}'`))[0]?.value : null;
  const partyEnd = partyEndFrom(savedEnd);
  const liked = await d1(target, "SELECT e.id, e.track_id, e.action, e.created_at, v.verified, v.verified_at, v.unverified_reason FROM like_events e JOIN voters v ON v.id = e.voter_id WHERE v.flagged = 0 ORDER BY e.id");
  const site = !args.party && liked.some((e) => HELD_REASONS.includes(e.unverified_reason)) ? await siteVoting(SITE[args.env]) : {};
  const events = liked.filter((e) => tallyCounts(e, { party: args.party, partyEnd, ...site }));
  const commentRows = await d1(target, "SELECT track_id, COUNT(*) AS n FROM comments WHERE hidden = 0 GROUP BY track_id");
  const voters = await d1(target, "SELECT name, email, city, marketing_opt_in, created_at, flagged, flag_reason, verified, unverified_reason FROM voters ORDER BY created_at, id");
  const entries = await d1(target, ENTRIES_SQL);
  if (tracks.length === 0 && entries.length === 0) { console.error(`STOPPED: ${target.db} has no active tracks and no entries; there is nothing to export.`); process.exit(1); }

  const dir = path.join(ROOT, "exports", `${args.env}-${new Date().toISOString().replace(/[:.]/g, "-")}`);
  fs.mkdirSync(dir, { recursive: true });
  if (entries.length > 0) {
    fs.writeFileSync(path.join(dir, "entries.csv"), entriesCsv(entries), { mode: 0o600 });
    fs.writeFileSync(path.join(dir, "entry-members.csv"), entryMembersCsv(await d1(target, ENTRY_MEMBERS_SQL)), { mode: 0o600 });
    console.log(`${args.env}: ${entries.length} contest entr${entries.length === 1 ? "y" : "ies"}.`);
  }
  if (tracks.length === 0) {
    console.log(`No active tracks in ${target.db}: the tally is skipped; the entries are written.`);
    console.log(`Written: ${dir}/entries.csv and entry-members.csv`);
    process.exit(0);
  }
  // The party's tie-break is its published rule: the tied track entered first wins (rules section 5).
  const tally = computeTally(tracks, events, Object.fromEntries(commentRows.map((r) => [r.track_id, r.n])), { tieBreak: args.party ? "entered" : "reached" });
  fs.writeFileSync(path.join(dir, "tally.csv"), tallyCsv(tally));
  fs.writeFileSync(path.join(dir, "contacts.csv"), contactsCsv(voters), { mode: 0o600 });
  const top = tally[0];
  const tied = tally.filter((r) => r.likes === top.likes).length;
  console.log(`${args.env}: ${tally.length} track(s), ${events.length} like event(s), ${voters.length} voter(s) (${voters.filter((v) => v.flagged).length} flagged, ${voters.filter((v) => v.verified).length} verified by email code).`);
  console.log(`Leader: ${top.label} with ${top.likes} like(s)${tied > 1 ? ` — ${tied} tracks tied; order is by ${args.party ? "the rules' tie-break (the tied track entered first wins)" : "the PROPOSED tie-break (first to reach the count)"}` : ""}.`);
  console.log(`Written: ${dir}/tally.csv and contacts.csv${entries.length > 0 ? ", entries.csv and entry-members.csv" : ""}`);
}
