// Health: worked out from check-ins, never guessed. A thing nobody measured is never green.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { age, count, customer, sharedEnv } from "./journey.mjs";
import { ipad, team } from "./admin-kit.mjs";
import { assess, diagnostics } from "../functions/_lib/health/rules.js";

const ctx = await sharedEnv();
after(() => ctx.dispose());
const limits = { down_after_seconds: 60, slow_kbps: 1000 };
const now = new Date("2026-12-23T12:00:00.000Z");
const last = { kind: "heartbeat", app_version: "abc", created_at: "2026-12-23T11:59:55.000Z" };
const well = { mic: "granted", mic_level: 0.4, kbps: 9000, beats: { total: 3, bad: 0 }, waiting: 0, free_mb: 5000 };

test("only a fresh check-in with no problem is Good; silence, a closed page and never are not", () => {
  const at = (o) => assess({ booth: {}, last, details: well, limits, now, ...o }).state;
  assert.equal(at({}), "good");
  assert.equal(at({ last: null, details: null }), "off");
  assert.equal(at({ last: { ...last, created_at: "2026-12-23T11:59:00.000Z" } }), "down");
  assert.equal(at({ last: { ...last, kind: "closing" } }), "down");
  assert.equal(at({ details: { ...well, mic: "denied" } }), "down");
  assert.equal(at({ details: { ...well, kbps: 200 } }), "watch");
  assert.equal(at({ stuckUploads: 1 }), "watch");
  assert.equal(at({ undelivered: 1 }), "watch");
  assert.equal(at({ booth: { sales_paused: 1 } }), "off");
});

test("every problem says what is wrong, what customers feel and what to try; a simulated one says SIMULATED", () => {
  for (const kind of ["offline", "slow_internet", "mic_quiet", "payment_failed", "upload_stuck", "song_not_delivered"]) {
    const { problems, reason } = assess({ booth: {}, last, details: well, sims: [kind], limits, now });
    assert.equal(problems.length, 1, kind);
    assert.ok(problems[0].customers && problems[0].first && problems[0].fix, kind);
    assert.match(reason, /SIMULATED/, kind);
  }
});

test("simulated, unavailable and unmeasured parts are never green, and nothing is green on a silent iPad", () => {
  const base = { last, details: well, limits, now, webhookAt: null, emailLast: null, payments: "simulated" };
  const by = (o) => Object.fromEntries(diagnostics({ ...base, ...o }).map((c) => [c.name, c.status]));
  const good = by({});
  for (const n of ["Door lock", "Door sensor", "Lights", "Raspberry Pi", "Payments"]) assert.equal(good[n], "simulated", n);
  assert.equal(good["iPad battery and charging"], "unavailable");
  assert.equal(good["Email delivery"], "unknown");
  assert.equal(good["Microphone picking up sound"], "ok");
  assert.ok(!Object.values(by({ details: {} })).slice(2, 8).includes("ok"), "nothing measured, nothing green");
  assert.ok(!Object.values(by({ last: { ...last, created_at: "2026-12-23T11:00:00.000Z" } })).includes("ok"), "old measurements are not green");
  assert.equal(by({ emailLast: { status: "team_only", created_at: last.created_at } })["Email delivery"], "unknown");
});

test("closing the page turns the booth red at once and stops sales; opening it again turns it green", async () => {
  const env = await ctx.fresh();
  const { owner } = await team(env);
  const pad = await ipad(env);
  const buyer = await customer(env);
  const row = async () => (await owner.get("/api/admin/overview")).body.booths.find((b) => b.slug === "sample").health;
  await pad.beat();
  assert.equal((await row()).state, "good");
  await pad.close();
  const red = await row();
  assert.equal(red.state, "down");
  assert.match(red.reason, /closed/);
  assert.equal((await buyer.open()).error, "booth_down");
  assert.equal((await buyer.door()).state, "down");
  await pad.beat({ page: "p2" });
  assert.equal((await row()).state, "good");
  await age(env, "device_checkins", ["created_at"], 61);
  assert.equal((await row()).state, "down", "60 seconds of silence");
});

test("a reload's late goodbye from the old page does not turn the new page red", async () => {
  const env = await ctx.fresh();
  const pad = await ipad(env);
  await pad.beat({ page: "old" });
  await pad.beat({ page: "new" });
  assert.equal((await pad.close("old")).ignored, "another_page_is_open");
  assert.equal((await (await customer(env)).door()).health.state, "up");
});

test("one alert per problem however often anyone looks, and one more when it is fixed", async () => {
  const env = await ctx.fresh();
  const { owner } = await team(env);
  const pad = await ipad(env);
  await pad.beat();
  await pad.close();
  for (let i = 0; i < 3; i++) await owner.get("/api/admin/overview");
  assert.equal(await count(env, "incidents", "state = 'open'"), 1);
  assert.equal(await count(env, "booth_events", "type = 'problem_found'"), 1);
  await pad.beat({ page: "p2" });
  for (let i = 0; i < 2; i++) await owner.get("/api/admin/overview");
  assert.equal(await count(env, "incidents", "state = 'open'"), 0);
  assert.equal(await count(env, "booth_events", "type = 'problem_fixed'"), 1);
});

test("the bar's dashboard and the door agree with headquarters about a simulated outage", async () => {
  const env = await ctx.fresh();
  const { owner, bar } = await team(env);
  await (await ipad(env)).beat();
  await owner.post("/api/demo", { action: "simulate", booth: "sample", kind: "offline" });
  assert.equal((await (await customer(env)).door()).state, "down");
  assert.equal((await bar.get("/api/venue/live")).body.booths[0].status.state, "down");
  assert.equal((await owner.get("/api/admin/overview")).body.online.down, 1);
});

test("a runaway page is slowed down", async () => {
  const env = await ctx.fresh();
  const pad = await ipad(env);
  let r;
  for (let i = 0; i < 61; i++) r = await pad.beat();
  assert.equal(r.error, "slow_down");
});
