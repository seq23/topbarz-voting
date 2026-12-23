#!/usr/bin/env node
// Seeds a booth database from a seed file. Idempotent. Usage:
//   npm run seed -- --target local|preview [--file <path>] [--dry-run]
// The placeholder file (seed/example.json, public) is the default. Any other file is PRIVATE data and loads only into the local
// or the preview database. Production is never seeded: it holds no data until the launch, and this script refuses it by name.
// Role passwords come from the environment (BOOTH_HQ_OWNER_PASSWORD, BOOTH_VENUE_OWNER_PASSWORD; `vault:run` injects them) and are
// stored only as PBKDF2 hashes. With no password set, no account is created.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { buildSeedSql } from "./lib/seed-sql.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const EXAMPLE = path.join(ROOT, "seed", "example.json");
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i === -1 ? null : args[i + 1] ?? ""; };
const target = opt("--target");
const file = path.resolve(opt("--file") || EXAMPLE);
const dry = args.includes("--dry-run");

if (target === "production" || target === "prod") { console.error("SEED_REFUSED: production is never seeded."); process.exit(2); }
if (!["local", "preview"].includes(target)) { console.error("usage: seed --target local|preview [--file <path>] [--dry-run]"); process.exit(2); }
const isExample = file === EXAMPLE;
const inRepo = !path.relative(ROOT, file).startsWith("..");
if (!isExample && inRepo) { console.error("SEED_REFUSED: a private seed file must live outside the repo."); process.exit(2); }

const data = JSON.parse(fs.readFileSync(file, "utf8"));
const statements = await buildSeedSql(data, {
  passwords: { hq_owner: process.env.BOOTH_HQ_OWNER_PASSWORD, venue_owner: process.env.BOOTH_VENUE_OWNER_PASSWORD },
  emails: { hq_owner: process.env.BOOTH_HQ_OWNER_EMAIL, venue_owner: process.env.BOOTH_VENUE_OWNER_EMAIL },
});
if (dry) { console.log(`${statements.length} statements for ${target} from ${isExample ? "seed/example.json" : "a private file"}`); process.exit(0); }

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "booth-seed-"));
const sqlFile = path.join(dir, "seed.sql");
fs.writeFileSync(sqlFile, statements.join(";\n") + ";\n", { mode: 0o600 });
const db = target === "preview" ? ["topbarz-booth-preview", "--remote", "--env", "preview"] : ["topbarz-booth", "--local"];
const r = spawnSync("npx", ["wrangler", "d1", "execute", ...db, "--file", sqlFile], { cwd: ROOT, stdio: ["ignore", "inherit", "inherit"] });
fs.rmSync(dir, { recursive: true, force: true });
if (r.status !== 0) { console.error("SEED_FAILED: wrangler did not apply the seed."); process.exit(1); }
console.log(`seeded ${target} from ${isExample ? "seed/example.json" : "a private file"} (${statements.length} statements)`);
