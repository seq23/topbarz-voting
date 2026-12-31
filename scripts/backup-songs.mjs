#!/usr/bin/env node
// Every booth song's audio, plus the line and the songs as the team downloads them, copied into a
// private Drive folder, "Top Barz holiday backups" (Sequoia's plan item 18, 9 Dec 2026: "need to
// make sure storage is happening of mp3 files; ... auto back up to google drive").
//   npm run backup-songs -- --env <preview|production|local> [--dry-run] [--nightly]
// 1. Every booth_tracks row must have its audio in R2: each missing one prints MISSING <code>
//    <file> and the run stops before anything goes to Drive. No songs at all is a stop too.
// 2. Drive, as the firm's own Google key acting for the owner (as sync-drive does): the folder and
//    a subfolder per environment, viewer-only to the owner and TBZ_BACKUP_SHARE_WITH (never a link
//    share; a folder found with one stops the run). A song is `<code> - <file>`, skipped when a
//    file of that name and size is already there; each run adds line-<time>.csv and songs-<time>.csv.
// 3. BACKUP OK <n> songs ... only when every song is in Drive. Never prints an address or a CSV
//    row: file names and counts only. Nothing is written inside the repo (audio waits in the
//    system's temp folder and is removed at the end; the CSVs go from memory to Drive).
// --dry-run: step 1 and the list, nothing written, no Drive. --nightly (the launchd job): outside
// 13 Dec 2026 to 7 Jan 2027 Central it prints SKIPPED and exits 0; by hand it always runs.
// Every run says, once, what it owed and did (Boss OS reads these): `OWED <n> backup files` (every
// song plus line.csv and songs.csv; `unknown` when the songs could not be read), printed as soon as
// it is counted so a killed run reads as short, and `OUTPUT <n> backup files` (those in Drive).
// A launchd run (stdout is the log) then sends that record itself: the job is not under mac-window.
// Exit: 0 OK / SKIPPED, 1 missing audio or a file that did not reach Drive, 2 nothing to back up or
// a bad call, 4 Drive refused the key or the file, 5 the folder is shared beyond named people.
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { lineCsv, songsCsv } from "../functions/_lib/party-export.js";
import { BACKUP_FOLDER, OWNER, SONGS_SQL, alreadyThere, byName, d1Database, driveName, driveRefusal, envVars, finalVerdict, masked, nightlyGate, r2Verdict, shareList, stamp } from "./lib/backup.mjs";
import { ENVS, ROOT, d1, parseArgs, r2Get, targets } from "./lib/cf.mjs";

export const LABEL = "xyz.topbarz.backup-songs";
export const LOG = path.join(os.homedir(), "Library", "Logs", "topbarz-backup.log");
const owedLine = (n) => `OWED ${n ?? "unknown"} backup files`;
const outputLine = (n) => `OUTPUT ${n} backup files`;
const nothingLine = (why) => `NOTHING OWED because ${why}`;

export class DriveRefused extends Error {
  constructor(reason) { super(`Drive refused (${reason})`); this.reason = reason; }
}
const REFUSED = (reason) => `STOPPED: Drive refused the upload (${reason}): the R2 copy and the team's downloads on /team stay the backup`;

// The run, with everything outside injected (tests pass fakes): → the exit code.
// deps: songs() → rows; audio(song) → Buffer | null; csvs(now) → { line, songs } Buffers;
//       drive() → { folder(name, parentId), files(folderId), permissions(id), share(id, email), upload(folderId, name, type, buf) }
// say: where the OWED and OUTPUT lines go, kept apart from the run's own report (out).
export async function runBackup(opts, deps, out = { log: console.log, err: console.error }, say = console.log) {
  const count = { said: false, done: 0 };
  count.owe = (n, why) => {
    count.said = true;
    say(owedLine(n));
    if (n === 0 && why) say(nothingLine(why));
    if (process.env.TBZ_BACKUP_SAID) fs.writeFileSync(process.env.TBZ_BACKUP_SAID, "1");
  };
  try {
    return await backup(opts, deps, out, count);
  } catch (e) {
    throw Object.assign(e, { fromRun: true });
  } finally {
    if (!count.said) count.owe(null);
    say(outputLine(count.done));
  }
}

async function backup({ env, db, dryRun = false, now = Date.now(), shareWith = [OWNER], tmpRoot = os.tmpdir() }, deps, out, count) {
  const log = (s) => out.log(masked(s));
  const err = (s) => out.err(masked(s));
  const songs = await deps.songs();
  if (songs.length === 0) { r2Verdict(db, songs, new Map()).lines.forEach(err); return 2; }
  count.owe(dryRun ? 0 : songs.length + 2, dryRun ? "a dry run writes nothing" : "");

  const tmp = fs.mkdtempSync(path.join(tmpRoot, "tbz-backup-"));
  if (!path.relative(ROOT, tmp).startsWith("..")) { fs.rmSync(tmp, { recursive: true, force: true }); err("STOPPED: the temp folder is inside the repo; set TMPDIR elsewhere"); return 2; }
  try {
    const found = new Map();
    for (const s of songs) {
      const buf = await deps.audio(s);
      if (!buf || buf.length === 0) continue;
      const file = path.join(tmp, String(s.id));
      fs.writeFileSync(file, buf);
      found.set(s.code, { file, size: buf.length });
    }
    const v = r2Verdict(db, songs, found);
    if (v.exit) { v.lines.forEach(err); return v.exit; }

    if (dryRun) {
      for (const s of songs) log(`WOULD COPY ${driveName(s)} (${found.get(s.code).size} bytes, unless already there)`);
      log(`DRY RUN OK ${songs.length} songs in R2 (${db}); nothing written`);
      return 0;
    }

    const drive = await deps.drive();
    const top = await drive.folder(BACKUP_FOLDER, "root");
    const sub = await drive.folder(env, top);
    for (const id of [top, sub]) {
      const wide = (await drive.permissions(id)).filter((p) => p.type !== "user");
      if (wide.length) { err(`STOPPED: the backup folder is shared beyond named people (${wide.map((p) => `${p.type} ${p.role}`).join(", ")}); take that share off in Drive, then run it again`); return 5; }
    }
    const has = new Set((await drive.permissions(top)).map((p) => String(p.emailAddress ?? "").toLowerCase()));
    let added = 0;
    for (const who of shareWith) if (!has.has(who)) { await drive.share(top, who); added++; }
    log(`SHARED viewer-only with ${shareWith.length} ${shareWith.length === 1 ? "person" : "people"} (${added} added this run)`);

    const existing = byName(await drive.files(sub));
    let copied = 0, same = 0;
    const failed = [];
    for (const s of songs) {
      const name = driveName(s);
      const { file, size } = found.get(s.code);
      if (alreadyThere(existing, name, size)) { log(`SAME ${name}`); same++; count.done++; continue; }
      try {
        const up = await drive.upload(sub, name, s.content_type || "application/octet-stream", fs.readFileSync(file));
        if (Number(up?.size) !== size) throw new Error(`Drive kept ${up?.size ?? "no"} bytes of ${size}`);
        log(`COPY ${name}`); copied++; count.done++;
      } catch (e) {
        if (e instanceof DriveRefused) { err(REFUSED(e.reason)); return 4; }
        log(`FAIL ${name} (${e.message})`); failed.push(s.code);
      } finally { fs.rmSync(file, { force: true }); }
    }

    const csv = await deps.csvs(now);
    const csvFailed = [];
    for (const [kind, buf] of [["line", csv.line], ["songs", csv.songs]]) {
      const name = `${kind}-${stamp(now)}.csv`;
      try {
        const up = await drive.upload(sub, name, "text/csv", buf);
        if (Number(up?.size) !== buf.length) throw new Error(`Drive kept ${up?.size ?? "no"} bytes of ${buf.length}`);
        log(`COPY ${name}`); count.done++;
      } catch (e) {
        if (e instanceof DriveRefused) { err(REFUSED(e.reason)); return 4; }
        log(`FAIL ${name} (${e.message})`); csvFailed.push(`${kind}.csv`);
      }
    }
    const fin = finalVerdict({ songs: songs.length, copied, same, failed, csvFailed });
    (fin.exit ? err : log)(fin.line);
    return fin.exit;
  } catch (e) {
    if (e instanceof DriveRefused) { err(REFUSED(e.reason)); return 4; }
    throw e;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// ── The real world: D1 and R2 through wrangler, Drive through its REST API.
export function realDeps(target) {
  const DB = d1Database((sql) => d1(target, sql));
  const env = { ...envVars(target.env), DB };
  const bytes = async (res) => Buffer.from(await res.arrayBuffer()); // keeps the CSV's byte-order mark
  return {
    songs: () => d1(target, SONGS_SQL),
    audio: (s) => r2Get(target, s.media_key),
    csvs: async (now) => ({ line: await bytes(await lineCsv(env, now)), songs: await bytes(await songsCsv(env, now)) }),
    drive: () => connectDrive(JSON.parse(process.env.GSC_SERVICE_ACCOUNT_JSON)),
  };
}

const API = "https://www.googleapis.com/drive/v3";
export async function connectDrive(creds) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  // drive.file (9 Dec 2026): the firm key is delegated drive.file, not drive ("unauthorized_client" on the
  // first live run). It reaches only what this key made, which is all the backup touches: its folder and files.
  const unsigned = b64({ alg: "RS256", typ: "JWT" }) + "." + b64({ iss: creds.client_email, sub: OWNER, scope: "https://www.googleapis.com/auth/drive.file", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 });
  const sig = crypto.createSign("RSA-SHA256").update(unsigned).sign(creds.private_key).toString("base64url");
  const tr = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: unsigned + "." + sig }) });
  const tok = await tr.json().catch(() => ({}));
  if (!tok.access_token) throw new DriveRefused(`the key: ${tok.error ?? `http ${tr.status}`}`);
  const auth = { authorization: `Bearer ${tok.access_token}` };

  async function api(method, url, { json, body, headers = {} } = {}) {
    const res = await fetch(url, { method, headers: { ...auth, ...(json ? { "content-type": "application/json" } : {}), ...headers }, body: json ? JSON.stringify(json) : body });
    if (res.ok) return res;
    const b = await res.json().catch(() => ({}));
    const refused = driveRefusal(res.status, b);
    if (refused) throw new DriveRefused(refused);
    throw new Error(`Drive http ${res.status} ${b?.error?.errors?.[0]?.reason ?? ""}`.trim());
  }
  const q = (s) => s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
  return {
    async folder(name, parent) {
      const query = `name = '${q(name)}' and '${parent}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
      const r = await (await api("GET", `${API}/files?q=${encodeURIComponent(query)}&orderBy=createdTime&fields=files(id)&spaces=drive`)).json();
      if (r.files?.length) return r.files[0].id;
      return (await (await api("POST", `${API}/files?fields=id`, { json: { name, mimeType: "application/vnd.google-apps.folder", parents: [parent] } })).json()).id;
    },
    async files(folderId) {
      const all = [];
      let pageToken = "";
      do {
        const query = `'${folderId}' in parents and trashed = false`;
        const r = await (await api("GET", `${API}/files?q=${encodeURIComponent(query)}&fields=nextPageToken,files(name,size)&pageSize=1000&pageToken=${pageToken}`)).json();
        all.push(...(r.files ?? []));
        pageToken = r.nextPageToken ?? "";
      } while (pageToken);
      return all;
    },
    async permissions(id) {
      return (await (await api("GET", `${API}/files/${id}/permissions?fields=permissions(type,role,emailAddress)`)).json()).permissions ?? [];
    },
    async share(id, email) {
      await api("POST", `${API}/files/${id}/permissions?sendNotificationEmail=false`, { json: { type: "user", role: "reader", emailAddress: email } });
    },
    async upload(folderId, name, type, buf) {
      const start = await api("POST", "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,size", {
        json: { name, parents: [folderId] }, headers: { "x-upload-content-type": type, "x-upload-content-length": String(buf.length) },
      });
      const where = start.headers.get("location");
      if (!where) throw new Error("Drive gave no upload address");
      return (await api("PUT", where, { body: buf, headers: { "content-type": type } })).json();
    },
  };
}

// The whole command line run: → the exit code. Every way out says one OWED line.
async function main(argv) {
  const notOwed = (why) => { console.log(owedLine(0)); console.log(nothingLine(why)); console.log(outputLine(0)); };
  const unknown = () => { console.log(owedLine(null)); console.log(outputLine(0)); };
  const stop = (code, line) => {
    console.error(masked(line));
    unknown();
    if (process.env.TBZ_BACKUP_SAID) fs.writeFileSync(process.env.TBZ_BACKUP_SAID, "1");
    return code;
  };
  let args;
  try { args = parseArgs(argv, { env: "value", "dry-run": "flag", nightly: "flag" }); } catch (e) { return stop(2, `STOPPED: ${e.message}`); }
  if (!ENVS.includes(args.env)) return stop(2, `STOPPED: say which data: --env ${ENVS.join(" | ")}`);
  if (args.nightly) {
    const gate = nightlyGate(Date.now());
    if (!gate.run) { console.log(gate.line); notOwed("tonight is outside the 13 Dec to 7 Jan window"); return 0; }
  }
  let shareWith;
  try { shareWith = shareList(process.env.TBZ_BACKUP_SHARE_WITH ?? ""); } catch (e) { return stop(2, `STOPPED: ${e.message}`); }
  if (!args["dry-run"] && !process.env.GSC_SERVICE_ACCOUNT_JSON) {
    // The key comes from the boss-os vault, vault → process, never onto a command line.
    const vaultRepo = path.join(os.homedir(), "GitHub", "boss-os");
    if (process.env.TBZ_BACKUP_RELAUNCHED || !fs.existsSync(path.join(vaultRepo, "scripts", "vault", "vault.mjs"))) {
      return stop(4, "STOPPED: Drive refused the upload (no Google key: GSC_SERVICE_ACCOUNT_JSON is not set and the boss-os vault did not provide it): the R2 copy and the team's downloads on /team stay the backup");
    }
    // The relaunched run says the OWED line; if it never got that far, this one does.
    const said = path.join(os.tmpdir(), `tbz-backup-said-${process.pid}-${Date.now()}`);
    const r = spawnSync("npm", ["run", "-s", "vault:run", "--", "node", import.meta.filename, ...argv], { cwd: vaultRepo, stdio: "inherit", env: { ...process.env, TBZ_BACKUP_RELAUNCHED: "1", TBZ_BACKUP_SAID: said } });
    if (!fs.existsSync(said)) unknown();
    fs.rmSync(said, { force: true });
    return r.status ?? 1;
  }
  try {
    const target = targets(args.env);
    console.log(`backup-songs ${args.env} (${target.db}, ${target.bucket})${args["dry-run"] ? " dry run" : ""}`);
    return await runBackup({ env: args.env, db: target.db, dryRun: !!args["dry-run"], shareWith }, realDeps(target));
  } catch (e) {
    console.error(masked(`STOPPED: ${e.message}`));
    // runBackup says the line itself; this covers a failure before it.
    if (!(e && e.fromRun)) unknown();
    return 1;
  }
}

// Where this launchd run begins in its log, or null: a hand run (stdout is not the log) and the
// relaunched child (its parent sends) record nothing.
export function recordStart(log = LOG) {
  if (process.env.TBZ_BACKUP_RELAUNCHED) return null;
  try {
    const out = fs.fstatSync(1), file = fs.statSync(log);
    return out.dev === file.dev && out.ino === file.ino ? out.size : null;
  } catch { return null; }
}

// Send the run to Boss OS with the sender every Mac job uses. It never changes this run's result.
function record(code, from, log = LOG) {
  const sender = process.env.TBZ_BACKUP_SENDER || path.join(os.homedir(), ".boss-os", "runtime", "scripts", "ops", "mac-run-record.mjs");
  const r = spawnSync(process.execPath, [sender, "--label", LABEL, "--exit", String(code), "--log", log, "--from", String(from)], {
    stdio: "inherit", timeout: 60_000, env: { ...process.env, PATH: `${path.dirname(process.execPath)}${path.delimiter}${process.env.PATH ?? ""}` },
  });
  if (r.status !== 0) console.error("NAMED STOP [RUN_NOT_RECORDED] Boss OS has no record of this run; the backup's own result stands");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const argv = process.argv.slice(2);
  const from = argv.includes("--nightly") ? recordStart() : null;
  const code = await main(argv);
  if (from !== null) record(code, from);
  process.exit(code);
}
