// The switchable parts (Scooter, 14 Dec 2026: "two separate previews ... preview it separately so it doesn't
// have to wait on the rules or comment reactions"), the voter prize's review hold, artist search, and the
// rules of Google Analytics that can be checked without a browser. The pages themselves, as the runtime
// rewrites them, are checked over HTTP in tests/smoke.mjs.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { parse } from "smol-toml";
import { PARTS, canPreview, partsOf, previewChoice } from "../functions/_lib/parts.js";
import { VOTER_PRIZE } from "../functions/_lib/voter-prize.js";
import { cleanPath, pageFacts, playName } from "../public/js/analytics.js";
import { searchLine, songMatches, songWords } from "../public/js/logic.js";
import { HOLIDAY } from "../public/js/party-copy.js";
import { LIVE_HOSTS } from "../public/js/site.js";
import { pathToFileURL } from "node:url";
import { ROOT } from "./helpers.mjs";

const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const toml = parse(read("wrangler.toml"));
const req = (url, headers = {}) => new Request(url, { headers });

test("production carries no part with an open review mark: the voter prize stays off until its details are settled", () => {
  const prod = String(toml.vars.PARTS_ON).split(/\s+/);
  for (const p of prod) assert.ok(PARTS.includes(p), `unknown part ${p} in production`);
  if (VOTER_PRIZE.review.length) assert.ok(!prod.includes("voter-prize"), "the voter prize is switched on in production while it still has 'For review' marks");
  assert.deepEqual(prod.sort(), ["analytics", "reactions", "search", "top-voted"]);
  assert.deepEqual(String(toml.env.preview.vars.PARTS_ON).split(/\s+/).sort(), [...PARTS].sort());
});

test("the voter prize: the line, the 60 days, the four open details, and the song prize untouched", () => {
  assert.equal(VOTER_PRIZE.line, "Voter prize: one eligible voter will win a discounted brunch at Dick & Jane's, courtesy of Top Barz.");
  assert.match(VOTER_PRIZE.rules.join(" "), /separate from the winning-track prize/);
  assert.match(VOTER_PRIZE.rules.join(" "), /redeemed within sixty \(60\) days/);
  assert.equal(VOTER_PRIZE.review.length, 4);
  for (const open of [/when the 60 days start/, /drawn/, /eligible/, /notified and announced/]) assert.ok(VOTER_PRIZE.review.some((r) => open.test(r)), `${open} is not marked for review`);
  assert.equal(HOLIDAY.prize, "Prize: a discounted brunch at Dick & Jane's, courtesy of Blitz & Bubbles.");
  // The official rules file is Scooter's paper word for word: the section is added by the server, never written into it.
  assert.doesNotMatch(read("public/holiday-rules.html"), /Voter prize|For review/);
  // Server-only: no page script carries the words, so none of it can reach production before the part is on.
  for (const f of fs.readdirSync(path.join(ROOT, "public/js"))) assert.doesNotMatch(read(`public/js/${f}`), /Voter prize|courtesy of Top Barz/, `public/js/${f} carries the voter prize`);
});

test("only a preview may choose a part; production ignores ?preview= and the cookie", () => {
  const all = { PARTS_ON: "search reactions voter-prize analytics top-voted" };
  assert.equal(canPreview({ APP_ENV: "production" }), false);
  assert.equal(canPreview({}), false);
  assert.equal(canPreview({ APP_ENV: "preview" }), true);
  const prod = { ...all, APP_ENV: "production" };
  assert.deepEqual([...partsOf(prod, req("https://x/?preview=search", { cookie: "tbz_preview=reactions" }))], ["search", "reactions", "voter-prize", "analytics", "top-voted"]);
  assert.equal(previewChoice(prod, req("https://x/?preview=search")), null);
  const pv = { ...all, APP_ENV: "preview" };
  assert.deepEqual([...partsOf(pv, req("https://x/?preview=search"))], ["search"]);
  assert.deepEqual([...partsOf(pv, req("https://x/holiday-rules", { cookie: "a=1; tbz_preview=voter-prize" }))], ["voter-prize"]);
  assert.deepEqual([...partsOf(pv, req("https://x/?preview=all", { cookie: "tbz_preview=search" }))].length, 5);
  assert.deepEqual([...partsOf(pv, req("https://x/?preview=<script>"))].length, 5, "an unknown name shows everything, never nothing");
  // A part not on in this environment cannot be previewed into existence.
  assert.deepEqual([...partsOf({ APP_ENV: "preview", PARTS_ON: "search" }, req("https://x/?preview=reactions"))], []);
  // The bare address opened fresh is everything together.
  assert.equal(previewChoice(pv, req("https://x/", { cookie: "tbz_preview=search", "sec-fetch-site": "none" })), null);
});

test("staff pages and the printed signs never load analytics; the public pages are rewritten by one function", () => {
  for (const f of ["public/team.html", "public/upload.html", "public/track-qr.html", "public/join-qr.html"]) assert.doesNotMatch(read(f), /analytics\.js|googletagmanager/);
  for (const f of ["functions/index.js", "functions/join.js", "functions/privacy.js", "functions/holiday-rules.js", "functions/holiday-terms.js", "functions/entry.js", "functions/rules.js", "functions/select.js", "functions/track.js", "functions/listen/[[path]].js"]) assert.match(read(f), /withParts/, `${f} does not apply the parts`);
  for (const f of ["functions/team.js", "functions/upload.js"]) assert.ok(!fs.existsSync(path.join(ROOT, f)) || !/withParts/.test(read(f)));
  // Google's tag loads only in the frame; the site-wide policy still lets no outside script in.
  assert.match(read("public/_headers"), /script-src 'self';/);
  for (const f of fs.readdirSync(path.join(ROOT, "public")).filter((x) => x.endsWith(".html"))) assert.doesNotMatch(read(`public/${f}`), /googletagmanager|gtag\/js/, `${f} loads Google directly`);
});

// Runs public/js/tag.js for real, as the page at `hostname` would (fake browser objects), sends it one page view
// from its parent page, and says whether it went on to load Google's tag and what it kept in tbzTagLog.
let tagRun = 0;
async function runTag(hostname, { framed = true } = {}) {
  const loaded = [];
  let onMessage;
  const win = { postMessage() {}, addEventListener: (type, fn) => { if (type === "message") onMessage = fn; } };
  win.parent = framed ? { postMessage() {} } : win; // a page opened on its own is its own parent
  const origin = `https://${hostname}`;
  Object.assign(globalThis, {
    window: win,
    location: { hostname, origin },
    history: { replaceState() {} },
    document: { title: "", head: { append: (el) => loaded.push(el.src) }, createElement: () => ({}) },
  });
  try {
    await import(`${pathToFileURL(path.join(ROOT, "public/js/tag.js")).href}?run=${++tagRun}`);
    onMessage({ source: win.parent, origin, data: { tbz: 1, event: "page_view", page_location: `${origin}/`, page_referrer: "", page_title: "Top Barz | Vote" } });
    return { loaded, log: win.tbzTagLog };
  } finally {
    for (const k of ["window", "location", "history", "document"]) delete globalThis[k];
  }
}

test("analytics: the tag loads Google's tag on every live host, and on no other address", async () => {
  assert.deepEqual([...LIVE_HOSTS].sort(), ["voting.topbarz.com", "voting.topbarz.xyz"], "the two live hosts");
  for (const host of LIVE_HOSTS) {
    const r = await runTag(host);
    assert.equal(r.loaded.length, 1, `${host}: Google's tag loads`);
    assert.match(r.loaded[0], /^https:\/\/www\.googletagmanager\.com\/gtag\/js\?id=G-GKE9LGDHK5$/);
  }
  for (const host of ["topbarz-voting.pages.dev", "staging.topbarz-voting.pages.dev", "localhost", "topbarz.com", "www.topbarz.com", "evil.voting.topbarz.com", "voting.topbarz.com.evil.example", "voting.topbarz.dev"]) {
    const r = await runTag(host);
    assert.deepEqual(r.loaded, [], `${host}: a preview, a stranger or a lookalike never reaches the property's numbers`);
    assert.equal(r.log.length, 1, `${host}: what it would have sent is still kept for the checks`);
  }
  for (const host of LIVE_HOSTS) assert.deepEqual((await runTag(host, { framed: false })).loaded, [], `${host}: opened on its own (not inside a page's frame) it sends nothing`);
});

test("analytics: the tag sends only from the live site, with the one measurement id, and ads off", () => {
  const tag = read("public/js/tag.js");
  assert.match(tag, /if \(!live\) return;/);
  assert.match(tag, /G-GKE9LGDHK5/);
  assert.match(tag, /ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied"/);
  assert.match(tag, /allow_google_signals: false/);
  assert.doesNotMatch(tag, /send_page_view/, "the tag's own page view is the one page view (see tag.js)");
  assert.match(tag, /history\.replaceState\(null, "", new URL\(first\.page_location\)\.pathname\)/);
  assert.match(tag, /ev\.source !== window\.parent \|\| ev\.origin !== location\.origin/);
  assert.match(read("public/js/analytics.js"), /globalPrivacyControl === true\) return/);
});

test("analytics: the page address is cleaned: no code, share id, query or fragment ever leaves", () => {
  assert.equal(cleanPath("/"), "/");
  assert.equal(cleanPath("/listen/0a1b2c3d4e5f6a7b"), "/listen");
  assert.equal(cleanPath("/track.html"), "/track");
  assert.equal(cleanPath("/team"), "/other");
  assert.equal(cleanPath("/booth/TBZ12"), "/other");
  for (const host of LIVE_HOSTS) {
    const f = pageFacts(`https://${host}/listen/0a1b2c3d4e5f6a7b?code=TBZ4&email=a%40b.c#x`, `https://l.instagram.com/?u=https%3A%2F%2F${host}%2F&e=secret`);
    assert.deepEqual(f, { page_location: `https://${host}/listen`, page_referrer: "https://l.instagram.com/", page_title: "Top Barz | Shared song" }, host);
    assert.equal(pageFacts(`https://${host}/?q=jane#brian`, `https://${host}/track?code=1234`).page_referrer, `https://${host}/track`);
    assert.equal(pageFacts(`https://${host}/`, "").page_referrer, "");
    assert.equal(pageFacts(`https://${host}/`, "android-app://com.google.android.gm/").page_referrer, "");
    for (const v of [JSON.stringify(f)]) assert.doesNotMatch(v, /TBZ|code|email|0a1b|secret|#/);
  }
  assert.equal(playName("brian-2"), "brian-2");
  assert.equal(playName("jane@example.com"), null);
  assert.equal(playName("TBZ4 "), null);
});

test("search: each word typed starts a word of the title or a name; capitals, accents and punctuation do not matter", () => {
  const aj = songWords({ label: "Midnight Run", people: ["AJ", "Zoë Martínez"] });
  const kajal = songWords({ label: "Kajal", people: [] });
  assert.ok(songMatches("aj", aj));
  assert.ok(!songMatches("aj", kajal), "a word typed never matches the middle of a name");
  assert.ok(songMatches("ZOE", aj));
  assert.ok(songMatches("  zoe   mart ", aj));
  assert.ok(songMatches("midnight", aj));
  assert.ok(songMatches("Lil' T!", songWords({ label: "Lil T", people: [] })));
  assert.ok(songMatches("", kajal) && songMatches("  !! ", kajal), "nothing typed shows every song");
  assert.ok(!songMatches("zoe kajal", aj));
  assert.ok(songMatches("🔥", aj), "an emoji alone is nothing typed");
  assert.equal(searchLine("", 3, 3), null);
  assert.equal(searchLine("x", 0, 3), "No songs match that name. Check the spelling or clear the search.");
  assert.equal(searchLine("a", 1, 3), "1 song of 3 matches.");
  assert.equal(searchLine("a", 2, 3), "2 songs of 3 match.");
  assert.equal(searchLine("a", 3, 3), "All 3 songs match.");
});

test("search: what is typed goes nowhere: no form, no name, nothing in the address", () => {
  const html = read("public/index.html");
  const box = /<div id="tbz-search"[\s\S]*?<\/div>\s*<p id="tbz-search-line"[^>]*><\/p>\s*<\/div>/.exec(html)?.[0];
  assert.ok(box, "the search box is on the voting page");
  assert.doesNotMatch(box, /<form|\bname=/);
  assert.match(box, /hidden>/, "hidden until there are songs (and the part is on)");
  const app = read("public/js/app.js");
  const fn = /function applySearch\(\) \{[\s\S]*?\n\}/.exec(app)[0];
  assert.doesNotMatch(fn, /api\(|fetch|history|location|localStorage|tbz:play/);
  assert.match(fn, /parts\.has\("search"\)/);
});
