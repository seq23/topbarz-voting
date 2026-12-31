#!/usr/bin/env node
// The voting site on THROWAWAY local data, for the customer walk (journeys-local.json, run by
// .github/workflows/journeys.yml). It exists so the vote path (heart, gate, "Vote counted", Top Voted)
// can be walked in a real browser while the real contest is closed, without ever writing a live vote.
//
//   node scripts/walk-server.mjs            (stays running; Ctrl-C or kill stops it and deletes the data)
//
// What it does: a temp folder is the whole database and bucket (wrangler `--persist-to`); the local D1 gets the
// real migrations; 4 made-up tracks go in with a small silent audio file and a few made-up likes, plus one booth song for the crew code; the dev server starts on port 8788 with
// the vote window pinned open, the email code and the holiday party switched OFF (no mail is ever sent: there is
// no mail key), and analytics off (nothing leaves the machine). It never reads the vault, never talks to
// Cloudflare, and never touches the real booth/. The same bindings tests/smoke.mjs uses.
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const WRANGLER = path.join(ROOT, "node_modules", ".bin", "wrangler");
export const WALK_CODE = "2733";
export const PORT = Number(process.env.WALK_PORT ?? 8788);
export const WALK_TRACKS = [
  { slug: "walk-ava", label: "Ava Walker" },
  { slug: "walk-ben", label: "Ben Walker" },
  { slug: "walk-cy", label: "Cy Walker" },
  { slug: "walk-dee", label: "Dee Walker" },
];
// Likes seeded from made-up voters, so Top Voted has ONE right order for the walk to check: Dee, Cy, Ben, then Ava
// (the walk's own fan likes Ava once).
export const WALK_LIKES = { "walk-dee": 3, "walk-cy": 2, "walk-ben": 1 };

// Refuses to run against anything that is not a throwaway folder it just made.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tbz-walk-"));
const env = { ...process.env, WRANGLER_SEND_METRICS: "false", NO_COLOR: "1", CI: "1" };
const wr = (args) => execFileSync(WRANGLER, [...args, "--persist-to", dir], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" });

const port = await new Promise((resolve, reject) => {
  const s = net.createServer();
  s.once("error", reject);
  s.listen(PORT, "127.0.0.1", () => s.close(() => resolve(PORT)));
}).catch(() => { console.error(`STOPPED [WALK_PORT_BUSY]: port ${PORT} is in use`); process.exit(2); });

wr(["d1", "migrations", "apply", "topbarz-voting", "--local"]);
const audio = path.join(dir, "walk.mp3");
fs.writeFileSync(audio, Buffer.from(Array.from({ length: 4096 }, (_, i) => i % 256)));
const stamp = "2026-10-02T00:00:00.000Z";
const rows = [];
for (const [i, t] of WALK_TRACKS.entries()) {
  const key = `tracks/${t.slug}-0000000000.mp3`;
  wr(["r2", "object", "put", `topbarz-voting-media/${key}`, "--file", audio, "--content-type", "audio/mpeg", "--local"]);
  rows.push(`('${t.slug}', '${t.label}', '${t.label}', '${key}', 1000, ${(i + 1) * 10}, 1, '${stamp}', '${stamp}')`);
}
wr(["d1", "execute", "topbarz-voting", "--local", "--yes", "--command",
  `INSERT INTO tracks (slug, label, source_name, audio_key, duration_ms, sort, active, created_at, updated_at) VALUES ${rows.join(", ")}`]);

const fans = Array.from({ length: Math.max(...Object.values(WALK_LIKES)) }, (_, i) => `walk-seed-${i + 1}@example.invalid`);
wr(["d1", "execute", "topbarz-voting", "--local", "--yes", "--command", [
  `INSERT INTO voters (name, email, email_key, city, created_at) VALUES ${fans.map((e) => `('Walk Seed', '${e}', '${e}', 'Memphis', '${stamp}')`).join(", ")}`,
  ...Object.entries(WALK_LIKES).map(([slug, n]) => `INSERT INTO like_events (voter_id, track_id, action, created_at) SELECT v.id, t.id, 'like', '${stamp}' FROM voters v, tracks t WHERE t.slug = '${slug}' AND v.email IN (${fans.slice(0, n).map((e) => `'${e}'`).join(", ")})`),
].join("; ")]);

// One booth song, so the walk can type a crew code at /track.
const boothKey = `booth/${"0".repeat(32)}.mp3`;
wr(["r2", "object", "put", `topbarz-voting-media/${boothKey}`, "--file", audio, "--content-type", "audio/mpeg", "--local"]);
wr(["d1", "execute", "topbarz-voting", "--local", "--yes", "--command",
  `INSERT INTO booth_tracks (code, file_name, content_type, size, media_key, uploaded_at) VALUES ('${WALK_CODE}', 'walk-song.mp3', 'audio/mpeg', 4096, '${boothKey}', ${Date.parse(stamp)})`]);

const bindings = [
  "VOTING_ENDS_AT=2099-01-01T00:00:00Z", "VOTING_STARTS_AT=2020-01-01T00:00:00Z", "VOTER_TOKEN_SECRET=walk-only-not-a-secret",
  "EMAIL_VERIFICATION=off", "HOLIDAY_EVENT=off", "PARTS_ON=search reactions top-voted", "APP_ENV=local",
].flatMap((b) => ["--binding", b]);
const server = spawn(WRANGLER, ["pages", "dev", "public", "--port", String(port), "--persist-to", dir, ...bindings, "--show-interactive-dev-session=false"], { cwd: ROOT, env, stdio: "inherit" });
const stop = () => { server.kill("SIGTERM"); fs.rmSync(dir, { recursive: true, force: true }); };
process.on("SIGTERM", () => { stop(); process.exit(0); });
process.on("SIGINT", () => { stop(); process.exit(0); });
server.on("exit", (code) => { fs.rmSync(dir, { recursive: true, force: true }); process.exit(code ?? 1); });
