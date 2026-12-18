// The site's addresses live in ONE file, public/js/site.js (domain move, 18 Dec 2026: voting.topbarz.com is
// canonical and voting.topbarz.xyz is kept live). These tests fail if a page, a script or a function carries an
// address of its own, so flipping the canonical address back is one edit plus `npm run sync-origin`.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SITE_HOST, SITE_ORIGIN, LIVE_HOSTS, MAIN_HOST, MAIN_SITE, CONTACT_INBOX } from "../public/js/site.js";
import * as config from "../functions/_lib/config.js";
import { stalePages, syncText } from "../scripts/sync-site-origin.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

test("site.js: the canonical host is a live host, and the derived values follow it", () => {
  assert.ok(LIVE_HOSTS.includes(SITE_HOST), "the canonical host must be served");
  assert.ok(LIVE_HOSTS.includes("voting.topbarz.com") && LIVE_HOSTS.includes("voting.topbarz.xyz"), "both hosts stay live");
  assert.equal(new Set(LIVE_HOSTS).size, LIVE_HOSTS.length);
  assert.equal(SITE_ORIGIN, `https://${SITE_HOST}`);
  assert.equal(MAIN_SITE, `https://${MAIN_HOST}/`);
  assert.match(CONTACT_INBOX, /^info@topbarz\.(com|xyz)$/);
  for (const h of LIVE_HOSTS) assert.match(h, /^[a-z0-9.-]+$/, "bare hostnames, no scheme, port or path");
});

test("functions/_lib/config.js hands the Functions the same values", () => {
  assert.equal(config.SITE_ORIGIN, SITE_ORIGIN);
  assert.equal(config.CONTACT_INBOX, CONTACT_INBOX);
  assert.deepEqual(config.LIVE_HOSTS, LIVE_HOSTS);
});

test("every static page names the canonical address (npm run sync-origin brings them in line)", () => {
  assert.deepEqual(stalePages().map((p) => path.relative(ROOT, p)), []);
});

test("the sync leaves the Instagram handle alone and is idempotent", () => {
  const ig = '<a href="https://www.instagram.com/topbarz.xyz/">@topbarz.xyz</a>';
  assert.equal(syncText(ig), ig);
  const once = syncText("https://voting.topbarz.xyz/x info@topbarz.xyz https://www.topbarz.xyz/");
  assert.equal(once, `${SITE_ORIGIN}/x ${CONTACT_INBOX} https://${MAIN_HOST}/`);
  assert.equal(syncText(once), once);
});

// Runtime code (the Functions, the browser scripts, the scripts folder) must import the address, never type it.
// Comments may name a host; strings and code may not. Exceptions: site.js is the place itself, and the sync
// script's patterns match the old addresses on purpose.
const strip = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").filter((l) => !/^\s*\/\//.test(l)).map((l) => l.replace(/\s\/\/.*$/, "")).join("\n");
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
const RUNTIME = ["functions", "scripts", "public/js"].flatMap((d) => walk(path.join(ROOT, d))).filter((f) => /\.(m?js)$/.test(f));
const OWN = new Set(["public/js/site.js", "scripts/sync-site-origin.mjs"]);

test("no runtime file types a voting host or the contact address of its own", () => {
  assert.ok(RUNTIME.length > 20, "the scan must see the code");
  const bad = [];
  for (const f of RUNTIME) {
    const rel = path.relative(ROOT, f);
    if (OWN.has(rel)) continue;
    if (/voting\.topbarz\.(com|xyz)|info@topbarz|\/\/www\.topbarz\.|["'`]www\.topbarz\./.test(strip(fs.readFileSync(f, "utf8")))) bad.push(rel);
  }
  assert.deepEqual(bad, []);
});

test("the scan itself sees a typed address (so the test above cannot pass on nothing)", () => {
  assert.match(strip('const A = "https://voting.topbarz.xyz/track"; // note'), /voting\.topbarz\.xyz/);
  assert.doesNotMatch(strip("// voting.topbarz.xyz in a comment\nconst a = 1; // info@topbarz.xyz"), /topbarz/);
});

test("the tag guard imports the live hosts", () => {
  assert.match(fs.readFileSync(path.join(ROOT, "public/js/tag.js"), "utf8"), /import \{ LIVE_HOSTS \} from "\.\/site\.js"/);
});

test("first-run refuses every live host (and the Pages address) before touching anything", () => {
  for (const url of [...LIVE_HOSTS.map((h) => `https://${h}`), "https://topbarz-voting.pages.dev"]) {
    const r = spawnSync(process.execPath, ["scripts/first-run.mjs", "--url", url], { cwd: ROOT, encoding: "utf8", timeout: 20000 });
    assert.equal(r.status, 2, `${url}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /FIRST_RUN FAILED: this plays test sign-ups; run it on a preview, never production/, url);
  }
});

test("check-analytics --as-live only pretends to be a live host", () => {
  const run = (host) => spawnSync(process.execPath, ["scripts/check-analytics.mjs", "--url", "http://127.0.0.1:9", "--as-live", "--host", host], { cwd: ROOT, encoding: "utf8", timeout: 20000 });
  const bad = run("evil.example");
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /--host must be one of/);
  for (const h of LIVE_HOSTS) assert.doesNotMatch(run(h).stderr, /--host must be one of/, h);
});
