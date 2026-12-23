// The walk's zero-tolerance guard (walk standard, WALK_ERROR): a console error, a page error, a failed request, a same-site 4xx or 5xx and a
// provoked refusal that never happened are findings; only the named refusals in ALLOWED are let through. These run without a browser, with a
// stand-in page that fires the same events Playwright does, so a guard that stops catching something goes red here and not silently in the walk.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { Walk, ALLOWED, OUT } from "../walk/lib.mjs";

function standIn() {
  const on = {};
  return { on: (name, fn) => { on[name] = fn; }, url: () => "http://localhost:8789/booth/sample", fire: (name, arg) => on[name](arg) };
}
const response = (status, p, method = "GET") => ({ status: () => status, url: () => `http://localhost:8789${p}`, request: () => ({ method: () => method }) });
const failed = (p, type = "fetch", errorText = "net::ERR_FAILED") => ({ url: () => (p.startsWith("blob:") ? p : `http://localhost:8789${p}`), method: () => "POST", resourceType: () => type, failure: () => ({ errorText }) });
const msg = (type, text) => ({ type: () => type, text: () => text });

function fresh() {
  const walk = new Walk("guard-selftest");
  const page = standIn();
  walk.watch(page, "booth");
  return { walk, page };
}
test.after(() => { for (const d of ["guard-selftest", "guard-webkit", "guard-chromium"]) fs.rmSync(path.join(OUT, d), { recursive: true, force: true }); });

test("a clean journey has no findings", () => {
  const { walk, page } = fresh();
  page.fire("response", response(200, "/api/state"));
  page.fire("response", response(302, "/booth/sample"));
  page.fire("console", msg("log", "hello"));
  assert.deepEqual(walk.findings(), []);
});

test("a console error, a page error, a same-site 4xx and 5xx and a failed request each fail the walk", () => {
  const { walk, page } = fresh();
  page.fire("console", msg("error", "TypeError: x is undefined"));
  page.fire("console", msg("warning", "just a warning"));
  page.fire("response", response(404, "/js/missing.js"));
  page.fire("response", response(500, "/api/state"));
  page.fire("requestfailed", failed("/api/session/send"));
  page.fire("pageerror", new Error("boom"));
  const f = walk.findings();
  assert.equal(f.length, 5, f.join("\n"));
  assert.ok(f.every((x) => x.startsWith("WALK_ERROR")));
});

test("another site's failed response is not this booth's finding, but a failed load of the booth's own file is", () => {
  const { walk, page } = fresh();
  page.fire("response", { status: () => 404, url: () => "https://elsewhere.example/x.js", request: () => ({ method: () => "GET" }) });
  assert.deepEqual(walk.findings(), []);
  page.fire("console", msg("error", "Failed to load resource: the server responded with a status of 404 ()"));
  assert.deepEqual(walk.findings(), [], "the browser's duplicate line is dropped because the network event reports it");
  page.fire("response", response(404, "/css/booth.css"));
  assert.equal(walk.findings().length, 1);
});

test("each named refusal is let through only on its own URL, status and type", () => {
  const { walk, page } = fresh();
  page.fire("response", response(403, "/api/door/unlock", "POST"));
  page.fire("response", response(400, "/api/checkout/pay", "POST"));
  page.fire("response", response(404, "/api/checkout/promo", "POST"));
  page.fire("requestfailed", failed("/api/session/takes/start"));
  assert.deepEqual(walk.findings(), []);
  page.fire("response", response(500, "/api/door/unlock", "POST")); // a crash is not the wrong-code refusal
  page.fire("response", response(403, "/api/session/song", "POST")); // another route is not allowed
  assert.equal(walk.findings().length, 2, walk.findings().join("\n"));
});

test("the audio cancel is allowed only for media", () => {
  const { walk, page } = fresh();
  page.fire("requestfailed", failed("/s/abc/audio", "media", "net::ERR_ABORTED"));
  assert.deepEqual(walk.findings(), []);
  page.fire("requestfailed", failed("/s/abc/audio", "fetch", "net::ERR_ABORTED"));
  assert.equal(walk.findings().length, 1);
});

test("a take's own blob load may be cancelled, a cancelled load of anything else under the booth's root may not", () => {
  const { walk, page } = fresh();
  page.fire("requestfailed", failed("/0b1f2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d", "media", "net::ERR_ABORTED"));
  // a blob address is `blob:http://host/<uuid>`, and its URL pathname is `http://host/<uuid>` (what CI run 51386543747 reported)
  page.fire("requestfailed", failed("blob:http://127.0.0.1:8789/0b1f2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d", "media", "net::ERR_ABORTED"));
  assert.deepEqual(walk.findings(), []);
  page.fire("requestfailed", failed("/0b1f2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d", "fetch", "net::ERR_ABORTED"));
  page.fire("requestfailed", failed("/js/booth.js", "media", "net::ERR_ABORTED"));
  assert.equal(walk.findings().length, 2, walk.findings().join("\n"));
});

test("a beat poll, the pay page status poll or a font the browser cancelled on moving on is let through; the same URL failing, or another route cancelled, is not; the check-in beat too", () => {
  const { walk, page } = fresh();
  page.fire("requestfailed", failed("/api/session/beat", "fetch", "Load request cancelled"));
  page.fire("requestfailed", failed("/fonts/epilogue-latin.woff2", "font", "Load request cancelled"));
  page.fire("requestfailed", failed("/api/checkout/status", "fetch", "Load request cancelled"));
  page.fire("requestfailed", failed("/api/device/heartbeat", "fetch", "net::ERR_ABORTED")); // CI run 51436665608: the iPad check-in beat in flight as the page moves on
  page.fire("requestfailed", failed("/api/session/beat", "fetch", "net::ERR_ABORTED"));
  assert.deepEqual(walk.findings(), []);
  page.fire("requestfailed", failed("/api/session/beat", "fetch", "net::ERR_CONNECTION_REFUSED")); // the poll really failing
  page.fire("requestfailed", failed("/fonts/epilogue-latin.woff2", "font", "net::ERR_FAILED")); // the font really failing
  page.fire("requestfailed", failed("/api/session/song", "fetch", "Load request cancelled")); // a song save cancelled
  page.fire("requestfailed", failed("/api/device/heartbeat", "fetch", "net::ERR_CONNECTION_REFUSED")); // the check-in really failing
  assert.equal(walk.findings().length, 4, walk.findings().join("\n"));
});

test("a console or page error names the step and the page it happened on", () => {
  const { walk, page } = fresh();
  page.fire("pageerror", new Error("boom"));
  assert.match(walk.findings()[0], /after step start, page \/booth\/sample/);
});

test("WebKit's one refused stylesheet per screenshot is let through, any more is a finding, and Chromium gets no such allowance", () => {
  const refused = msg("error", "Refused to apply a stylesheet because its hash, its nonce, or 'unsafe-inline' does not appear in the style-src directive of the Content Security Policy.");
  const wk = new Walk("guard-webkit");
  const wkPage = standIn();
  wk.watch(wkPage, "booth");
  wk.shots = 2;
  wkPage.fire("console", refused);
  wkPage.fire("console", refused);
  assert.deepEqual(wk.findings(), []);
  wkPage.fire("console", refused);
  assert.match(wk.findings().join("\n"), /WALK_ERROR the page refused 3 stylesheets but only 2 screenshots/);
  const cr = new Walk("guard-chromium");
  const crPage = standIn();
  cr.watch(crPage, "booth");
  cr.shots = 5;
  crPage.fire("console", refused);
  assert.equal(cr.findings().length, 1, "a refused stylesheet in Chromium is the booth's own");
});

test("a refusal the walk was meant to provoke but never saw is a finding", () => {
  const { walk, page } = fresh();
  walk.mustHaveSeen("wrong-door-code");
  assert.match(walk.findings().join("\n"), /wrong-door-code.*never happened/);
  page.fire("response", response(403, "/api/door/unlock", "POST"));
  assert.deepEqual(walk.findings(), []);
});

test("every allowed refusal has a name and a reason written beside it", () => {
  assert.ok(ALLOWED.length > 0);
  for (const a of ALLOWED) { assert.ok(a.name && a.reason && a.reason.length > 15, a.name); assert.ok(a.url instanceof RegExp); }
  assert.equal(new Set(ALLOWED.map((a) => a.name)).size, ALLOWED.length);
});
