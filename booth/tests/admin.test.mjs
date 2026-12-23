// Headquarters: who gets in, what each role sees, and numbers that never mix live with sample.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { count, customer, sharedEnv, wav } from "./journey.mjs";
import { ipad, team } from "./admin-kit.mjs";
import { gateCookie, send } from "./helpers.mjs";
import { period } from "../functions/_lib/admin/periods.js";
import { csv } from "../public/js/admin-csv.js";

const ctx = await sharedEnv();
after(() => ctx.dispose());
const GETS = ["overview", "booth?slug=sample", "songs", "locations", "audio"].map((p) => `/api/admin/${p}`).concat("/api/demo");
const POSTS = ["command", "check", "order", "song", "listen", "location"].map((p) => `/api/admin/${p}`).concat("/api/demo");

test("the bar's own login, the bare gate and a stranger open nothing at headquarters", async () => {
  const env = await ctx.fresh();
  const { bar } = await team(env);
  const gate = { booth_gate: await gateCookie(env, new Date()) };
  for (const path of ["/admin", "/admin/demo", ...GETS]) {
    assert.equal((await bar.get(path)).status, 403, path);
    assert.ok([302, 401].includes((await send(env, { path, cookies: gate })).status), path);
    assert.ok([302, 401].includes((await send(env, { path })).status), path);
  }
  for (const path of POSTS) assert.equal((await bar.post(path, {})).status, 403, path);
});

test("a viewer looks but changes nothing, and never sees a customer's email, a code or a contact", async () => {
  const env = await ctx.fresh();
  const { viewer, support } = await team(env);
  await (await customer(env)).buy();
  await support.post("/api/admin/location", { booth: "sample", contact: { slot: "after_hours", name: "Night Person", phone: "+15550100199" } });
  for (const path of POSTS) assert.equal((await viewer.post(path, { booth: "sample", type: "pause_sales" })).body.stop, "BOOTH_ROLE_READONLY", path);
  const booth = await viewer.get("/api/admin/booth?slug=sample"), places = await viewer.get("/api/admin/locations");
  assert.equal(booth.body.visits[0].code, null);
  assert.ok(!/marcus@/.test(booth.text));
  assert.ok(!/Night Person|5550100199/.test(places.text));
  assert.equal(places.body.locations.find((l) => l.slug === "sample").contacts[0].hidden, true);
  assert.match((await support.get("/api/admin/locations")).text, /Night Person/);
});

test("money: revenue, what Top Barz keeps before fees, fees, sessions and the top booth, from the saved split", async () => {
  const env = await ctx.fresh();
  const { owner } = await team(env);
  await (await customer(env)).buy();
  await (await customer(env)).buy({ promo: "FREETEST" });
  await env.DB.prepare("UPDATE venues SET venue_share_bps = 9000").run(); // today's split never rewrites yesterday's sale
  const o = (await owner.get("/api/admin/overview?range=today")).body;
  assert.equal(o.totals.revenue_cents, 100);
  assert.equal(o.totals.keeps_cents, 50);
  assert.ok(o.totals.fee_cents > 0);
  assert.equal(o.totals.sessions, 2);
  assert.equal(o.top_booth.slug, "sample");
  assert.deepEqual(o.booths.map((b) => b.slug), ["sample", "sample-2"], "highest revenue first");
});

test("sponsorship is its own line and never part of revenue", async () => {
  const env = await ctx.fresh();
  const { owner } = await team(env);
  await env.DB.prepare("INSERT INTO sponsorship_lines (id, label, amount_cents, created_at, is_sample) VALUES ('s1', 'Sponsored', 700, ?1, 0)").bind(new Date(Date.now() - 1000).toISOString()).run();
  const o = (await owner.get("/api/admin/overview?range=all")).body;
  assert.equal(o.sponsorship_cents, 700);
  assert.equal(o.totals.revenue_cents, 0);
});

test("dates: Monday weeks in New York, each compared with the same point one period earlier", () => {
  const now = new Date("2026-12-23T17:00:00.000Z"); // Wednesday noon in New York
  assert.deepEqual(period("today", now), { from: "2026-12-23T05:00:00.000Z", to: now.toISOString(), prev_from: "2026-12-22T05:00:00.000Z", prev_to: "2026-12-22T17:00:00.000Z" });
  assert.deepEqual(period("week", now), { from: "2026-12-21T05:00:00.000Z", to: now.toISOString(), prev_from: "2026-12-14T05:00:00.000Z", prev_to: "2026-12-16T17:00:00.000Z" });
  assert.equal(period("month", now).prev_from, "2026-11-01T04:00:00.000Z");
  assert.equal(period("month", new Date("2027-03-31T16:00:00.000Z")).prev_to, "2027-03-01T05:00:00.000Z", "a short month never spills into this one");
  assert.equal(period("week", new Date("2026-12-21T04:59:00.000Z")).from, "2026-12-14T05:00:00.000Z", "Sunday night still belongs to last week");
  assert.equal(period("all", now).prev_from, null);
  assert.deepEqual(period("custom", now, { from: "2026-12-01", to: "2026-12-02" }), { from: "2026-12-01T05:00:00.000Z", to: "2026-12-03T05:00:00.000Z", prev_from: "2026-11-29T05:00:00.000Z", prev_to: "2026-12-01T05:00:00.000Z" });
  for (const bad of [{ from: "2026-12-02", to: "2026-12-01" }, { from: "2026-02-30", to: "2026-03-01" }, {}]) assert.equal(period("custom", now, bad), null);
  assert.equal(period("never", now), null);
});

test("a private song plays only with a reason from the list, written down first, and only for that account", async () => {
  const env = await ctx.fresh();
  const { owner, support } = await team(env);
  const me = await customer(env);
  const s = await me.enter();
  const take = (await me.take(s)).body.take.id;
  for (const part of ["vocal", "mix"]) await me.upload(s, take, part, wav());
  await me.post("/api/session/song", { session: s.session, take, title: "Mine" });
  const listed = await owner.get("/api/admin/songs");
  const { id } = await env.DB.prepare("SELECT id FROM songs").first();
  assert.ok(!listed.text.includes(id) && !(await owner.get("/api/admin/booth?slug=sample")).text.includes(id), "the private link never leaves the server");
  const before = await count(env, "audit_log", "action = 'song_played'");
  for (const reason of [undefined, "", "just because"]) assert.equal((await owner.post("/api/admin/listen", { take, reason })).body.error, "reason_required");
  assert.equal((await owner.get(`/api/admin/audio?take=${take}`)).status, 403);
  assert.equal(await count(env, "audit_log", "action = 'song_played'"), before);
  const { url } = (await owner.post("/api/admin/listen", { take, reason: "Customer asked for help" })).body;
  assert.equal(await count(env, "audit_log", "action = 'song_played' AND reason = 'Customer asked for help'"), before + 1);
  assert.equal((await owner.get(url)).headers.get("content-type"), "audio/wav");
  assert.equal((await support.get(url)).status, 403);
  assert.equal((await owner.get(url.replace(/exp=\d+/, "exp=9999999999"))).status, 403);
});

test("the simulated 'song not delivered' really fails, shows up, and Resend sends it", async () => {
  const env = await ctx.fresh();
  const { owner } = await team(env);
  const me = await customer(env);
  const s = await me.enter();
  const take = (await me.take(s)).body.take.id;
  for (const part of ["vocal", "mix"]) await me.upload(s, take, part, wav());
  await me.post("/api/session/song", { session: s.session, take, title: "Lost" });
  await owner.post("/api/demo", { action: "simulate", booth: "sample", kind: "song_not_delivered" });
  assert.equal((await me.post("/api/session/send", { session: s.session })).body.status, "failed");
  assert.equal(await count(env, "email_log"), 0);
  assert.ok((await owner.get("/api/admin/overview")).body.attention.some((a) => a.kind === "delivery"));
  const r = (await owner.post("/api/admin/song", { take, action: "resend" })).body;
  assert.equal(r.status, "team_only");
  assert.equal(r.sent, false, "never called sent when it was not");
  assert.ok(!(await owner.get("/api/admin/overview")).body.attention.some((a) => a.kind === "delivery"));
});

test("a location warns about missing contacts, and never takes a Wi-Fi password", async () => {
  const env = await ctx.fresh();
  const { support } = await team(env);
  const save = (body) => support.post("/api/admin/location", { booth: "sample", ...body });
  const place = async () => (await support.get("/api/admin/locations")).body.locations.find((l) => l.slug === "sample");
  assert.deepEqual((await place()).missing, ["a main contact", "an after-hours contact"]);
  for (const slot of ["main", "after_hours"]) assert.equal((await save({ contact: { slot, name: "Pat", phone: "+15550100123" } })).status, 200);
  await save({ contact: { slot: "main", name: "Lee", phone: "+15550100124" } });
  const p = await place();
  assert.deepEqual(p.missing, []);
  assert.deepEqual(p.contacts.map((c) => c.name).sort(), ["Lee", "Pat"], "changing a contact replaces it");
  for (const notes of ["Wi-Fi password: hunter2", "the passcode is 1234", "wifi key = abc"]) assert.equal((await save({ details: { notes } })).body.error, "no_passwords", notes);
  assert.equal((await save({ repair: "wifi pwd changed to x" })).body.error, "no_passwords");
  assert.equal((await save({ repair: "Swapped the mic cable" })).status, 200);
  assert.equal((await place()).repairs.length, 1);
});

test("a full check is kept, and says what could not be checked", async () => {
  const env = await ctx.fresh();
  const { owner } = await team(env);
  await (await ipad(env)).beat();
  const r = (await owner.post("/api/admin/check", { booth: "sample" })).body;
  assert.equal(r.health.state, "good");
  assert.match(r.message, /No problems found\. 1 part could not be checked yet\./);
  assert.equal(await count(env, "diagnostic_runs"), 1);
});

test("the export cannot run a formula in a spreadsheet", () => {
  assert.equal(csv([["=1+1", 'say "hi"', -5, null]]), `"'=1+1","say ""hi""","'-5",""`);
});
