// The clock notices a dead booth with nobody looking: one alert, one all-clear, sales stopped, and its own silence shows.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { age, count, customer, sharedEnv } from "./journey.mjs";
import { ipad, team } from "./admin-kit.mjs";
import { send } from "./helpers.mjs";
import { sendDue } from "../functions/_lib/health/alerts.js";
import { queueDown } from "../functions/_lib/health/db.js";

const ctx = await sharedEnv();
after(() => ctx.dispose());

const TOKEN = "test-clock-token-not-real-0123456789abcdef";
let env, mail, mails = [], mailStatus = 200, staff, pad;

test.beforeEach(async () => {
  mails = []; mailStatus = 200;
  mail = http.createServer((req, res) => { let b = ""; req.on("data", (d) => { b += d; }); req.on("end", () => { if (mailStatus === 200) mails.push(JSON.parse(b)); res.writeHead(mailStatus); res.end("{}"); }); });
  await new Promise((r) => mail.listen(0, "127.0.0.1", r));
  env = await ctx.fresh({ BOOTH_CLOCK_TOKEN: TOKEN, RESEND_API_KEY: "k", BOOTH_EMAIL_FROM: "booth@example.invalid", BOOTH_EMAIL_ALLOW: "hq_owner@booth.invalid", BOOTH_RESEND_ENDPOINT: `http://127.0.0.1:${mail.address().port}` });
  staff = await team(env);
  pad = await ipad(env);
  await pad.beat();
  await hours(); // open round the clock, so an outage here is always worth an email
});
// The page was closed and is still closed two minutes later: only then is the booth down.
const left = async () => { await pad.close(); await age(env, "device_checkins", ["created_at"], 130); };
// No days = this bar never set any hours.
const hours = (days = [0, 1, 2, 3, 4, 5, 6], open = "00:00", close = "00:00") => env.DB.batch([
  env.DB.prepare("DELETE FROM venue_hours WHERE venue_id = 'venue-sample-bar'"),
  ...days.map((d) => env.DB.prepare("INSERT INTO venue_hours (venue_id, weekday, open_time, close_time, updated_at) VALUES ('venue-sample-bar', ?1, ?2, ?3, '2026-01-01T00:00:00.000Z')").bind(d, open, close)),
]);
// A weekday three days out is closed now in every time zone.
const closedToday = () => hours([(new Date().getUTCDay() + 3) % 7], "09:00", "10:00");
const hoursLater = (table, columns, n) => age(env, table, columns, n * 3600);
test.afterEach(() => { mail.close(); });

const tick = (e = env, token = TOKEN) => send(e, { method: "POST", path: "/api/clock/tick", headers: token ? { authorization: `Bearer ${token}` } : {} });
const clock = async () => (await staff.owner.get("/api/admin/overview")).body.clock;
const subjects = () => mails.map((m) => m.subject);

test("with nobody looking: one down alert, sales refused, then one all-clear and sales back", async () => {
  assert.equal((await tick()).status, 200);
  assert.deepEqual(subjects(), [], "a good booth sends nothing");
  await left();
  await tick();
  await tick();
  assert.equal(await count(env, "booth_outages", "closed_at IS NULL"), 1);
  assert.equal(subjects().length, 1);
  assert.match(subjects()[0], /^TEST: Booth is down: /);
  assert.equal((await (await customer(env)).open()).error, "booth_down");
  await pad.beat({ page: "p2" });
  await tick();
  await tick();
  await staff.owner.get("/api/admin/overview");
  assert.equal(subjects().length, 2, "exactly two emails");
  assert.match(subjects()[1], /^TEST: Booth is back: /);
  assert.equal(await count(env, "booth_outages", "closed_at IS NULL"), 0);
  assert.notEqual((await (await customer(env)).open()).error, "booth_down");
});

test("headquarters owners and support and this bar's own people are told; viewers and other bars are not", async () => {
  const other = await env.DB.prepare("SELECT id FROM venues WHERE id != 'venue-sample-bar' LIMIT 1").first();
  assert.ok(other, "the seed has a second venue");
  await env.DB.prepare("INSERT INTO accounts (id, email, name, role, venue_id, pw_hash, pw_salt, pw_iterations, active, created_at) VALUES ('elsewhere', 'elsewhere@booth.invalid', 'elsewhere', 'venue_owner', ?1, 'x', 'x', 1, 1, '2026-01-01T00:00:00.000Z')").bind(other.id).run();
  await left();
  await tick();
  const told = (await env.DB.prepare("SELECT a.role, a.venue_id FROM alert_emails e JOIN accounts a ON a.id = e.account_id WHERE e.kind = 'down'").all()).results;
  const due = await count(env, "accounts", "active = 1 AND (role IN ('hq_owner','hq_support') OR (venue_id = 'venue-sample-bar' AND role IN ('venue_owner','venue_manager')))");
  assert.equal(told.length, due);
  assert.ok(told.every((t) => t.role !== "hq_viewer" && (t.venue_id === null || t.venue_id === "venue-sample-bar")));
  const detail = (await staff.viewer.get("/api/admin/booth?slug=sample")).body;
  assert.ok(detail.alerts.length === due && detail.alerts.every((a) => a.name === null), "a viewer sees roles, never names");
  assert.ok(!JSON.stringify(detail.alerts).includes("@"), "no addresses");
  assert.ok((await staff.owner.get("/api/admin/booth?slug=sample")).body.alerts.some((a) => a.status === "team_only"), "not on the allow list: shown as not really sent");
});

test("a send that fails is shown as failed, tried again by the clock, and goes out once", async () => {
  mailStatus = 500;
  await left();
  await tick();
  const failed = (await staff.owner.get("/api/admin/booth?slug=sample")).body.alerts.find((a) => a.name === "hq_owner");
  assert.deepEqual([failed.status, failed.retry], ["failed", true]);
  mailStatus = 200;
  await tick();
  await tick();
  assert.equal(subjects().length, 1);
  assert.equal((await staff.owner.get("/api/admin/booth?slug=sample")).body.alerts.find((a) => a.name === "hq_owner").status, "accepted");
});

test("two runs at the same moment open one outage and send one email", async () => {
  await left();
  await Promise.all([tick(), tick(), staff.owner.get("/api/admin/overview")]);
  assert.equal(await count(env, "booth_outages"), 1);
  assert.equal(subjects().length, 1);
});

test("two runs that both read the same waiting alert send it once", async () => {
  mailStatus = 500;
  await left();
  await tick();
  mailStatus = 200;
  await Promise.all([sendDue(env), sendDue(env)]); // both read the list before either has claimed a row
  assert.equal(subjects().length, 1);
});

test("only the clock's token opens the clock route", async () => {
  assert.equal((await tick(env, null)).body.stop, "BOOTH_CLOCK_REFUSED");
  assert.equal((await tick(env, `${TOKEN}x`)).status, 403);
  assert.equal((await staff.owner.post("/api/clock/tick")).status, 403, "a signed-in owner is not the clock");
  for (const token of [undefined, "short"]) {
    const res = await tick({ ...env, BOOTH_CLOCK_TOKEN: token }, token || TOKEN);
    assert.deepEqual([res.status, res.body.stop], [503, "BOOTH_CLOCK_UNCONFIGURED"]);
  }
  assert.equal(await count(env, "meta", "key = 'clock_last'"), 0, "a refused call records no run");
});

test("the admin page says when the clock last ran, and says so when it never did or has stopped", async () => {
  assert.deepEqual([(await clock()).never, (await clock()).stale], [true, true]);
  await tick();
  const ran = await clock();
  assert.deepEqual([ran.never, ran.stale, ran.ok], [false, false, true]);
  const old = new Date(Date.now() - 12 * 60000).toISOString();
  await env.DB.prepare("UPDATE meta SET value = ?1 WHERE key = 'clock_last'").bind(JSON.stringify({ at: old, ok: true, failed: [] })).run();
  assert.equal((await clock()).stale, true);
});

test("a booth that cannot be checked makes the run a failure by name, never a quiet success", async () => {
  await left();
  const broken = { ...env, DB: { prepare: (sql) => { if (sql.includes("booth_outages (id")) throw new Error("storage is down"); return env.DB.prepare(sql); }, batch: (s) => env.DB.batch(s) } };
  const res = await tick(broken);
  assert.equal(res.status, 500);
  assert.deepEqual([res.body.ok, res.body.failed], [false, ["sample"]]);
  const seen = await clock();
  assert.deepEqual([seen.ok, seen.failed], [false, ["sample"]]);
});

test("a page closed by hand at a bar with no hours emails nobody until it has stayed closed a whole day", async () => {
  await hours([]);
  await left();
  await tick();
  assert.equal(await count(env, "booth_outages", "closed_at IS NULL"), 1, "still recorded and still refusing sales");
  await hoursLater("device_checkins", ["created_at"], 23);
  await tick();
  assert.deepEqual(subjects(), []);
  await hoursLater("device_checkins", ["created_at"], 2);
  await tick();
  await tick();
  assert.equal(subjects().length, 1);
  assert.match(subjects()[0], /^TEST: Booth is down: /);
});

test("outside the bar's hours nothing is emailed, and the same outage is reported once when the bar is open", async () => {
  await closedToday();
  await age(env, "device_checkins", ["created_at"], 1200);
  await tick();
  assert.equal(await count(env, "booth_outages"), 1);
  assert.deepEqual(subjects(), []);
  await hours();
  await tick();
  await tick();
  assert.equal(await count(env, "booth_outages"), 1);
  assert.equal(subjects().length, 1);
});

test("a booth that comes back says nothing when nobody was told it was down", async () => {
  await closedToday();
  await left();
  await tick();
  await pad.beat({ page: "p2" });
  await tick();
  assert.equal(await count(env, "booth_outages", "closed_at IS NULL"), 0);
  assert.deepEqual(subjects(), []);
  // Nothing queues "down" for an outage that is already over, however late the caller is.
  const { id } = await env.DB.prepare("SELECT id FROM booth_outages").first();
  assert.equal(await queueDown(env, { id, venue_id: "venue-sample-bar", now: new Date().toISOString() }), false);
  assert.equal(await count(env, "alert_emails"), 0);
});

test("a down email that failed for a whole day is never followed by a lone all-clear", async () => {
  mailStatus = 500;
  await left();
  await tick();
  await hoursLater("alert_emails", ["created_at", "tried_at"], 25);
  mailStatus = 200;
  await pad.beat({ page: "p2" });
  await tick();
  await tick();
  assert.deepEqual(subjects(), []);
});

test("a down email that only goes out after the booth is back says so, with no second email", async () => {
  mailStatus = 500;
  await left();
  await tick();
  await pad.beat({ page: "p2" });
  mailStatus = 200;
  await tick();
  await tick();
  assert.equal(subjects().length, 1);
  assert.match(subjects()[0], /^TEST: Booth was down: /);
  assert.match(mails[0].text, / was down from .+ to .+It is back now\./s);
  assert.doesNotMatch(mails[0].text, /is down|has been down|can be charged/);
});
