#!/usr/bin/env node
// Gets the LOCAL database ready for the browser journeys: migrations, the sample bar, one beat with a real audio file, and short
// takes so three of them do not cost three minutes. Never touches a deployed database (every wrangler call says --local).
import path from "node:path";
import { spawnSync } from "node:child_process";

const ROOT = path.resolve(import.meta.dirname, "..");
const run = (cmd, ...args) => { const r = spawnSync(cmd, args, { cwd: ROOT, stdio: "inherit" }); if (r.status !== 0) { console.error(`E2E_PREPARE_FAILED: ${args.slice(0, 3).join(" ")}`); process.exit(1); } };
const audio = path.join(ROOT, "e2e", "fixtures", "out");
run("npx", "wrangler", "d1", "migrations", "apply", "topbarz-booth", "--local");
run("node", "scripts/seed.mjs", "--target", "local");
run("node", "e2e/fixtures/make-audio.mjs", audio);
run("node", "scripts/load-beats.mjs", "--target", "local", "--raw", "--beat", `beat-beat-01=${path.join(audio, "beat.wav")}`);
run("npx", "wrangler", "d1", "execute", "topbarz-booth", "--local", "--command",
  "UPDATE settings SET value = CASE key WHEN 'recording_seconds' THEN '4' WHEN 'countdown_seconds' THEN '1' WHEN 'reset_seconds' THEN '3' END WHERE scope = 'global' AND key IN ('recording_seconds', 'countdown_seconds', 'reset_seconds')");
