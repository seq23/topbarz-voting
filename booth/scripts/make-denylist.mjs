#!/usr/bin/env node
// Makes the private deny-list the hygiene test reads: the distinctive numbers of a confidential PDF, one per line, so a test can
// prove none of them was copied into this public repo. The PDF's text is never printed; only the count is. The output must live
// outside the repo (the default is ~/Work/topbarz-booth/denylist.txt).
//   node scripts/make-denylist.mjs <pdf> [<out>]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const ROOT = path.resolve(import.meta.dirname, "..");
const [pdf, outArg] = process.argv.slice(2);
if (!pdf) { console.error("usage: make-denylist <pdf> [<out>]"); process.exit(2); }
const out = path.resolve(outArg || path.join(os.homedir(), "Work", "topbarz-booth", "denylist.txt"));
if (!path.relative(ROOT, out).startsWith("..")) { console.error("DENYLIST_REFUSED: the list must live outside the repo."); process.exit(2); }

const r = spawnSync("pdftotext", ["-layout", path.resolve(pdf), "-"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
if (r.status !== 0) { console.error("DENYLIST_FAILED: pdftotext could not read the file."); process.exit(1); }

// Distinctive only: dollar amounts of 1,000 or more or with cents, and percentages with a decimal point. Small round numbers
// ("50%", "$1") are too common to mean anything, so they are not listed.
const found = new Set();
for (const m of r.stdout.matchAll(/\$\s?\d{1,3}(?:,\d{3})+(?:\.\d+)?[KMB]?|\$\s?\d{4,}(?:\.\d+)?[KMB]?|\$\s?\d+\.\d{1,2}\b|\b\d+\.\d+\s?%/g)) found.add(m[0].replace(/\s+/g, ""));
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, [...found].sort().join("\n") + "\n", { mode: 0o600 });
console.log(`wrote ${found.size} entries to the deny-list (not shown)`);
