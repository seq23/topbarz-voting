#!/usr/bin/env node
// Puts beat audio in storage and points the beats at it. The files are never in the repo; they come from the owner's machine.
//   npm run load-beats -- --target local|preview --beat <beat id>=<audio file> [--beat ...] [--seconds 60] [--raw] [--dry-run]
// Each file is cut to --seconds with a short fade and made a 192 kbps MP3 with ffmpeg; --raw sends it as it is. One file may be
// given to more than one beat. For the preview, run it through the vault so wrangler is signed in. Production is refused.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { q } from "./lib/seed-sql.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const TYPES = { ".mp3": "audio/mpeg", ".wav": "audio/wav", ".m4a": "audio/mp4" };
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i === -1 ? null : args[i + 1] ?? ""; };
const target = opt("--target");
const seconds = Number(opt("--seconds") || 60);
const stop = (m, code = 2) => { console.error(m); process.exit(code); };

if (target === "production" || target === "prod") stop("LOAD_BEATS_REFUSED: production holds no beats until the launch.");
const beats = args.flatMap((a, i) => (a === "--beat" ? [args[i + 1] || ""] : [])).map((s) => { const i = s.indexOf("="); return { id: s.slice(0, i), file: path.resolve(s.slice(i + 1)) }; });
if (!["local", "preview"].includes(target) || !beats.length || !(seconds > 0 && seconds <= 600)) stop("usage: load-beats --target local|preview --beat <beat id>=<audio file> [--seconds 60] [--raw] [--dry-run]");
for (const b of beats) {
  if (!/^beat-[a-z0-9-]{1,60}$/.test(b.id)) stop(`LOAD_BEATS_INVALID: "${b.id}" is not a beat id (they look like beat-beat-01).`);
  if (!fs.existsSync(b.file)) stop(`LOAD_BEATS_INVALID: no file for ${b.id}.`);
}
if (args.includes("--dry-run")) { console.log(`${beats.length} beats for ${target}`); process.exit(0); }

const remote = target === "preview";
const wrangler = (...a) => spawnSync("npx", ["wrangler", ...a], { cwd: ROOT, stdio: ["ignore", "ignore", "inherit"] }).status === 0;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "booth-beats-"));
try {
  const updates = [];
  for (const b of beats) {
    let file = b.file;
    if (!args.includes("--raw")) {
      file = path.join(dir, `${b.id}.mp3`);
      const r = spawnSync("ffmpeg", ["-v", "error", "-y", "-i", b.file, "-t", String(seconds), "-af", `afade=t=out:st=${Math.max(0, seconds - 1)}:d=1`, "-map", "0:a:0", "-map_metadata", "-1", "-ar", "44100", "-b:a", "192k", file], { stdio: ["ignore", "ignore", "inherit"] });
      if (r.status !== 0) stop(`LOAD_BEATS_FAILED: ffmpeg could not read the file for ${b.id}.`, 1);
    }
    const ext = path.extname(file).toLowerCase();
    if (!TYPES[ext]) stop(`LOAD_BEATS_INVALID: ${b.id} must be MP3, WAV or M4A.`);
    const key = `beats/${b.id}-${createHash("sha256").update(fs.readFileSync(file)).digest("hex").slice(0, 12)}${ext}`;
    if (!wrangler("r2", "object", "put", `${remote ? "topbarz-booth-media-preview" : "topbarz-booth-media"}/${key}`, "--file", file, "--content-type", TYPES[ext], remote ? "--remote" : "--local")) stop(`LOAD_BEATS_FAILED: storage refused ${b.id}.`, 1);
    updates.push(`UPDATE beats SET file_key = ${q(key)} WHERE id = ${q(b.id)}`);
  }
  const sql = path.join(dir, "beats.sql");
  fs.writeFileSync(sql, `${updates.join(";\n")};\n`);
  if (!wrangler("d1", "execute", ...(remote ? ["topbarz-booth-preview", "--remote", "--env", "preview"] : ["topbarz-booth", "--local"]), "--file", sql)) stop("LOAD_BEATS_FAILED: the database was not updated.", 1);
  console.log(`loaded ${beats.length} beats into ${target}`);
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
