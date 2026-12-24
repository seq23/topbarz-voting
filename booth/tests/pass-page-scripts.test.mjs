// A customer's phone holds only a pass, not the booth's gate cookie. A page it opens (pay, song, vote) may therefore load only files the gate
// leaves open; any other script comes back as the login page (text/html) and the browser logs a module error on every customer's phone.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { policyFor } from "../functions/_lib/core/auth.js";

const PUBLIC = new URL("../public/", import.meta.url);
const read = (p) => fs.readFileSync(new URL(p.replace(/^\//, ""), PUBLIC), "utf8");
const PAGES = { "/pay.html": "/pay/sample", "/song.html": "/s/sample", "/vote.html": "/vote/sample" };

// Every file a page asks for on its own: its script tags, and what those files import by name or at start-up (never the dynamic ones, which
// a page may keep for a signed-in device).
export function staticScripts(html) {
  const found = new Set();
  const walk = (file) => {
    if (found.has(file)) return;
    found.add(file);
    for (const m of read(file).matchAll(/^\s*import\s[^"']*["'](\/js\/[^"']+)["']/gm)) walk(m[1]);
  };
  for (const m of html.matchAll(/<script[^>]*\ssrc="([^"]+)"/g)) walk(m[1]);
  return [...found];
}

for (const [file, route] of Object.entries(PAGES)) {
  test(`${file}: every script it loads is open to a phone that holds only the pass`, () => {
    assert.equal(policyFor(route).who, "pass_page", `${route} is a pass page`);
    const scripts = staticScripts(read(file));
    assert.ok(scripts.length > 0, "the page loads at least one script");
    for (const s of scripts) assert.equal(policyFor(s).who, "open", `${file} loads ${s}, which the gate keeps from a phone with only a pass`);
  });
}

test("lost.html: every script it loads is open to a phone with no door password", () => {
  const scripts = staticScripts(read("lost.html"));
  assert.ok(scripts.includes("/js/lost.js"));
  for (const s of scripts) assert.equal(policyFor(s).who, "open", `${s} is kept from a customer's phone`);
});

test("the check-in file is behind the gate, and only the pay page of the booth's own iPad (?here=1) asks for it", () => {
  assert.notEqual(policyFor("/js/heartbeat.js").who, "open");
  const pay = read("/js/pay.js");
  assert.match(pay, /if \(here\) import\("\/js\/heartbeat\.js"\)/);
});
