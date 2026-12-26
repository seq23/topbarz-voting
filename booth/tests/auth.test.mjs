// Gate, signed pass and roles: who may open what, with forged, expired and replayed proofs; and the ROUTE_POLICY table row by row.
import test from "node:test";
import assert from "node:assert/strict";
import { makeEnv, send, gateCookie, passCookie, acctCookie, setCookieValue, HQ_PASSWORD, VENUE_PASSWORD, GATE_PASSWORD } from "./helpers.mjs";
import { ROUTE_POLICY, policyFor, normalizePath, makeGateCookieValue, makeAcctCookieValue, verifyGate, verifyPass, makePass } from "../functions/_lib/core/auth.js";
import { makePasswordRecord } from "../functions/_lib/core/auth.js";

const HQ = "hq-owner@booth.invalid";
const VENUE = "venue-owner@booth.invalid";
const tamper = (v) => v.slice(0, -2) + (v.endsWith("AA") ? "BB" : "AA");

test("ROUTE_POLICY: every row is reachable and every sample path lands on the row we expect", () => {
  const expect = {
    "/api/stripe/webhook": "stripe-webhook", "/api/stripe/connect-webhook": "stripe-connect-webhook", "/api/clock/tick": "clock", "/login": "login", "/first-owner/abc": "first-owner", "/invite/abc": "invite", "/second-step": "second-step", "/login.html": "login", "/robots.txt": "open-assets", "/js/common.js": "open-assets", "/js/vote.js": "open-assets", "/js/admin-brand.js": "default",
    "/css/booth.css": "open-assets", "/fonts/x.woff2": "open-assets", "/admin": "hq", "/admin/booths": "hq", "/api/admin/x": "hq", "/api/demo/reset": "hq",
    "/api/brand/x": "hq", "/venue": "venue", "/venue/songs": "venue", "/api/venue/sales": "venue", "/api/connect/start": "venue", "/pay/sample": "pay-page",
    "/s/abc": "song-page", "/s/abc/audio": "song-page", "/s/abc/info": "song-page", "/s/abc/other": "default", "/vote/xyz": "vote-page", "/api/checkout": "shared-api", "/api/contest/x": "shared-api", "/api/state": "shared-api",
    "/lost": "lost", "/lost.html": "lost", "/js/lost.js": "lost", "/api/lost/code": "lost", "/api/lost/erase": "lost", "/lostx": "default", "/terms": "policies", "/refunds": "policies", "/privacy": "policies", "/termsx": "default",
    "/booth/sample": "default", "/api/device/pair": "default", "/api/session/start": "default", "/anything/else": "default",
  };
  for (const [p, id] of Object.entries(expect)) assert.equal(policyFor(p).id, id, p);
  const seen = new Set(Object.values(expect));
  for (const row of ROUTE_POLICY) assert.ok(seen.has(row.id), `no sample path reaches row ${row.id}`);
  assert.equal(ROUTE_POLICY.at(-1).id, "default", "the last row is the gate-only default");
});

test("a guest link with no proof, a run-out pass or another thing's pass gets a plain guest page, never the staff password, and opens nothing", async () => {
  const { env, dispose } = await makeEnv();
  try {
    const ran = await passCookie(env, { b: "sample" }, new Date(Date.now() - 3 * 3600 * 1000));
    const other = await passCookie(env, { b: "sample-2" });
    const cases = [
      ["expired pay link", { path: `/pay/sample?pass=${encodeURIComponent(ran)}` }, 401, /Scan the code on the booth screen again/],
      ["expired pay cookie", { path: "/pay/sample", cookies: { booth_pass: ran } }, 401, /If you already paid/],
      ["song address typed with no pass", { path: `/s/${"0".repeat(64)}` }, 401, /full private link/],
      ["song audio with no pass", { path: `/s/${"0".repeat(64)}/audio?download=1` }, 401, /full private link/],
      ["vote page with no pass", { path: "/vote/abc" }, 401, /This voting page has run out/],
      ["another booth's pass", { path: "/pay/sample", cookies: { booth_pass: other } }, 403, /Scan the code/],
    ];
    for (const [name, ask, status, says] of cases) {
      const r = await send(env, ask);
      assert.equal(r.status, status, name);
      assert.equal(r.headers.get("location"), null, `${name}: not sent to sign-in`);
      assert.match(r.headers.get("content-type"), /^text\/html/, name);
      assert.match(r.text, says, name);
      assert.match(r.text, /TEST MODE/, name);
      assert.doesNotMatch(r.text, /password|<form|<input|<script|p1\./i, `${name}: no password box, nothing to run, no pass in the page`);
      assert.match(r.text, /<a href="\/login\?next=[^"]*">Booth staff: sign in<\/a>/, `${name}: the staff's way in stays`);
      assert.doesNotMatch(r.text, /pass=|pass%3D/i, `${name}: the failed pass is not carried to sign-in`);
      assert.equal(r.headers.get("set-cookie"), null, name);
    }
    const info = await send(env, { path: `/s/${"0".repeat(64)}/info` });
    assert.equal(info.status, 401);
    assert.equal(info.body.message, "This song link has run out, or it is not complete. Open the full link you were given again.");
    const dead = await send(env, { path: `/s/${"0".repeat(64)}` });
    assert.match(dead.text, /<a href="\/lost">Lost your song\?<\/a>/, "a dead song link offers the way back");
    assert.doesNotMatch(dead.text, /bar staff/, "the bar staff cannot fetch a song link");
    for (const path of ["/pay/sample", "/vote/abc"]) assert.doesNotMatch((await send(env, { path })).text, /href="\/lost"/, path);
    for (const path of ["/api/state?booth=sample", "/api/checkout/status?checkout=x"]) assert.match((await send(env, { path })).body.message, /Scan the code on the booth screen again/, path);
    assert.equal((await send(env, { path: "/api/device/heartbeat", method: "POST" })).body.message, "sign in first", "a staff route keeps its own words");
    // Nothing widened: the booth and staff pages still ask for the password.
    for (const path of ["/booth/sample", "/admin", "/venue", "/booth/sample?pass=" + encodeURIComponent(other)]) {
      const r = await send(env, { path });
      assert.equal(r.status, 302, path);
      assert.match(r.headers.get("location"), /^\/login/, path);
    }
  } finally { await dispose(); }
});

test("normalizePath: lower-cased, decoded once, and a path that cannot be read safely is null", () => {
  assert.equal(normalizePath("/Admin//Booths/"), "/admin/booths");
  assert.equal(normalizePath("/%41dmin"), "/admin");
  assert.equal(normalizePath("/a/../admin"), null);
  assert.equal(normalizePath("/a/%2e%2e/admin"), null);
  assert.equal(normalizePath("/a\\b"), null);
  assert.equal(normalizePath("/a%00b"), null);
  assert.equal(normalizePath("/%E0%A4%A"), null);
});

test("no gate: pages go to /login, the API answers 401 with the stop name, a bad path is 400", async () => {
  const { env, dispose } = await makeEnv();
  try {
    const page = await send(env, { path: "/booth/sample" });
    assert.equal(page.status, 302);
    assert.match(page.headers.get("location"), /^\/login\?next=/);
    const api = await send(env, { path: "/api/device/heartbeat", method: "POST" });
    assert.equal(api.status, 401);
    assert.equal(api.body.stop, "BOOTH_GATE_CLOSED");
    assert.equal((await send(env, { path: "/api/state" })).status, 401);
    for (const bad of ["/a%5Cb", "/a%00b", "/a%zz"]) assert.equal((await send(env, { path: bad })).body?.stop, "BOOTH_BAD_PATH", bad);
    assert.equal((await send(env, { path: "/login" })).status, 200);
    assert.equal((await send(env, { path: "/css/booth.css" })).status, 200);
    assert.equal((await send(env, { path: "/js/door.js" })).status, 302, "the door script is behind the gate");
    const robots = await send(env, { path: "/robots.txt" });
    assert.match(robots.text, /Disallow: \//);
    assert.match(page.headers.get("x-robots-tag"), /noindex/);
  } finally { await dispose(); }
});

test("a secret left unset means the gated routes answer 503 BOOTH_GATE_UNCONFIGURED, never open", async () => {
  for (const missing of ["BOOTH_SESSION_SECRET", "BOOTH_GATE_PASSWORD"]) {
    const { env, dispose } = await makeEnv({ [missing]: undefined });
    try {
      const r = await send(env, { path: "/api/state" });
      assert.equal(r.status, 503, missing);
      assert.equal(r.body.stop, "BOOTH_GATE_UNCONFIGURED");
      const page = await send(env, { path: "/booth/sample" });
      assert.equal(page.status, 503);
      const login = await send(env, { method: "POST", path: "/login", form: { step: "gate", password: "anything" } });
      assert.equal(login.status, 303);
      assert.match(login.headers.get("location"), /e=unconfigured/);
      assert.equal(setCookieValue(login, "booth_gate"), null);
    } finally { await dispose(); }
  }
});

test("cookies are Secure on every deployed address; only plain http on this machine's own loopback drops it (WebKit refuses Secure over http)", async () => {
  const { env, dispose } = await makeEnv();
  try {
    const at = async (origin) => (await send(env, { method: "POST", path: "/login", origin, form: { step: "gate", password: GATE_PASSWORD } })).headers.get("set-cookie");
    assert.match(await at("https://booth.test"), /; Secure;/);
    assert.match(await at("https://127.0.0.1"), /; Secure;/, "https on loopback is still Secure");
    assert.match(await at("http://booth.test"), /; Secure;/, "http on any named host stays Secure");
    assert.match(await at("http://booth-pr-1.topbarz-booth.pages.dev"), /; Secure;/);
    assert.doesNotMatch(await at("http://127.0.0.1:8789"), /Secure/);
    assert.match(await at("http://127.0.0.1:8789"), /HttpOnly; SameSite=Lax/);
  } finally { await dispose(); }
});

test("the gate: right password gives a cookie that opens the booth; a forged, expired or wrong-password cookie does not", async () => {
  const { env, dispose } = await makeEnv();
  try {
    const login = await send(env, { method: "POST", path: "/login", form: { step: "gate", password: GATE_PASSWORD } });
    assert.equal(login.status, 303);
    const cookie = setCookieValue(login, "booth_gate");
    assert.match(cookie, /^v1\./);
    assert.match(login.headers.get("set-cookie"), /HttpOnly/);
    assert.match(login.headers.get("set-cookie"), /Secure/);
    assert.match(login.headers.get("set-cookie"), /SameSite=/);
    assert.equal(login.headers.get("location"), "/booth/sample");
    assert.equal((await send(env, { path: "/booth/sample", cookies: { booth_gate: cookie } })).status, 200);
    assert.equal((await send(env, { path: "/booth/sample", cookies: { booth_gate: tamper(cookie) } })).status, 302, "forged");
    const past = await gateCookie(env, new Date(Date.now() - 31 * 24 * 3600 * 1000));
    assert.equal((await send(env, { path: "/booth/sample", cookies: { booth_gate: past } })).status, 302, "expired");
    const wrong = await send(env, { method: "POST", path: "/login", form: { step: "gate", password: "nope" } });
    assert.match(wrong.headers.get("location"), /e=wrong/);
    assert.equal(setCookieValue(wrong, "booth_gate"), null);
    const empty = await send(env, { method: "POST", path: "/login", form: { step: "gate", password: "" } });
    assert.match(empty.headers.get("location"), /e=wrong/);
  } finally { await dispose(); }
});

test("rotating the gate password signs every holder of the old cookie out", async () => {
  const { env, dispose } = await makeEnv();
  try {
    const cookie = await gateCookie(env);
    assert.equal((await send(env, { path: "/api/state", cookies: { booth_gate: cookie } })).status, 200);
    const rotated = { ...env, BOOTH_GATE_PASSWORD: "a-different-password" };
    assert.equal((await send(rotated, { path: "/api/state", cookies: { booth_gate: cookie } })).status, 401);
    assert.equal(await verifyGate(rotated, cookie), false);
  } finally { await dispose(); }
});

test("a signed pass opens only what it names; the same pass never opens another booth, song, contest, or any staff route", async () => {
  const { env, dispose } = await makeEnv();
  try {
    const pay = await passCookie(env, { b: "sample" });
    const song = await passCookie(env, { s: "abc123" });
    const contest = await passCookie(env, { c: "c1" });
    assert.equal((await send(env, { path: "/pay/sample", cookies: { booth_pass: pay } })).status, 200);
    assert.equal((await send(env, { path: "/pay/sample-2", cookies: { booth_pass: pay } })).status, 403, "another booth");
    assert.equal((await send(env, { path: "/s/abc123", cookies: { booth_pass: song } })).status, 404, "let through to the page, which has no such song (song.test.mjs opens a real one)");
    assert.equal((await send(env, { path: "/s/other", cookies: { booth_pass: song } })).status, 403, "another song");
    assert.equal((await send(env, { path: "/s/abc123", cookies: { booth_pass: pay } })).status, 403, "a booth pass on a song page");
    assert.equal((await send(env, { path: "/vote/c1", cookies: { booth_pass: contest } })).status, 404, "let through to the page, which has no such contest (contest.test.mjs opens a real one)");
    assert.equal((await send(env, { path: "/vote/c2", cookies: { booth_pass: contest } })).status, 403);
    for (const p of ["/booth/sample", "/admin", "/venue", "/api/device/pair", "/api/device/heartbeat", "/api/admin/x", "/api/session/start", "/"]) {
      const r = await send(env, { path: p, method: p.startsWith("/api") ? "POST" : "GET", cookies: { booth_pass: pay } });
      assert.ok([302, 401, 403].includes(r.status), `${p} -> ${r.status}`);
      assert.notEqual(r.status, 200, p);
    }
    for (const p of ["/api/checkout", "/api/contest/x", "/api/state"]) {
      const r = await send(env, { path: p, cookies: { booth_pass: pay } });
      assert.notEqual(r.status, 401, `${p} is open to a pass`);
      assert.notEqual(r.status, 302, p);
    }
  } finally { await dispose(); }
});

test("/api/state answers a pass its own booth only", async () => {
  const { env, dispose } = await makeEnv();
  try {
    const pay = await passCookie(env, { b: "sample" });
    const r = await send(env, { path: "/api/state", cookies: { booth_pass: pay } });
    assert.equal(r.body.scope, "pass");
    assert.deepEqual(r.body.booths.map((b) => b.slug), ["sample"]);
    assert.equal(r.body.test_mode_label, "TEST MODE");
  } finally { await dispose(); }
});

test("?pass= is taken only on a GET page a pass can open: swapped for an HttpOnly cookie and a clean address; ignored elsewhere", async () => {
  const { env, dispose } = await makeEnv();
  try {
    const pass = await passCookie(env, { b: "sample" });
    const r = await send(env, { path: `/pay/sample?pass=${encodeURIComponent(pass)}&x=1` });
    assert.equal(r.status, 302);
    assert.equal(r.headers.get("location"), "/pay/sample?x=1");
    assert.match(r.headers.get("set-cookie"), /booth_pass=/);
    assert.match(r.headers.get("set-cookie"), /HttpOnly/);
    assert.doesNotMatch(r.headers.get("location"), /pass=/);
    assert.equal((await send(env, { path: `/booth/sample?pass=${encodeURIComponent(pass)}` })).status, 302, "not a pass page");
    assert.equal((await send(env, { path: `/api/state?pass=${encodeURIComponent(pass)}` })).status, 401, "query pass is not read on the API");
    const post = await send(env, { method: "POST", path: `/pay/sample?pass=${encodeURIComponent(pass)}` });
    assert.equal(post.status, 302, "not on a POST");
    assert.match(post.headers.get("location"), /^\/login/, "a POST with a query pass goes to sign-in");
    assert.equal(post.headers.get("set-cookie"), null, "a POST never sets a pass cookie from the address");
    const bad = await send(env, { path: `/pay/sample?pass=${encodeURIComponent(tamper(pass))}` });
    assert.equal(bad.status, 401);
    assert.doesNotMatch(bad.text, /pass=|pass%3D|v1\.|p1\./, "a failed pass is never copied into the guest page or its sign-in link");
  } finally { await dispose(); }
});

test("a pass: expired, forged, wrong key, no scope claim, or non-string claim is refused", async () => {
  const { env, dispose } = await makeEnv();
  try {
    const expired = await passCookie(env, { b: "sample" }, new Date(Date.now() - 3 * 3600 * 1000));
    assert.equal(await verifyPass(env, expired), null);
    assert.equal(await verifyPass(env, tamper(await passCookie(env, { b: "sample" }))), null);
    assert.equal(await verifyPass({ ...env, BOOTH_SESSION_SECRET: "other" }, await passCookie(env, { b: "sample" })), null);
    await assert.rejects(() => makePass(env, {}), /PASS_NEEDS_A_SCOPE/);
    const gate = await makeGateCookieValue(env);
    assert.equal(await verifyPass(env, gate), null, "a gate cookie is not a pass");
    assert.equal(await verifyGate(env, await passCookie(env, { b: "sample" })), false, "a pass is not a gate cookie");
  } finally { await dispose(); }
});

test("accounts: sign-in needs the gate first, burns the same work for an unknown email, and sets an HttpOnly cookie", async () => {
  const { env, dispose } = await makeEnv();
  try {
    const noGate = await send(env, { method: "POST", path: "/login", form: { step: "account", email: HQ, password: HQ_PASSWORD } });
    assert.match(noGate.headers.get("location"), /e=gate/);
    assert.equal(setCookieValue(noGate, "booth_acct"), null);
    const gate = await gateCookie(env);
    const ok = await send(env, { method: "POST", path: "/login", form: { step: "account", email: HQ, password: HQ_PASSWORD }, cookies: { booth_gate: gate } });
    assert.equal(ok.status, 303);
    assert.equal(ok.headers.get("location"), "/admin");
    assert.match(setCookieValue(ok, "booth_acct"), /^a1\./);
    const venue = await send(env, { method: "POST", path: "/login", form: { step: "account", email: VENUE, password: VENUE_PASSWORD }, cookies: { booth_gate: gate } });
    assert.equal(venue.headers.get("location"), "/venue");
    for (const [email, password] of [[HQ, "wrong"], ["nobody@booth.invalid", HQ_PASSWORD], [HQ, ""]]) {
      const r = await send(env, { method: "POST", path: "/login", form: { step: "account", email, password }, cookies: { booth_gate: gate } });
      assert.match(r.headers.get("location"), /e=wrong/);
      assert.doesNotMatch(r.headers.get("location"), /not found|unknown|no such/i, "no hint which part was wrong");
    }
  } finally { await dispose(); }
});

test("sign out ends the account sign-in on this device and leaves the door password alone", async () => {
  const { env, dispose } = await makeEnv();
  try {
    const gate = await gateCookie(env);
    const ok = await send(env, { method: "POST", path: "/login", form: { step: "account", email: HQ, password: HQ_PASSWORD }, cookies: { booth_gate: gate } });
    const out = await send(env, { method: "POST", path: "/login", form: { step: "signout" }, cookies: { booth_gate: gate, booth_acct: setCookieValue(ok, "booth_acct") } });
    assert.equal(out.status, 303);
    assert.equal(out.headers.get("location"), "/login?step=account");
    assert.match(out.headers.get("set-cookie"), /^booth_acct=; .*Max-Age=0/);
    assert.doesNotMatch(out.headers.get("set-cookie"), /booth_gate/);
  } finally { await dispose(); }
});

test("roles: hq reaches /admin; a venue owner never does; a venue owner reaches /venue; hq_viewer is read-only", async () => {
  const { env, dispose } = await makeEnv();
  try {
    const gate = await gateCookie(env);
    const hq = await acctCookie(env, HQ);
    const venue = await acctCookie(env, VENUE);
    assert.equal((await send(env, { path: "/admin", cookies: { booth_gate: gate, booth_acct: hq } })).status, 200);
    assert.equal((await send(env, { path: "/admin", cookies: { booth_gate: gate, booth_acct: venue } })).status, 403);
    assert.equal((await send(env, { path: "/api/admin/x", cookies: { booth_gate: gate, booth_acct: venue } })).body.stop, "BOOTH_ROLE_REFUSED");
    assert.equal((await send(env, { path: "/venue", cookies: { booth_gate: gate, booth_acct: venue } })).status, 200);
    assert.equal((await send(env, { path: "/venue", cookies: { booth_gate: gate, booth_acct: hq } })).status, 403, "an hq account has no venue session");
    assert.equal((await send(env, { path: "/admin", cookies: { booth_gate: gate } })).headers.get("location").includes("step=account"), true);
    assert.equal((await send(env, { path: "/admin", cookies: { booth_acct: hq } })).status, 302, "an account cookie without the gate is nothing");
    const now = new Date().toISOString();
    await env.DB.prepare("INSERT INTO accounts (id, email, name, role, venue_id, pw_hash, pw_salt, pw_iterations, active, created_at) VALUES ('acct-viewer', 'viewer@booth.invalid', 'Viewer', 'hq_viewer', NULL, 'x', 'y', 1, 1, ?1)").bind(now).run();
    const viewer = await acctCookie(env, "viewer@booth.invalid");
    assert.equal((await send(env, { path: "/admin", cookies: { booth_gate: gate, booth_acct: viewer } })).status, 200);
    const w = await send(env, { method: "POST", path: "/api/admin/x", cookies: { booth_gate: gate, booth_acct: viewer } });
    assert.equal(w.status, 403);
    assert.equal(w.body.stop, "BOOTH_ROLE_READONLY");
    const w2 = await send(env, { method: "POST", path: "/api/checkout", cookies: { booth_gate: gate, booth_acct: viewer } });
    assert.equal(w2.body.stop, "BOOTH_ROLE_READONLY", "read-only holds on the shared API too");
  } finally { await dispose(); }
});

test("an account cookie is only as good as its row: forged, expired, a changed role, a changed venue or a switched-off account all end it", async () => {
  const { env, dispose } = await makeEnv();
  try {
    const gate = await gateCookie(env);
    const hq = await acctCookie(env, HQ);
    assert.equal((await send(env, { path: "/admin", cookies: { booth_gate: gate, booth_acct: tamper(hq) } })).status, 302, "forged");
    const row = await env.DB.prepare("SELECT id, role, venue_id FROM accounts WHERE email = ?1").bind(HQ).first();
    const old = await makeAcctCookieValue(env, row, new Date(Date.now() - 13 * 3600 * 1000));
    assert.equal((await send(env, { path: "/admin", cookies: { booth_gate: gate, booth_acct: old } })).status, 302, "expired");
    const forgedRole = await makeAcctCookieValue(env, { ...row, role: "hq_owner", venue_id: "venue-sample-bar" });
    assert.equal((await send(env, { path: "/admin", cookies: { booth_gate: gate, booth_acct: forgedRole } })).status, 302, "venue does not match the row");
    const venueRow = await env.DB.prepare("SELECT id, role, venue_id FROM accounts WHERE email = ?1").bind(VENUE).first();
    const promoted = await makeAcctCookieValue(env, { ...venueRow, role: "hq_owner" });
    assert.equal((await send(env, { path: "/admin", cookies: { booth_gate: gate, booth_acct: promoted } })).status, 302, "a role the row does not hold");
    await env.DB.prepare("UPDATE accounts SET active = 0 WHERE email = ?1").bind(HQ).run();
    assert.equal((await send(env, { path: "/admin", cookies: { booth_gate: gate, booth_acct: hq } })).status, 302, "switched off");
    const other = await makeAcctCookieValue({ ...env, BOOTH_SESSION_SECRET: "other" }, row);
    assert.equal((await send(env, { path: "/admin", cookies: { booth_gate: gate, booth_acct: other } })).status, 302, "signed with another key");
  } finally { await dispose(); }
});

test("a venue session sees only its own venue's booths on /api/state: the venue id comes from the session, never the request", async () => {
  const { env, dispose } = await makeEnv();
  try {
    const gate = await gateCookie(env);
    const venue = await acctCookie(env, VENUE);
    const mine = await send(env, { path: "/api/state?venue_id=venue-sample-lab", cookies: { booth_gate: gate, booth_acct: venue }, headers: { "x-venue-id": "venue-sample-lab" } });
    assert.equal(mine.body.scope, "venue");
    assert.deepEqual(mine.body.booths.map((b) => b.slug), ["sample"]);
    const hq = await send(env, { path: "/api/state", cookies: { booth_gate: gate, booth_acct: await acctCookie(env, HQ) } });
    assert.deepEqual(hq.body.booths.map((b) => b.slug).sort(), ["sample", "sample-2"]);
    const bare = await send(env, { path: "/api/state", cookies: { booth_gate: gate } });
    assert.equal(bare.body.scope, "gate");
  } finally { await dispose(); }
});

test("a failed sign-in is locked out after ten tries from one address, and unknown storage means refused", async () => {
  const { env, dispose } = await makeEnv();
  try {
    const gate = await gateCookie(env);
    for (let i = 0; i < 10; i++) await send(env, { method: "POST", path: "/login", form: { step: "account", email: HQ, password: `bad${i}` }, cookies: { booth_gate: gate }, ip: "203.0.113.9" });
    const locked = await send(env, { method: "POST", path: "/login", form: { step: "account", email: HQ, password: HQ_PASSWORD }, cookies: { booth_gate: gate }, ip: "203.0.113.9" });
    assert.match(locked.headers.get("location"), /e=locked/, "even the right password is refused while locked");
    assert.equal(setCookieValue(locked, "booth_acct"), null);
    const other = await send(env, { method: "POST", path: "/login", form: { step: "account", email: HQ, password: HQ_PASSWORD }, cookies: { booth_gate: gate }, ip: "203.0.113.10" });
    assert.equal(other.status, 303, "another address is not locked");
    assert.ok(setCookieValue(other, "booth_acct"));
    const down = { ...env, DB: new Proxy(env.DB, { get: (t, k) => (k === "prepare" ? (sql) => { if (/audit_log/.test(sql) && /count/i.test(sql)) throw new Error("D1 down"); return t.prepare(sql); } : t[k]) }) };
    const r = await send(down, { method: "POST", path: "/login", form: { step: "gate", password: GATE_PASSWORD }, ip: "203.0.113.11" });
    assert.match(r.headers.get("location"), /e=unavailable/);
    assert.equal(setCookieValue(r, "booth_gate"), null);
  } finally { await dispose(); }
});

test("a make-password record never equals the password and differs per call", async () => {
  const a = await makePasswordRecord("same");
  const b = await makePasswordRecord("same");
  assert.notEqual(a.pw_hash, b.pw_hash);
  assert.notEqual(a.pw_salt, b.pw_salt);
  assert.equal(a.pw_iterations, 100000);
  assert.ok(!JSON.stringify(a).includes("same"));
});
