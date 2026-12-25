#!/usr/bin/env node
// Makes the one-time link for the FIRST headquarters account on a booth database that has no account at all. Usage:
//   node scripts/first-owner.mjs --where staging|production --email <address> --name "<name>"
// Run it from booth/ by whoever is signed in to the Cloudflare account. It prints the link once (never a password; the person
// types their own on the page). It refuses when any account exists, the link dies after 60 minutes, a new link cancels the old
// one, and the making is written to the activity log. Anything it cannot read back counts as "not made".
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { newId } from "../functions/_lib/core/http.js";
import { newToken, readPerson, tokenHash } from "../functions/_lib/team/invite.js";

export const FIRST_LINK_MINUTES = 60;
export const PLACES = {
  staging: { database: ["topbarz-booth-preview", "--env", "preview"], base: "https://staging.topbarz-booth.pages.dev" },
  production: { database: ["topbarz-booth"], base: "https://topbarz-booth.pages.dev" },
};
const lit = (v) => `'${String(v).replace(/'/g, "''")}'`;

// The writes, as plain statements (wrangler takes no bound values, so every value goes through lit()).
export function firstOwnerStatements({ id, hash, email, name, nowIso, expiresIso }) {
  const made = `EXISTS (SELECT 1 FROM first_owner_links WHERE id = ${lit(id)})`;
  return [
    `UPDATE first_owner_links SET used_at = ${lit(nowIso)} WHERE used_at IS NULL AND NOT EXISTS (SELECT 1 FROM accounts)`,
    `INSERT INTO first_owner_links (id, token_hash, email, name, created_at, expires_at)
     SELECT ${lit(id)}, ${lit(hash)}, ${lit(email)}, ${lit(name)}, ${lit(nowIso)}, ${lit(expiresIso)} WHERE NOT EXISTS (SELECT 1 FROM accounts)`,
    `INSERT INTO audit_log (actor_account_id, actor_role, action, target, reason, detail, created_at)
     SELECT NULL, 'operator', 'first_owner_link_made', ${lit(id)}, NULL, NULL, ${lit(nowIso)} WHERE ${made}`,
  ];
}

// `run(sql)` runs SQL against the database and returns the rows of its last statement; it throws when it cannot.
export async function makeFirstOwnerLink({ where, email, name, now = new Date(), run }) {
  const place = PLACES[where];
  if (!place) return { error: "bad_where", message: "Say --where staging or --where production." };
  const person = readPerson({ email, name });
  if (person.error) return person;
  const id = newId("first");
  const token = newToken();
  const statements = firstOwnerStatements({
    id, hash: await tokenHash(token), email: person.email, name: person.name,
    nowIso: now.toISOString(), expiresIso: new Date(now.getTime() + FIRST_LINK_MINUTES * 60_000).toISOString(),
  });
  try {
    await run(statements.join(";\n"));
    const rows = await run(`SELECT (SELECT COUNT(*) FROM accounts) AS accounts, (SELECT COUNT(*) FROM first_owner_links WHERE id = ${lit(id)}) AS made`);
    if (rows?.[0]?.accounts > 0) return { error: "account_exists", message: "This booth already has an account. Ask its owner for an invitation." };
    if (rows?.[0]?.made !== 1) return { error: "not_made", message: "The database did not keep the link. Nothing to send." };
  } catch (e) {
    return { error: "database_unreadable", message: `The database could not be used: ${String(e?.message || e).slice(0, 300)}` };
  }
  return { link: `${place.base}/first-owner/${token}`, minutes: FIRST_LINK_MINUTES };
}

function wrangler(place, sql) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const [database, ...rest] = place.database;
  const r = spawnSync("npx", ["wrangler", "d1", "execute", database, "--remote", ...rest, "--json", "--yes", "--command", sql], { cwd: root, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`wrangler stopped (${r.status}): ${(r.stderr || r.stdout || "").trim().slice(-300)}`);
  const out = JSON.parse(r.stdout.slice(r.stdout.indexOf("[")));
  return out.at(-1).results;
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  const args = process.argv.slice(2);
  const opt = (flag) => { const i = args.indexOf(flag); return i === -1 ? "" : args[i + 1] ?? ""; };
  const where = opt("--where");
  const result = await makeFirstOwnerLink({ where, email: opt("--email"), name: opt("--name"), run: async (sql) => wrangler(PLACES[where], sql) });
  if (result.error) { console.error(`${result.error.toUpperCase()}: ${result.message}`); process.exit(1); }
  console.log(`One-time link, good for ${result.minutes} minutes. Give it only to the person named:\n${result.link}`);
}
