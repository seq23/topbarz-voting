#!/usr/bin/env node
// Puts up the private code-mail Worker (workers/topbarz-mailer): the one that sends the sign-in codes.
// Preview and production share it. --dry-run deploys nothing.
// The Deploy workflow runs it after the production live check, so a change goes live only with an approved merge.
//   npm run deploy:mailer [-- --dry-run]
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const args = ["deploy", ...(process.argv.includes("--dry-run") ? ["--dry-run"] : [])];
const run = spawnSync(root("node_modules/.bin/wrangler"), args, { cwd: root("workers/topbarz-mailer"), stdio: "inherit" });
if (run.status !== 0) {
  console.error("DEPLOY_MAILER FAILED: the code-mail Worker did not go up; the site keeps the sender it had.");
  process.exit(run.status || 1);
}
console.log(args.length > 1 ? "DEPLOY_MAILER DRY RUN OK: nothing deployed" : "DEPLOY_MAILER OK");
