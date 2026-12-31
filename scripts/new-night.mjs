#!/usr/bin/env node
// "Start with an empty line and keep all the old data" (Scooter, 30 Dec 2026). Every sign-up still open in
// the line (waiting, in the booth, at the upload station) is set to Done, no song, with a
// party_status_events row for the move; open recordings are closed; and the time is kept in the settings
// row party_line_cleared_at, from which the team's line leaves out everyone done or removed before it.
// NOTHING IS DELETED: guests, songs, codes, likes, comments, the team list and the history all stay.
// Everyone can get back in line by signing up again.
//   npm run new-night -- --env preview|production|local [--dry-run]
import { pathToFileURL } from "node:url";
import { LINE_CLEARED_KEY } from "../functions/_lib/party.js";
import { d1, parseArgs, sqlText, stopOnError, targets } from "./lib/cf.mjs";

const OPEN = "removed_at IS NULL AND done_at IS NULL AND id IN (SELECT session_id FROM party_guests)";
export const COUNT_SQL = `SELECT
  (SELECT COUNT(*) FROM party_sessions WHERE ${OPEN} AND status = 'waiting') AS waiting,
  (SELECT COUNT(*) FROM party_sessions WHERE ${OPEN} AND status = 'booth') AS booth,
  (SELECT COUNT(*) FROM party_sessions WHERE ${OPEN} AND status = 'out') AS upload,
  (SELECT COUNT(*) FROM party_takes WHERE closed_at IS NULL AND track_id IS NULL) AS recordings,
  (SELECT COUNT(*) FROM party_guests) AS guests,
  (SELECT COUNT(*) FROM booth_tracks) AS songs`;
// In this order: the events read each place's lane before it moves. member_id 0 is a script, not a person.
export const clearStatements = (now) => [
  `INSERT INTO party_status_events (session_id, from_status, to_status, member_id, at) SELECT id, CASE WHEN status = 'out' THEN 'upload' ELSE status END, 'done', 0, ${now} FROM party_sessions WHERE ${OPEN}`,
  `UPDATE party_sessions SET status = 'out', done_at = ${now}, status_at = ${now} WHERE ${OPEN}`,
  `UPDATE party_takes SET closed_at = ${now} WHERE closed_at IS NULL AND track_id IS NULL`,
  `INSERT INTO settings (key, value) VALUES (${sqlText(LINE_CLEARED_KEY)}, ${sqlText(String(now))}) ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
];

async function main(argv) {
  stopOnError();
  const args = parseArgs(argv, { env: "value", "dry-run": "flag" });
  const target = targets(args.env);
  const [c] = await d1(target, COUNT_SQL);
  console.log(`In line now (${target.env}): ${c.waiting} waiting, ${c.booth} in the booth, ${c.upload} at the upload station, ${c.recordings} recording(s) open.`);
  console.log(`Kept as they are: ${c.guests} sign-up(s), ${c.songs} song(s).`);
  if (args["dry-run"]) return console.log("Dry run: nothing changed.");
  for (const sql of clearStatements(Date.now())) await d1(target, sql);
  const [after] = await d1(target, COUNT_SQL);
  const left = after.waiting + after.booth + after.upload + after.recordings;
  if (left) throw new Error(`The line is not empty: ${left} still open. Run it again.`);
  if (after.guests < c.guests || after.songs < c.songs) throw new Error("Rows went missing. Stop and check.");
  console.log(`NEW NIGHT OK: the line is empty; ${after.guests} sign-up(s) and ${after.songs} song(s) kept.`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main(process.argv.slice(2));
