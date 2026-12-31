// The pure rules of `npm run backup-songs` (scripts/backup-songs.mjs; Sequoia's plan item 18,
// 9 Dec 2026): what a song is called in Drive, when a copy already there is skipped, the verdict on
// R2 against D1, the nightly window, who the folder is shared with, and a D1 handle over wrangler
// so the team's own CSV builders (functions/_lib/party-export.js) run here unchanged.
import fs from "node:fs";
import path from "node:path";
import { parse } from "smol-toml";
import { ROOT, sqlText } from "./cf.mjs";

export const BACKUP_FOLDER = "Top Barz holiday backups";
// The owner of the folder (the account the firm's Google key acts as, as sync-drive does).
export const OWNER = "sequoia@westpeek.ventures";
// The nightly window, in Central dates (both days included).
export const NIGHTLY_FIRST = "2026-12-13";
export const NIGHTLY_LAST = "2027-01-07"; // past NYE at Dumbo House: its songs are recorded after 31 Dec's run
export const SONGS_SQL = "SELECT id, code, file_name, content_type, size, media_key FROM booth_tracks ORDER BY uploaded_at, id";

// A song in Drive: its code, then the engineer's file name.
export const driveName = (song) => `${song.code} - ${song.file_name}`;

// Already copied = a file with this exact name AND this size is in the folder (a half-sent or
// changed file has another size, so it is copied again).
export function alreadyThere(existing, name, size) {
  return (existing.get(name) ?? []).some((s) => Number(s) === Number(size));
}
export function byName(files) {
  const m = new Map();
  for (const f of files) m.set(f.name, [...(m.get(f.name) ?? []), f.size]);
  return m;
}

// R2 against D1: every booth_tracks row must have its audio. → { exit, lines }; exit 0 = go on.
export function r2Verdict(db, songs, found) {
  if (songs.length === 0) return { exit: 2, lines: [`STOPPED: no songs in ${db} yet`] };
  const missing = songs.filter((s) => !found.has(s.code));
  if (missing.length === 0) return { exit: 0, lines: [] };
  return {
    exit: 1,
    lines: [
      ...missing.map((s) => `MISSING ${s.code} ${s.file_name}`),
      `STOPPED: ${missing.length} ${missing.length === 1 ? "song has" : "songs have"} no audio in R2 (${songs.length - missing.length} of ${songs.length} found); nothing was sent to Drive`,
    ],
  };
}

// The last line of a full run. OK only when every song is in Drive and both CSVs went up.
export function finalVerdict({ songs, copied, same, failed, csvFailed }) {
  if (failed.length || csvFailed.length) {
    const what = [failed.length ? `${failed.length} ${failed.length === 1 ? "song" : "songs"} did not reach Drive (${failed.join(", ")})` : "", csvFailed.length ? `${csvFailed.join(" and ")} did not reach Drive` : ""].filter(Boolean).join("; ");
    return { exit: 1, line: `STOPPED: ${what}; run it again (files already there are skipped)` };
  }
  if (copied + same !== songs) return { exit: 1, line: `STOPPED: ${copied + same} of ${songs} songs are in Drive` };
  return { exit: 0, line: `BACKUP OK ${songs} songs (${copied} copied, ${same} already there), line.csv and songs.csv` };
}

// The Central date of a moment, YYYY-MM-DD.
export const centralDate = (now) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(now));
// --nightly only (what the launchd job passes): outside 13–31 Dec 2026 Central it does nothing.
export function nightlyGate(now) {
  const d = centralDate(now);
  if (d > NIGHTLY_LAST) return { run: false, line: "SKIPPED: past the nightly window (13 Dec 2026 to 7 Jan 2027)" };
  if (d < NIGHTLY_FIRST) return { run: false, line: "SKIPPED: before the nightly window (13 Dec 2026 to 7 Jan 2027)" };
  return { run: true };
}

// The people the folder is shared with, viewer-only: the owner plus TBZ_BACKUP_SHARE_WITH.
export function shareList(extra = "") {
  const list = [OWNER, ...String(extra).split(",")].map((s) => s.trim().toLowerCase()).filter(Boolean);
  const bad = list.findIndex((s) => !/^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(s));
  if (bad >= 0) throw new Error(`TBZ_BACKUP_SHARE_WITH entry ${bad} is not an email address`);
  return [...new Set(list)];
}

// A Drive answer that means the key or the account will not take the file (not a passing hiccup):
// 401, or a 403 that is not a rate limit. → the reason, or "".
export function driveRefusal(status, body) {
  const reason = body?.error?.errors?.[0]?.reason || body?.error?.status || body?.error || "";
  if (status === 401) return String(reason || "unauthorized");
  if (status === 403 && !/rateLimit/i.test(String(reason))) return String(reason || "forbidden");
  return "";
}

// Nothing printed carries an address: a Google message that echoes one is masked.
export const masked = (s) => String(s).replace(/[^\s@<>"',;:]+@[^\s@<>"',;:]+/g, "<email>");

// The environment's vars from wrangler.toml (preview's own block, else the top level), so the
// CSV builders count likes as that environment's page does.
export function envVars(envName, tomlText = fs.readFileSync(path.join(ROOT, "wrangler.toml"), "utf8")) {
  const cfg = parse(tomlText);
  return { ...(envName === "preview" ? cfg.env?.preview?.vars : cfg.vars) };
}

// A bound statement as SQL text: ?N / ? outside quotes become literals (sqlText escapes them).
export function bindSql(sql, args) {
  let out = "", next = 0, quote = null;
  for (let i = 0; i < sql.length; ) {
    const c = sql[i];
    if (quote) { out += c; if (c === quote) quote = null; i++; continue; }
    if (c === "'" || c === '"') { quote = c; out += c; i++; continue; }
    if (c !== "?") { out += c; i++; continue; }
    let j = i + 1;
    while (j < sql.length && sql[j] >= "0" && sql[j] <= "9") j++;
    const n = j > i + 1 ? Number(sql.slice(i + 1, j)) - 1 : next++;
    if (n < 0 || n >= args.length) throw new Error(`SQL asks for parameter ${n + 1}, ${args.length} given`);
    const v = args[n];
    out += sqlText(typeof v === "boolean" ? (v ? 1 : 0) : v);
    i = j;
  }
  return out;
}

// An env.DB-like handle (prepare/bind/all/first/batch) over `runSql(sql) → rows`, read-only use.
// One statement at a time, even when the caller asks for several at once: two wrangler runs on a
// local D1 at the same moment fail with SQLITE_BUSY.
export function d1Database(runSql) {
  let chain = Promise.resolve();
  const one = (sql) => { const p = chain.then(() => runSql(sql)); chain = p.catch(() => {}); return p; };
  const stmt = (sql, args = []) => ({
    sql, args,
    bind: (...a) => stmt(sql, a),
    all: async () => ({ results: await one(bindSql(sql, args)) }),
    first: async (col) => { const r = (await one(bindSql(sql, args)))[0] ?? null; return col && r ? r[col] : r; },
  });
  return {
    prepare: (sql) => stmt(sql),
    batch: (list) => Promise.all(list.map((s) => s.all())),
  };
}

// A file stamp, UTC to the minute (the team's downloads use the same shape).
export const stamp = (now) => new Date(now).toISOString().slice(0, 16).replace(/[:T]/g, "-");
