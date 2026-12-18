#!/usr/bin/env node
// Proves Google Analytics on the site sends what it should and nothing else (Scooter, 14 Dec 2026: "Please
// keep voter and signup details out of Analytics ... Can you confirm once it's live and recording traffic?").
// A real browser (Playwright's Chromium) opens the public pages, types a made-up name, email, phone, city and
// code into every form, plays a song, and every request to Google is recorded.
//
//   node scripts/check-analytics.mjs --url <a preview or local address>
//       Off the live site the tag must send nothing: any request to Google fails the run. The frame's own
//       record of what it would have sent is read and checked field by field.
//   node scripts/check-analytics.mjs --url http://127.0.0.1:<port> --as-live
//       The live behaviour, without touching his numbers: the browser is told that the live address
//       (public/js/site.js; add --host voting.topbarz.xyz to check the other live host) is this local server, so Google's real tag loads and runs exactly as on the live site, and every
//       collect request it makes is caught here and answered locally (never reaching Google). Fails on any
//       made-up detail in any of them (plain, URL-encoded, base64 or SHA-256), and unless a page_view and a
//       track_play were both sent.
//   node scripts/check-analytics.mjs --env production
//       After publishing: the live pages, the frame's policy, and one page_view and one track_play
//       accepted by Google (a 2xx answer). What shows in his reports is his to see.
// Prints one line starting CHECK_ANALYTICS OK, or CHECK_ANALYTICS FAILED: <why> (exit 1).
// Needs Playwright: npm install --no-save --ignore-scripts playwright@1.62.1 (and npx playwright install chromium once).
import { createHash } from "node:crypto";
import { LIVE_HOSTS, SITE_ORIGIN } from "../public/js/site.js";

const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const LIVE = SITE_ORIGIN;
// --host picks which live address --as-live pretends to be (default: the canonical one). Only a live host is accepted.
const liveHost = arg("host") ?? new URL(SITE_ORIGIN).hostname;
const production = arg("env") === "production";
const asLive = process.argv.includes("--as-live");
const given = String(arg("url") ?? (production ? LIVE : "")).replace(/\/$/, "");
const fail = (why) => { console.error(`CHECK_ANALYTICS FAILED: ${why}`); process.exit(1); };
if (!LIVE_HOSTS.includes(liveHost)) fail(`--host must be one of ${LIVE_HOSTS.join(", ")}`);
if (!/^https?:\/\//.test(given)) fail("give an address: --url <preview or local>, or --env production");

let chromium;
try { ({ chromium } = await import("playwright")); } catch { console.error("CHECK_ANALYTICS STOPPED: needs Playwright: npm install --no-save --ignore-scripts playwright@1.62.1"); process.exit(2); }

// The made-up person typed into every form. None of it, in any form, may reach Google.
const FAKE = { name: "Quinby Zarkovsky", first: "Quinby", email: "quinby.zarkovsky.tbz@example.com", phone: "5550199734", phoneTyped: "555 019 9734", city: "Vexlerton", code: "TBZ9137" };
const sha = (s) => createHash("sha256").update(s).digest("hex");
const needles = [];
for (const v of [FAKE.name, FAKE.first, FAKE.email, FAKE.phone, FAKE.city, FAKE.code, "Zarkovsky", "zarkovsky", "quinby"]) {
  needles.push(v, encodeURIComponent(v), Buffer.from(v).toString("base64").replace(/=+$/, ""), sha(v), sha(v.toLowerCase()), sha(v.trim().toLowerCase()));
}
needles.push(sha(`+1${FAKE.phone}`), sha(`1${FAKE.phone}`), encodeURIComponent(FAKE.phoneTyped));
const leaks = (text) => needles.filter((n) => n && text.toLowerCase().includes(n.toLowerCase()));

const port = asLive ? new URL(given).port || "80" : "";
const base = asLive ? `http://${liveHost}:${port}` : given;
// CHECK_ANALYTICS_CHROMIUM: a Chromium already on this machine, when Playwright's own is not downloaded.
const browser = await chromium.launch({ ...(process.env.CHECK_ANALYTICS_CHROMIUM ? { executablePath: process.env.CHECK_ANALYTICS_CHROMIUM } : {}), args: asLive ? [`--host-resolver-rules=MAP ${liveHost} ${new URL(given).hostname}`] : [] });
const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
const google = []; // every request to a Google host: { url, body, status }
const GOOGLE = /(^|\.)(google-analytics\.com|analytics\.google\.com|googletagmanager\.com|doubleclick\.net|google\.com)$/;
context.on("request", (r) => {
  const host = new URL(r.url()).hostname;
  if (GOOGLE.test(host)) google.push({ url: r.url(), body: r.postData() ?? "", req: r });
});
if (asLive) {
  // Caught here, answered here: never sent to Google's servers, so his numbers never see this run.
  await context.route(/google-analytics\.com|analytics\.google\.com/, (route) => route.fulfill({ status: 204, body: "" }));
}

const page = await context.newPage();
const pageErrors = [];
page.on("pageerror", (e) => pageErrors.push(String(e.message).slice(0, 160)));

async function typeEverywhere() {
  await page.evaluate((f) => {
    const set = (sel, v) => { for (const el of document.querySelectorAll(sel)) { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); el.dispatchEvent(new Event("blur", { bubbles: true })); } };
    set('input[type="email"], input[autocomplete="email"]', f.email);
    set('input[autocomplete="name"], input[name="name"]', f.name);
    set('input[type="tel"], input[autocomplete="tel"]', f.phoneTyped);
    set('input[autocomplete="address-level2"], input[name="city"]', f.city);
    set('input[autocomplete="one-time-code"], #tbz-code, input[name="code"]', f.code);
    set("#tbz-search-input", f.first);
    set("textarea", `${f.name} ${f.email} ${f.phoneTyped}`);
  }, FAKE);
}

const frameLog = async () => {
  const f = page.frames().find((x) => x.name() === "tbz-tag");
  return f ? f.evaluate(() => window.tbzTagLog ?? []) : null;
};

const visited = [];
let played = false;
for (const p of ["/", "/join", "/track", "/holiday-rules", "/privacy", "/listen/0123456789abcdef"]) {
  const res = await page.goto(`${base}${p}${p === "/track" ? `?code=${FAKE.code}` : ""}${p === "/" ? `#${FAKE.code.toLowerCase()}` : ""}`, { waitUntil: "load" });
  if (!res || res.status() >= 400) fail(`${p} answered ${res?.status()}`);
  const html = await res.text();
  if (!html.includes('src="/js/analytics.js"')) fail(`${p} does not load the analytics file (is the part switched on here?)`);
  await typeEverywhere();
  if (p === "/") {
    await page.waitForSelector(".track .play", { timeout: 15000 }).catch(() => null);
    const play = await page.$(".track .play");
    if (play) {
      // Search first (what is typed must go nowhere), then clear it and play the first song.
      await page.fill("#tbz-search-input", FAKE.first).catch(() => {});
      await page.fill("#tbz-search-input", "").catch(() => {});
      await page.dispatchEvent("#tbz-search-input", "input").catch(() => {});
      await page.click(".track .play");
      await page.waitForFunction(() => document.querySelector(".track[data-audio='playing']"), null, { timeout: 15000 }).then(() => { played = true; }).catch(() => {});
    }
  }
  await page.waitForTimeout(Number(process.env.CHECK_ANALYTICS_WAIT_MS) || 8000 /* Google's tag loads and sends within a few seconds */);
  const log = await frameLog();
  if (log === null) fail(`${p}: the analytics frame did not load`);
  visited.push({ p, log });
}
await page.waitForTimeout(2000);

// What the frame was told: only the cleaned fields, and none of the made-up details.
const told = visited.flatMap((v) => v.log);
for (const m of told) {
  const extra = Object.keys(m).filter((k) => !["event", "page_location", "page_referrer", "page_title", "track"].includes(k));
  if (extra.length) fail(`the frame was told ${extra.join(", ")}`);
  if (/[?#]/.test(m.page_location) || /[?#]/.test(m.page_referrer)) fail(`a page address with a query or fragment: ${m.page_location}`);
}
const toldLeaks = leaks(JSON.stringify(told));
if (toldLeaks.length) fail(`the frame was told a made-up detail: ${toldLeaks[0]}`);
if (!told.some((m) => m.event === "page_view")) fail("no page_view was recorded by the frame");
if (played && !told.some((m) => m.event === "track_play")) fail("a song played but no track_play was recorded");

// What reached (or would have reached) Google.
const collects = google.filter((g) => /\/g\/collect/.test(g.url));
for (const g of google) {
  const found = leaks(`${decodeURIComponent(g.url)} ${g.url} ${g.body}`);
  if (found.length) fail(`a request to ${new URL(g.url).hostname} carried a made-up detail (${found[0]}): ${g.url.slice(0, 200)}`);
}
// The hits as Google receives them (CHECK_ANALYTICS_DEBUG=1): event, page, title, song.
if (process.env.CHECK_ANALYTICS_DEBUG) for (const g of collects) console.error("HIT", ["en", "dl", "dr", "dt", "ep.track"].map((k) => `${k}=${decodeURIComponent(new RegExp(`[?&]${k.replace(".", "\\.")}=([^&]*)`).exec(g.url)?.[1] ?? "")}`).join(" "));
const events = collects.flatMap((g) => [g.url, ...g.body.split("\n")].map((line) => /(?:^|[?&])en=([^&]+)/.exec(line)?.[1]).filter(Boolean));
let line;
if (!production && !asLive) {
  if (google.length) fail(`off the live site, ${google.length} request(s) went to Google: ${google[0].url.slice(0, 120)}`);
  line = `${given}: ${visited.length} pages, nothing sent to Google off the live site; the frame was told ${told.length} event(s) (${[...new Set(told.map((m) => m.event))].join(", ")}), cleaned, with no made-up detail${played ? ", a play included" : " (no song to play here)"}`;
} else {
  if (!events.includes("page_view")) fail(`no page_view reached Google's collect (${collects.length} collect requests)`);
  // One page view per page, each for the page itself (never the frame's own /tag address).
  const views = collects.flatMap((g) => [`${g.url}`, ...g.body.split("\n")].filter((l) => /(?:^|[?&])en=page_view(&|$)/.test(l)).map((l) => decodeURIComponent(/(?:^|[?&])dl=([^&]*)/.exec(l)?.[1] ?? /(?:^|[?&])dl=([^&]*)/.exec(g.url)?.[1] ?? "")));
  if (views.some((dl) => /\/tag$/.test(dl))) fail(`a page view was counted for the frame itself (${views.join(", ")})`);
  if (views.length !== visited.length) fail(`${views.length} page views for ${visited.length} pages (${views.join(", ")})`);
  if (played && !events.includes("track_play")) fail("a song played but no track_play reached Google's collect");
  if (!played) fail("no song could be played, so track_play could not be proven");
  if (production) {
    const answers = await Promise.all(collects.map(async (g) => (await g.req.response())?.status() ?? 0));
    if (!answers.some((s) => s >= 200 && s < 300)) fail(`Google did not accept the hits (answers: ${answers.join(", ")})`);
  }
  const forms = collects.some((g) => /form_start|form_submit|user_data|em=|ph=/.test(`${g.url} ${g.body}`));
  if (forms) fail("a form event or user-provided data reached Google");
  line = `${base}: ${visited.length} pages, ${collects.length} hit(s) to Google (${[...new Set(events)].join(", ")})${production ? ", accepted" : ", caught locally and never sent"}; no name, email, phone, city, code or search word in any of them, plain or scrambled; no form events`;
}
if (pageErrors.length) fail(`the page threw: ${pageErrors[0]}`);
await browser.close();
console.log(`CHECK_ANALYTICS OK ${line}`);
