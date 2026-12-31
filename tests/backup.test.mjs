// `npm run backup-songs` (Sequoia's plan item 18, 9 Dec 2026: "need to make sure storage is
// happening of mp3 files ... auto back up to google drive"): the song's Drive name, the skip rule,
// the verdict on R2 against D1 (a missing song stops the run by name before Drive; no songs is a
// stop, never OK), the nightly window, viewer-only sharing with no address ever printed, a Drive
// refusal that ends as a named stop, and that no CSV or audio is ever written inside the repo.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import { lineCsv, songsCsv } from "../functions/_lib/party-export.js";
import { DriveRefused, runBackup } from "../scripts/backup-songs.mjs";
import { OWNER, alreadyThere, bindSql, byName, d1Database, driveName, nightlyGate, shareList } from "../scripts/lib/backup.mjs";
import { ROOT, makeEnv } from "./helpers.mjs";

const SONGS = [
  { id: 1, code: "111122223333", file_name: "Jingle Remix.mp3", content_type: "audio/mpeg", size: 5, media_key: "booth/a.mp3" },
  { id: 2, code: "444455556666", file_name: "Silent Night (take 2).wav", content_type: "audio/wav", size: 7, media_key: "booth/b.wav" },
];
const AUDIO = { "booth/a.mp3": Buffer.from("aaaaa"), "booth/b.wav": Buffer.from("bbbbbbb") };

// A Drive that remembers what it was asked to do.
function fakeDrive({ files = [], perms = [{ type: "user", role: "owner", emailAddress: OWNER }], refuse = null, failName = null, shortName = null } = {}) {
  const d = { calls: [], uploads: [], shares: [] };
  d.client = {
    folder: async (name, parent) => { d.calls.push(["folder", name, parent]); return `${parent}/${name}`; },
    files: async () => files,
    permissions: async () => perms,
    share: async (id, email) => { d.shares.push([id, email]); },
    upload: async (folder, name, type, buf) => {
      if (refuse) throw new DriveRefused(refuse);
      if (name === failName) throw new Error("socket hang up");
      d.uploads.push({ folder, name, type, size: buf.length, body: buf });
      return { id: "x", size: String(name === shortName ? buf.length - 1 : buf.length) };
    },
  };
  return d;
}
function deps({ songs = SONGS, audio = AUDIO, drive = fakeDrive() } = {}) {
  let touched = false;
  return {
    fake: drive, get driveTouched() { return touched; },
    songs: async () => songs,
    audio: async (s) => audio[s.media_key] ?? null,
    csvs: async () => ({ line: Buffer.from("﻿\"Name\",\"Phone\"\r\n\"Ava\",\"+19015550100\"\r\n"), songs: Buffer.from("﻿\"Code\"\r\n") }),
    drive: async () => { touched = true; return drive.client; },
  };
}
async function run(opts = {}, d = deps()) {
  const lines = [];
  const out = { log: (s) => lines.push(s), err: (s) => lines.push(s) };
  const exit = await runBackup({ env: "production", db: "topbarz-voting", now: Date.parse("2026-12-14T08:00:00Z"), ...opts }, d, out);
  return { exit, lines, text: lines.join("\n"), d };
}

test("a song's Drive name is its code, then the engineer's file name", () => {
  assert.equal(driveName(SONGS[0]), "111122223333 - Jingle Remix.mp3");
  assert.equal(driveName(SONGS[1]), "444455556666 - Silent Night (take 2).wav");
});

test("the skip rule: the same name and size is already there; another size or another name is copied", () => {
  const there = byName([{ name: "111122223333 - Jingle Remix.mp3", size: "5" }]);
  assert.equal(alreadyThere(there, "111122223333 - Jingle Remix.mp3", 5), true, "same name and size: skip");
  assert.equal(alreadyThere(there, "111122223333 - Jingle Remix.mp3", 6), false, "size differs (half sent, or changed): copy");
  assert.equal(alreadyThere(there, "111122223333 - Jingle Remix (2).mp3", 5), false, "another name: copy");
  assert.equal(alreadyThere(byName([]), "x", 0), false, "an empty folder has nothing");
});

test("every song in R2 → each copied once, both CSVs up, BACKUP OK with the count; a second run copies nothing", async () => {
  const first = await run();
  assert.equal(first.exit, 0, first.text);
  assert.deepEqual(first.d.fake.uploads.map((u) => u.name), ["111122223333 - Jingle Remix.mp3", "444455556666 - Silent Night (take 2).wav", "line-2026-12-14-08-00.csv", "songs-2026-12-14-08-00.csv"]);
  assert.ok(first.d.fake.uploads.every((u) => u.folder === "root/Top Barz holiday backups/production"), "into the environment's own subfolder");
  assert.equal(first.lines.filter((l) => l.startsWith("COPY ")).length, 4, "one COPY line per file");
  assert.equal(first.lines.at(-1), "BACKUP OK 2 songs (2 copied, 0 already there), line.csv and songs.csv");
  assert.ok(first.d.fake.uploads[2].body.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])), "the CSV goes up as its bytes (the byte-order mark kept)");
  // Again, with Drive now holding the two songs at their sizes.
  const held = first.d.fake.uploads.slice(0, 2).map((u) => ({ name: u.name, size: String(u.size) }));
  const again = await run({}, deps({ drive: fakeDrive({ files: held }) }));
  assert.equal(again.exit, 0, again.text);
  assert.equal(again.lines.filter((l) => l.startsWith("SAME ")).length, 2);
  assert.deepEqual(again.d.fake.uploads.map((u) => u.name.replace(/-\d.*$/, "")), ["line", "songs"], "only the two CSVs go up again");
  assert.equal(again.lines.at(-1), "BACKUP OK 2 songs (0 copied, 2 already there), line.csv and songs.csv");
  // A copy in Drive of another size (an upload cut off) is sent again.
  const cut = await run({}, deps({ drive: fakeDrive({ files: [{ name: held[0].name, size: "2" }, held[1]] }) }));
  assert.equal(cut.lines.at(-1), "BACKUP OK 2 songs (1 copied, 1 already there), line.csv and songs.csv");
});

test("a song with no audio in R2 stops the run by name, before anything goes to Drive", async () => {
  const d = deps({ audio: { "booth/a.mp3": AUDIO["booth/a.mp3"] } });
  const r = await run({}, d);
  assert.notEqual(r.exit, 0);
  assert.ok(r.lines.includes("MISSING 444455556666 Silent Night (take 2).wav"), r.text);
  assert.match(r.lines.at(-1), /^STOPPED: 1 song has no audio in R2/);
  assert.equal(d.driveTouched, false, "Drive is never opened");
  assert.ok(!/BACKUP OK/.test(r.text));
  // An empty object is no song either.
  const empty = await run({}, deps({ audio: { ...AUDIO, "booth/a.mp3": Buffer.alloc(0) } }));
  assert.ok(empty.lines.includes("MISSING 111122223333 Jingle Remix.mp3"), empty.text);
  assert.notEqual(empty.exit, 0);
});

test("no songs at all is a stop (exit 2), never OK", async () => {
  const d = deps({ songs: [] });
  const r = await run({}, d);
  assert.equal(r.exit, 2);
  assert.deepEqual(r.lines, ["STOPPED: no songs in topbarz-voting yet"]);
  assert.equal(d.driveTouched, false);
});

test("a song that does not reach Drive is a FAIL line and the run stops naming it", async () => {
  const r = await run({}, deps({ drive: fakeDrive({ failName: "444455556666 - Silent Night (take 2).wav" }) }));
  assert.equal(r.exit, 1);
  assert.ok(r.lines.some((l) => l.startsWith("FAIL 444455556666 - Silent Night (take 2).wav")), r.text);
  assert.match(r.lines.at(-1), /^STOPPED: 1 song did not reach Drive \(444455556666\)/);
  // Drive answering with fewer bytes than were sent is not a copy.
  const cut = await run({}, deps({ drive: fakeDrive({ shortName: "111122223333 - Jingle Remix.mp3" }) }));
  assert.equal(cut.exit, 1);
  assert.ok(cut.lines.some((l) => l.startsWith("FAIL 111122223333 - Jingle Remix.mp3 (Drive kept 4 bytes of 5)")), cut.text);
  const csvCut = await run({}, deps({ drive: fakeDrive({ failName: "line-2026-12-14-08-00.csv" }) }));
  assert.equal(csvCut.exit, 1, "the songs alone are not a backup: line.csv must go up too");
  assert.match(csvCut.lines.at(-1), /^STOPPED: line\.csv did not reach Drive/);
});

test("the D1 handle runs one statement at a time (two wrangler runs at once lock a local D1)", async () => {
  let now = 0, most = 0;
  const db = d1Database(async () => { now++; most = Math.max(most, now); await new Promise((r) => setTimeout(r, 5)); now--; return [{ value: null }]; });
  await Promise.all([db.batch([db.prepare("SELECT 1"), db.prepare("SELECT 2").bind(1)]), db.prepare("SELECT 3").first(), db.prepare("SELECT 4").all()]);
  assert.equal(most, 1);
});

test("Drive refusing the key or the file (a service account cannot always own files) stops by name, exit 4", async () => {
  const r = await run({}, deps({ drive: fakeDrive({ refuse: "storageQuotaExceeded" }) }));
  assert.equal(r.exit, 4);
  assert.equal(r.lines.at(-1), "STOPPED: Drive refused the upload (storageQuotaExceeded): the R2 copy and the team's downloads on /team stay the backup");
  assert.ok(!r.lines.some((l) => /^(FAIL|COPY) /.test(l)), `it stops at the first refusal, not one FAIL per song:\n${r.text}`);
  const d = deps();
  d.drive = async () => { throw new DriveRefused("the key: unauthorized_client"); };
  const k = await run({}, d);
  assert.equal(k.exit, 4);
  assert.match(k.lines.at(-1), /^STOPPED: Drive refused the upload \(the key: unauthorized_client\)/);
});

test("sharing is viewer-only to named people; a folder with any other share stops the run; no address is ever printed", async () => {
  const shareWith = shareList("Scooter.Test@Example.com, ");
  assert.deepEqual(shareWith, [OWNER, "scooter.test@example.com"]);
  assert.throws(() => shareList("not-an-address"), /not an email address/);
  const r = await run({ shareWith });
  assert.equal(r.exit, 0, r.text);
  assert.deepEqual(r.d.fake.shares, [["root/Top Barz holiday backups", "scooter.test@example.com"]], "the owner already holds it; only the other is added, on the top folder");
  assert.ok(!r.text.includes("@"), `no address in the output:\n${r.text}`);
  const src = fs.readFileSync(path.join(ROOT, "scripts", "backup-songs.mjs"), "utf8");
  assert.match(src, /type: "user", role: "reader"/, "the one share the script makes is a named reader");
  const open = await run({ shareWith }, deps({ drive: fakeDrive({ perms: [{ type: "user", role: "owner", emailAddress: OWNER }, { type: "domain", role: "reader" }] }) }));
  assert.equal(open.exit, 5);
  assert.match(open.lines.at(-1), /^STOPPED: the backup folder is shared beyond named people \(domain reader\)/);
  assert.equal(open.d.fake.uploads.length, 0, "nothing goes into a folder shared beyond named people");
});

test("--dry-run: the R2 check and the list, nothing written and Drive never opened", async () => {
  const d = deps();
  const r = await run({ dryRun: true }, d);
  assert.equal(r.exit, 0, r.text);
  assert.equal(d.driveTouched, false);
  assert.equal(r.lines.filter((l) => l.startsWith("WOULD COPY ")).length, 2);
  assert.match(r.lines.at(-1), /^DRY RUN OK 2 songs in R2/);
});

test("the nightly window: 13 Dec 2026 to 7 Jan 2027, Central dates (NYE's songs are copied); past it SKIPPED", () => {
  const at = (iso) => nightlyGate(Date.parse(iso));
  assert.equal(at("2026-12-13T08:00:00Z").run, true, "02:00 Central on 13 Dec runs");
  assert.equal(at("2026-12-13T05:59:00Z").run, false, "23:59 Central on 12 Dec does not");
  assert.equal(at("2027-01-01T08:00:00Z").run, true, "02:00 Central on 1 Jan, the night of NYE, runs");
  assert.equal(at("2027-01-08T05:59:00Z").run, true, "23:59 Central on 7 Jan still runs");
  const past = at("2027-01-08T08:00:00Z");
  assert.equal(past.run, false, "02:00 Central on 8 Jan is past it");
  assert.equal(past.line, "SKIPPED: past the nightly window (13 Dec 2026 to 7 Jan 2027)");
  assert.equal(at("2027-06-01T12:00:00Z").run, false);
});

test("the launchd job runs production with --nightly at 02:00, logging outside the repo", () => {
  const plist = fs.readFileSync(path.join(ROOT, "scripts", "launchd", "xyz.topbarz.backup-songs.plist"), "utf8");
  assert.match(plist, /npm run backup-songs -- --env production --nightly/);
  assert.match(plist, /<key>Hour<\/key>\s*<integer>2<\/integer>\s*<key>Minute<\/key>\s*<integer>0<\/integer>/);
  assert.match(plist, /&gt;&gt; "\$HOME\/Library\/Logs\/topbarz-backup\.log" 2&gt;&amp;1/);
  assert.match(plist, /cd "\$HOME\/GitHub\/topbarz-voting"/);
});

test("no CSV and no audio is ever written inside the repo", async () => {
  const list = (dir, acc = []) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if ([".git", "node_modules", ".wrangler"].includes(e.name)) continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) list(p, acc); else acc.push(`${p}:${fs.statSync(p).mtimeMs}`);
    }
    return acc;
  };
  const beforeRun = list(ROOT).sort();
  const r = await run();
  assert.equal(r.exit, 0, r.text);
  assert.deepEqual(list(ROOT).sort(), beforeRun, "the repo is untouched by a run");
  const inside = await run({ tmpRoot: ROOT });
  assert.equal(inside.exit, 2, "a temp folder inside the repo is refused");
  assert.deepEqual(list(ROOT).sort(), beforeRun);
});

test("bindSql: numbered and plain parameters become escaped literals; quoted ? is left alone", () => {
  assert.equal(bindSql("SELECT * FROM t WHERE a = ?1 AND b = ?2 AND c = ?1", [5, "O'Neil"]), "SELECT * FROM t WHERE a = 5 AND b = 'O''Neil' AND c = 5");
  assert.equal(bindSql("SELECT '?' AS q, ? AS a, ? AS b", [null, true]), "SELECT '?' AS q, NULL AS a, 1 AS b");
  assert.throws(() => bindSql("SELECT ?2", [1]), /parameter 2/);
});

// The CSVs are the team's own builders, run over a D1 handle made of SQL text: the bytes must be
// the very ones /team's downloads give from the same data.
let local;
before(async () => { local = await makeEnv({ HOLIDAY_EVENT: "on" }); });
after(async () => { await local?.dispose(); });
test("the line and songs CSVs over the wrangler-style handle are byte for byte the team's downloads", async () => {
  const { env } = local;
  const now = Date.parse("2026-12-14T08:00:00Z");
  const sess = await env.DB.prepare("INSERT INTO party_sessions (code, created_at, status) VALUES ('BKUP', ?1, 'out') RETURNING id").bind(now - 9e5).first();
  const g1 = await env.DB.prepare("INSERT INTO party_guests (session_id, name, phone, email, city, instagram, guest_key, joined_at) VALUES (?1, 'Ava O''Neil', '+19015550100', 'ava.backup@example.com', 'Memphis', '@ava', 'k1', ?2) RETURNING id").bind(sess.id, now - 9e5).first();
  await env.DB.prepare("INSERT INTO party_guests (session_id, name, phone, email, city, guest_key, joined_at) VALUES (?1, '=CMD Bo', '9015550101', 'bo.backup@example.com', 'Bronx', 'k2', ?2)").bind(sess.id, now - 8e5).run();
  const t = await env.DB.prepare("INSERT INTO booth_tracks (code, file_name, content_type, size, media_key, uploaded_at, title) VALUES ('777788889999', 'Ava Carol.mp3', 'audio/mpeg', 5, 'booth/c.mp3', ?1, 'Ava''s ? Carol') RETURNING id").bind(now - 6e5).first();
  await env.DB.prepare("INSERT INTO booth_people (track_id, email, attached_at, guest_id) VALUES (?1, 'ava.backup@example.com', ?2, ?3)").bind(t.id, now - 6e5, g1.id).run();
  const viaText = { ...env, DB: d1Database(async (sql) => (await env.DB.prepare(sql).all()).results) };
  const bytes = async (res) => Buffer.from(await res.arrayBuffer());
  const [line, line2] = [await bytes(await lineCsv(env, now)), await bytes(await lineCsv(viaText, now))];
  assert.ok(line.includes("Ava O'Neil") && line.length > 200, "the line has its rows");
  assert.ok(line2.equals(line), "line.csv: the same bytes");
  const [songs, songs2] = [await bytes(await songsCsv(env, now)), await bytes(await songsCsv(viaText, now))];
  assert.ok(songs.includes("777788889999") && songs.includes("Ava O'Neil"), "the songs have the song and who is on it");
  assert.ok(songs2.equals(songs), "songs.csv: the same bytes");
});
