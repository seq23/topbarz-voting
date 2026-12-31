// What the song backup tells Boss OS: one `OWED <n> backup files` line on every way out, `OUTPUT`
// equal to the files really in Drive, "could not count" never read as nothing owed, and the launchd
// run sending that record itself (it does not run under mac-window).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";
import { DriveRefused, LABEL, LOG, runBackup } from "../scripts/backup-songs.mjs";
import { OWNER } from "../scripts/lib/backup.mjs";

const ROOT = path.join(import.meta.dirname, "..");
const SCRIPT = path.join(ROOT, "scripts", "backup-songs.mjs");
const SONGS = [
  { id: 1, code: "111122223333", file_name: "a.mp3", content_type: "audio/mpeg", media_key: "booth/a.mp3" },
  { id: 2, code: "444455556666", file_name: "b.wav", content_type: "audio/wav", media_key: "booth/b.wav" },
];
const AUDIO = { "booth/a.mp3": Buffer.from("aaaaa"), "booth/b.wav": Buffer.from("bbbbbbb") };

async function run({ songs = async () => SONGS, audio = AUDIO, upload = async (name, buf) => ({ size: String(buf.length) }), files = [], dryRun = false } = {}) {
  const lines = [];
  const out = { log: (s) => lines.push(s), err: (s) => lines.push(s) };
  const deps = {
    songs,
    audio: async (s) => audio[s.media_key] ?? null,
    csvs: async () => ({ line: Buffer.from("l"), songs: Buffer.from("ss") }),
    drive: async () => ({
      folder: async (name) => name,
      permissions: async () => [{ type: "user", emailAddress: OWNER }],
      share: async () => {},
      files: async () => files,
      upload: async (folder, name, type, buf) => upload(name, buf, lines),
    }),
  };
  let code, threw;
  try { code = await runBackup({ env: "production", db: "d", dryRun }, deps, out, out.log); } catch (e) { threw = e.message; }
  return { code, threw, lines, said: lines.filter((l) => /^(OWED|OUTPUT|NOTHING OWED) /.test(l)) };
}

test("a full night owes every song and both CSVs, and says so again when they are already there", async () => {
  assert.deepEqual((await run()).said, ["OWED 4 backup files", "OUTPUT 4 backup files"]);
  const files = [{ name: "111122223333 - a.mp3", size: "5" }, { name: "444455556666 - b.wav", size: "7" }];
  assert.deepEqual((await run({ files })).said, ["OWED 4 backup files", "OUTPUT 4 backup files"]);
});

test("a song or a CSV that does not reach Drive is not counted as done", async () => {
  const song = await run({ upload: async (name, buf) => ({ size: name.startsWith("1111") ? "1" : String(buf.length) }) });
  assert.equal(song.code, 1);
  assert.deepEqual(song.said, ["OWED 4 backup files", "OUTPUT 3 backup files"]);
  const csv = await run({ upload: async (name, buf) => ({ size: name.startsWith("line-") ? "0" : String(buf.length) }) });
  assert.equal(csv.code, 1);
  assert.deepEqual(csv.said, ["OWED 4 backup files", "OUTPUT 3 backup files"]);
});

test("Drive refusing, or a song missing from R2, leaves the files owed with none done", async () => {
  const refused = await run({ upload: async () => { throw new DriveRefused("quota"); } });
  assert.equal(refused.code, 4);
  assert.deepEqual(refused.said, ["OWED 4 backup files", "OUTPUT 0 backup files"]);
  const missing = await run({ audio: {} });
  assert.equal(missing.code, 1);
  assert.deepEqual(missing.said, ["OWED 4 backup files", "OUTPUT 0 backup files"]);
});

test("songs that could not be read, or none at all, are unknown, never nothing owed", async () => {
  const unread = await run({ songs: async () => { throw new Error("D1 is down"); } });
  assert.equal(unread.threw, "D1 is down");
  assert.deepEqual(unread.said, ["OWED unknown backup files", "OUTPUT 0 backup files"]);
  const none = await run({ songs: async () => [] });
  assert.equal(none.code, 2);
  assert.deepEqual(none.said, ["OWED unknown backup files", "OUTPUT 0 backup files"]);
});

test("the count is said before the first upload, so a killed run reads as short", async () => {
  let atFirstUpload;
  await run({ upload: async (name, buf, lines) => { atFirstUpload ??= lines.includes("OWED 4 backup files"); return { size: String(buf.length) }; } });
  assert.equal(atFirstUpload, true);
});

test("a dry run owes nothing and says why", async () => {
  assert.deepEqual((await run({ dryRun: true })).said, ["OWED 0 backup files", "NOTHING OWED because a dry run writes nothing", "OUTPUT 0 backup files"]);
});

// ── The command line, as launchd runs it.
const AT = (iso) => `data:text/javascript,Date.now=()=>${Date.parse(iso)}`;
const AFTER = "2027-01-12T08:00:00Z"; // past the nightly window

const made = [];
after(() => made.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));
function home() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tbz-owed-"));
  made.push(dir);
  const log = path.join(dir, "Library", "Logs", "topbarz-backup.log");
  fs.mkdirSync(path.dirname(log), { recursive: true });
  fs.writeFileSync(log, "an earlier night\n");
  const sent = path.join(dir, "sent.json");
  const sender = path.join(dir, "sender.mjs");
  fs.writeFileSync(sender, `import fs from "node:fs"; fs.writeFileSync(${JSON.stringify(sent)}, JSON.stringify(process.argv.slice(2))); process.exit(Number(process.env.FAKE_SENDER_EXIT ?? 0));`);
  return { dir, log, sent, sender };
}
function cli(h, args, { when = AFTER, toLog = false, env = {} } = {}) {
  const fd = toLog ? fs.openSync(h.log, "a") : null;
  const clean = { PATH: process.env.PATH, HOME: h.dir, TMPDIR: os.tmpdir(), TBZ_BACKUP_SENDER: h.sender, ...env };
  const r = spawnSync(process.execPath, ["--import", AT(when), SCRIPT, ...args], { encoding: "utf8", env: clean, stdio: ["ignore", fd ?? "pipe", fd ?? "pipe"] });
  if (fd !== null) fs.closeSync(fd);
  const text = toLog ? fs.readFileSync(h.log, "utf8") : `${r.stdout}${r.stderr}`;
  return { status: r.status, text, owed: text.match(/^OWED .*$/gm) ?? [] };
}

test("outside the nightly window: nothing owed, with the reason", () => {
  const r = cli(home(), ["--env", "production", "--nightly"]);
  assert.equal(r.status, 0);
  assert.deepEqual(r.owed, ["OWED 0 backup files"]);
  assert.match(r.text, /^NOTHING OWED because tonight is outside the 13 Dec to 7 Jan window$/m);
});

test("a bad call says unknown, not nothing owed", () => {
  const r = cli(home(), ["--nightly"]);
  assert.equal(r.status, 2);
  assert.deepEqual(r.owed, ["OWED unknown backup files"]);
});

// A stand-in boss-os vault: `npm run vault:run -- node <script> …` as the real one is called.
function vault(h, body) {
  const repo = path.join(h.dir, "GitHub", "boss-os");
  fs.mkdirSync(path.join(repo, "scripts", "vault"), { recursive: true });
  fs.writeFileSync(path.join(repo, "package.json"), JSON.stringify({ scripts: { "vault:run": "node scripts/vault/vault.mjs" } }));
  fs.writeFileSync(path.join(repo, "scripts", "vault", "vault.mjs"), body);
}

test("a vault that fails before the backup starts still says one unknown line", () => {
  const h = home();
  vault(h, "process.exit(3);");
  const r = cli(h, ["--env", "production"]); // no --nightly: the relaunched run keeps the real clock
  assert.equal(r.status, 3);
  assert.deepEqual(r.owed, ["OWED unknown backup files"]);
});

test("a relaunched run that says its own line is not said twice", () => {
  const h = home();
  // the vault hands back no Google key, so the relaunched run stops by name
  vault(h, `import { spawnSync } from "node:child_process"; const [, ...rest] = process.argv.slice(2); process.exit(spawnSync(process.execPath, rest, { stdio: "inherit" }).status);`);
  const r = cli(h, ["--env", "production"]); // no --nightly: the relaunched run keeps the real clock
  assert.equal(r.status, 4);
  assert.match(r.text, /no Google key/);
  assert.deepEqual(r.owed, ["OWED unknown backup files"]);
});

test("a launchd run sends its own record, from where it began in the log; a hand run sends nothing", () => {
  const h = home();
  const from = fs.statSync(h.log).size;
  assert.equal(cli(h, ["--env", "production", "--nightly"]).status, 0);
  assert.equal(fs.existsSync(h.sent), false, "stdout was not the log");
  assert.equal(cli(h, ["--env", "production", "--nightly"], { toLog: true }).status, 0);
  assert.deepEqual(JSON.parse(fs.readFileSync(h.sent, "utf8")), ["--label", LABEL, "--exit", "0", "--log", h.log, "--from", String(from)]);
});

test("a record that could not be sent is named and leaves the backup's result alone", () => {
  const h = home();
  const r = cli(h, ["--env", "production", "--nightly"], { toLog: true, env: { FAKE_SENDER_EXIT: "6" } });
  assert.equal(r.status, 0);
  assert.match(r.text, /NAMED STOP \[RUN_NOT_RECORDED\]/);
});

test("the launchd job's label and log are the ones the record is sent with", () => {
  const plist = fs.readFileSync(path.join(ROOT, "scripts", "launchd", `${LABEL}.plist`), "utf8");
  assert.ok(plist.includes(`<string>${LABEL}</string>`));
  assert.ok(plist.includes(`$HOME/${path.relative(os.homedir(), LOG)}`), "the log the plist writes to");
});
