#!/usr/bin/env node
// Makes the booth app's secrets and stores each one twice, without ever printing it: into the Pages project (production and
// preview) with `wrangler pages secret put`, and into the vault with `vault:set`. Run it through the vault so wrangler is signed in:
//   cd ~/GitHub/boss-os && npm run -s vault:run -- node <repo>/booth/scripts/make-secrets.mjs
// It prints only the NAMES. Re-running replaces every value (it signs everyone out and changes the role passwords).
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const BOSS = process.env.BOSS_OS_DIR || path.join(process.env.HOME, "GitHub", "boss-os");
const PROJECT = "topbarz-booth";
const NAMES = ["BOOTH_SESSION_SECRET", "BOOTH_GATE_PASSWORD", "BOOTH_HQ_OWNER_PASSWORD", "BOOTH_VENUE_OWNER_PASSWORD"];
// Pages secrets the running app reads. The role passwords are only for seeding, so they go to the vault alone.
const PAGES = ["BOOTH_SESSION_SECRET", "BOOTH_GATE_PASSWORD"];
const make = (name) => (name.endsWith("_SECRET") ? randomBytes(32).toString("base64url") : randomBytes(12).toString("base64url"));

function pipe(cmd, argv, value, cwd) {
  const r = spawnSync(cmd, argv, { cwd, input: value, stdio: ["pipe", "ignore", "ignore"] });
  return r.status === 0;
}

let failed = 0;
for (const name of NAMES) {
  const value = make(name);
  const ok = [];
  if (PAGES.includes(name)) {
    ok.push(["pages production", pipe("npx", ["wrangler", "pages", "secret", "put", name, "--project-name", PROJECT], value, ROOT)]);
    ok.push(["pages preview", pipe("npx", ["wrangler", "pages", "secret", "put", name, "--project-name", PROJECT, "--env", "preview"], value, ROOT)]);
  }
  ok.push(["vault", pipe("npm", ["run", "-s", "vault:set", name], value, BOSS)]);
  for (const [where, good] of ok) { console.log(`${good ? "set " : "FAIL"} ${name} -> ${where}`); if (!good) failed += 1; }
}
process.exit(failed ? 1 : 0);
