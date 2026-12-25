// Add a bar, from an empty database: migrations only, one owner account, no seed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { acctCookie, GATE_PASSWORD, gateCookie, makeEnv, send } from "./helpers.mjs";
import { addBar, readBar } from "../functions/_lib/admin/add-bar.js";

const AT = "2026-01-01T00:00:00.000Z";
async function account(env, role, venue_id = null) {
  const email = `${role}@empty.invalid`;
  await env.DB.prepare("INSERT INTO accounts (id, email, name, role, venue_id, pw_hash, pw_salt, pw_iterations, active, created_at) VALUES (?1, ?2, ?1, ?3, ?4, 'x', 'x', 1, 1, ?5)")
    .bind(role, email, role, venue_id, AT).run();
  const cookies = { booth_gate: await gateCookie(env, new Date()), booth_acct: await acctCookie(env, email) };
  return { cookies, get: (path) => send(env, { path, cookies }), post: (path, body) => send(env, { method: "POST", path, body, cookies }) };
}
async function emptyBooth() {
  const made = await makeEnv({}, { seed: false });
  await made.env.DB.prepare("INSERT INTO meta (key, value, updated_at) VALUES ('mode', 'test', ?1)").bind(AT).run();
  return made;
}
const count = async (env, table, where = "1") => Number((await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).first()).n);
const BAR = { name: "TEST Corner Room", city: "Austin", state: "tx", timezone: "America/Chicago", booth_name: "TEST Corner Booth",
  price_cents: 500, recording_seconds: 60, share_percent: 25, hours: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, open: "00:00", close: "23:59" })) };
const SLUG = "test-corner-booth";

test("an owner adds a first bar to an empty database, and it stays closed until headquarters opens it", async () => {
  const { env, dispose } = await emptyBooth();
  try {
    assert.equal(await count(env, "venues"), 0);
    const owner = await account(env, "hq_owner");
    const first = await owner.post("/api/admin/add-bar", BAR);
    assert.equal(first.status, 200, first.text);
    assert.equal(first.body.booth, SLUG);
    assert.match(first.body.message, /closed: sales are paused.*no beats yet/);
    const booth = await env.DB.prepare("SELECT sales_paused, is_sample, venue_id FROM booths WHERE slug = ?1").bind(SLUG).first();
    assert.deepEqual([booth.sales_paused, booth.is_sample], [1, 0]);
    const venue = await env.DB.prepare("SELECT venue_share_bps, state, is_sample FROM venues WHERE id = ?1").bind(booth.venue_id).first();
    assert.deepEqual([venue.venue_share_bps, venue.state, venue.is_sample], [2500, "TX", 0]);
    assert.equal(await count(env, "venue_hours"), 7);
    assert.equal(await count(env, "audit_log", "action = 'bar_added'"), 1);
    const listed = (await owner.get("/api/admin/locations?view=live")).body;
    assert.deepEqual(listed.locations.map((v) => v.slug), [SLUG]);
    assert.ok(listed.zones.some(([z]) => z === "America/Chicago"));

    // A TEST bar is on headquarters' booth list and off the shared iPad's, and nothing is deleted to do it.
    const seenBy = async (cookies) => (await send(env, { path: "/api/state", cookies })).body.booths.map((b) => b.slug);
    const shared = { booth_gate: await gateCookie(env, new Date()) };
    assert.deepEqual(await seenBy(owner.cookies), [SLUG]);
    assert.deepEqual(await seenBy(shared), []);
    // Signing the iPad in does not land it on the TEST bar either.
    const signedIn = await send(env, { method: "POST", path: "/login", form: { step: "gate", password: GATE_PASSWORD, next: "/" } });
    assert.equal(signedIn.headers.get("location"), "/");
    // Either name carries the mark; only TEST in capitals, as its own first word, is one.
    for (const [column, name, listed] of [["venue", "Test Corner Room", []], ["booth", "Test Corner Booth", [SLUG]], ["booth", "TESTAMENT Booth", [SLUG]], ["venue", "TEST Corner Room", []], ["venue", "Testament Hall", [SLUG]]]) {
      await env.DB.prepare(column === "venue" ? "UPDATE venues SET name = ?1" : "UPDATE booths SET name = ?1").bind(name).run();
      assert.deepEqual(await seenBy(shared), listed, `${column} named ${name}`);
    }
    await env.DB.prepare("UPDATE venues SET name = ?1").bind(BAR.name).run();
    await env.DB.prepare("UPDATE booths SET name = ?1").bind(BAR.booth_name).run();
    assert.equal(await count(env, "booths"), 1);

    // The bar can be run from here: pair its screen, invite its manager, and the door shows the typed price.
    const ipad = { booth_gate: await gateCookie(env, new Date()) };
    const paired = await send(env, { method: "POST", path: "/api/device/pair", body: { booth: SLUG }, cookies: ipad });
    assert.equal(paired.status, 200, paired.text);
    const door = () => send(env, { path: `/api/door/state?booth=${SLUG}`, cookies: ipad });
    const shut = await door();
    assert.equal(shut.status, 200, shut.text);
    assert.deepEqual([shut.body.sales_paused, shut.body.price_cents], [true, 500]);
    const invite = await owner.post("/api/admin/team/invite", { name: "TEST Manager", email: "manager@empty.invalid", role: "venue_owner", venue_id: booth.venue_id });
    assert.equal(invite.status, 200, invite.text);

    // The bar's own account cannot open it.
    const bar = await account(env, "venue_owner", booth.venue_id);
    const early = await bar.post("/api/venue/pause", { booth: SLUG, paused: false });
    assert.equal(early.status, 409, early.text);
    assert.equal(early.body.error, "not_opened_yet");
    assert.equal((await door()).body.sales_paused, true);

    // Headquarters opens it; from then on the bar pauses and restarts as any bar does.
    const open = await owner.post("/api/admin/command", { booth: SLUG, type: "resume_sales" });
    assert.equal(open.status, 200, open.text);
    assert.equal((await door()).body.sales_paused, false);
    assert.equal((await bar.post("/api/venue/pause", { booth: SLUG, paused: true })).status, 200);
    const again = await bar.post("/api/venue/pause", { booth: SLUG, paused: false });
    assert.equal(again.status, 200, again.text);
    assert.equal((await door()).body.sales_paused, false);
  } finally { await dispose(); }
});

test("a double tap makes one bar, and a different bar with the same name adds nothing", async () => {
  const { env, dispose } = await emptyBooth();
  try {
    const owner = await account(env, "hq_owner");
    const [a, b] = await Promise.all([owner.post("/api/admin/add-bar", BAR), owner.post("/api/admin/add-bar", BAR)]);
    assert.deepEqual([a.status, b.status], [200, 200], a.text + b.text);
    assert.deepEqual([a.body.created, b.body.created].sort(), [false, true]);
    const later = await owner.post("/api/admin/add-bar", { ...BAR, name: "test corner room", state: "TX" });
    assert.equal(later.status, 409, later.text); // typed differently is not the same request
    for (const [table, n] of [["venues", 1], ["booths", 1], ["prices", 1], ["venue_hours", 7]]) assert.equal(await count(env, table), n, table);
    assert.equal(await count(env, "audit_log", "action = 'bar_added'"), 1);
    const dearer = await owner.post("/api/admin/add-bar", { ...BAR, price_cents: 900 });
    assert.equal(dearer.body.error, "bar_exists", dearer.text);
    const taken = await owner.post("/api/admin/add-bar", { ...BAR, name: "TEST Other Room" });
    assert.equal(taken.body.error, "booth_name_taken", taken.text);
    assert.equal((await env.DB.prepare("SELECT price_cents FROM prices").first()).price_cents, 500);
  } finally { await dispose(); }
});

test("a second tap that finds the booth name already taken by the first is told the bar was added", async () => {
  const { env, dispose } = await emptyBooth();
  try {
    await account(env, "hq_owner");
    const { value } = readBar(BAR);
    const by = { by: "hq_owner", now: new Date(AT) };
    let first;
    // The first tap lands after the second one looked for the bar and before it looks for the booth name.
    const DB = {
      batch: (statements) => env.DB.batch(statements),
      prepare: (sql) => {
        if (first || !sql.startsWith("SELECT 1 FROM booths")) return env.DB.prepare(sql);
        first = addBar(env, value, by);
        return { bind: (...a) => ({ first: async () => { await first; return env.DB.prepare(sql).bind(...a).first(); } }) };
      },
    };
    const second = await addBar({ ...env, DB }, value, by);
    assert.deepEqual([(await first).created, second.created, second.error], [true, false, undefined]);
  } finally { await dispose(); }
});

test("only an owner adds a bar, and nothing about money is filled in or let past its limits", async () => {
  const { env, dispose } = await emptyBooth();
  try {
    const owner = await account(env, "hq_owner");
    for (const role of ["hq_support", "hq_viewer"]) {
      const r = await (await account(env, role)).post("/api/admin/add-bar", BAR);
      assert.equal(r.status, 403, `${role}: ${r.text}`);
    }
    const signedOut = await send(env, { method: "POST", path: "/api/admin/add-bar", body: BAR, cookies: { booth_gate: await gateCookie(env, new Date()) } });
    assert.ok([401, 403].includes(signedOut.status), signedOut.text);
    const bad = [
      ["name", { name: "  " }], ["name", { name: "x".repeat(61) }], ["city", { city: "" }], ["state", { state: "Texas" }],
      ["timezone", { timezone: "Europe/Paris" }], ["timezone", { timezone: undefined }], ["booth_name", { booth_name: "!!!" }], ["booth_name", { booth_name: "x".repeat(41) }],
      ["price", { price_cents: undefined }], ["price", { price_cents: null }], ["price", { price_cents: 99 }], ["price", { price_cents: 5001 }], ["price", { price_cents: "500" }], ["price", { price_cents: 500.5 }],
      ["length", { recording_seconds: undefined }], ["length", { recording_seconds: 29 }], ["length", { recording_seconds: 121 }],
      ["share", { share_percent: undefined }], ["share", { share_percent: null }], ["share", { share_percent: -1 }], ["share", { share_percent: 100.01 }], ["share", { share_percent: 12.345 }],
      ["hours", { hours: [] }], ["hours", { hours: BAR.hours.map((d) => ({ ...d, open: "", close: "" })) }], ["hours", { hours: [{ weekday: 1, open: "17:00", close: "" }] }],
    ];
    for (const [error, change] of bad) {
      const r = await owner.post("/api/admin/add-bar", { ...BAR, ...change });
      assert.equal(r.status, 400, `${JSON.stringify(change)}: ${r.text}`);
      assert.equal(r.body.error, error, JSON.stringify(change));
    }
    assert.equal(await count(env, "venues"), 0);
    assert.equal(await count(env, "audit_log", "action = 'bar_added'"), 0);
    // The edges themselves are allowed.
    const low = await owner.post("/api/admin/add-bar", { ...BAR, price_cents: 100, recording_seconds: 30, share_percent: 0 });
    assert.equal(low.status, 200, low.text);
    const high = await owner.post("/api/admin/add-bar", { ...BAR, name: "TEST High Room", booth_name: "TEST High Booth", price_cents: 5000, recording_seconds: 120, share_percent: 100 });
    assert.equal(high.status, 200, high.text);
  } finally { await dispose(); }
});

test("every refusal names the box on the form it is about", async () => {
  const { env, dispose } = await emptyBooth();
  try {
    const owner = await account(env, "hq_owner");
    const field = async (change) => (await owner.post("/api/admin/add-bar", { ...BAR, ...change })).body.field;
    for (const [box, change] of [
      ["name", { name: "" }], ["city", { city: "" }], ["state", { state: "T" }], ["timezone", { timezone: "" }], ["booth_name", { booth_name: "!!" }],
      ["price", { price_cents: null }], ["recording_seconds", { recording_seconds: 10 }], ["share_percent", { share_percent: 101 }], ["hours", { hours: [] }],
    ]) assert.equal(await field(change), box, JSON.stringify(change));
    assert.equal((await owner.post("/api/admin/add-bar", BAR)).status, 200);
    assert.equal(await field({ price_cents: 900 }), "name"); // a bar by that name is already there
    assert.equal(await field({ name: "TEST Other Room" }), "booth_name"); // the screen's address is taken
  } finally { await dispose(); }
});

test("clearing test data keeps a new bar's price and leaves it closed", async () => {
  const { env, dispose } = await emptyBooth();
  try {
    const owner = await account(env, "hq_owner");
    assert.equal((await owner.post("/api/admin/add-bar", BAR)).status, 200);
    const reset = await owner.post("/api/demo", { action: "reset", confirm: "RESET" });
    assert.equal(reset.status, 200, reset.text);
    assert.equal((await env.DB.prepare("SELECT sales_paused FROM booths WHERE slug = ?1").bind(SLUG).first()).sales_paused, 1);
    assert.equal(await count(env, "prices"), 1);
  } finally { await dispose(); }
});
