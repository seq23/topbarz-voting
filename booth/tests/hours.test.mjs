// Opening hours: what counts as open, when a dead booth is worth an email, and who may set them.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { count, sharedEnv } from "./journey.mjs";
import { team } from "./admin-kit.mjs";
import { openState, worthTelling } from "../functions/_lib/health/hours.js";

const ctx = await sharedEnv();
after(() => ctx.dispose());

const NY = "America/New_York";
const row = (weekday, open_time, close_time) => ({ weekday, open_time, close_time });
// 2026-01-09 is a Friday; New York is UTC-5 then.
const friday = (hhmm) => new Date(`2026-01-09T${hhmm}:00-05:00`);
const saturday = (hhmm) => new Date(`2026-01-10T${hhmm}:00-05:00`);

test("a night that runs past midnight is open until it closes, and closed the next afternoon", () => {
  const rows = [row(5, "17:00", "02:00")];
  assert.equal(openState(rows, NY, friday("16:59")).open, false);
  assert.equal(openState(rows, NY, friday("17:00")).open, true);
  assert.deepEqual(openState(rows, NY, saturday("01:59")), { open: true, since: 539, toClose: 1 });
  assert.equal(openState(rows, NY, saturday("02:00")).open, false);
  assert.equal(openState(rows, NY, saturday("17:30")).open, false);
  assert.equal(openState([], NY, friday("20:00")), null, "no hours is not the same as closed");
});

test("the bar opens by its own clock on both sides of a clock change", () => {
  const rows = [row(0, "17:00", "23:00")];
  assert.equal(openState(rows, NY, new Date("2026-03-01T22:30:00Z")).since, 30, "17:30 standard time");
  assert.equal(openState(rows, NY, new Date("2026-03-08T21:30:00Z")).since, 30, "17:30 daylight time");
});

test("a dead booth is worth an email only while the bar is open and not while it is closing up", () => {
  const rows = [row(5, "17:00", "02:00")];
  const tell = (now, closedByHand = false, list = rows, lastAt = null) => worthTelling({ rows: list, timeZone: NY, closedByHand, lastAt, now });
  assert.equal(tell(friday("16:00")), false, "not open yet");
  assert.equal(tell(friday("17:14")), false, "the iPad has 15 minutes to start");
  assert.equal(tell(friday("17:15")), true);
  assert.equal(tell(saturday("00:59"), true), true, "closed by hand with more than an hour to go");
  assert.equal(tell(saturday("01:00"), true), false, "closed by hand in the last hour: the night ending");
  assert.equal(tell(saturday("01:00")), true, "a booth that just stopped answering is still reported");
  assert.equal(tell(friday("20:00"), false, []), true, "no hours: a silent booth is reported");
  const day = 24 * 3600000, now = friday("20:00");
  assert.equal(tell(now, true, [], new Date(now - day + 60000).toISOString()), false);
  assert.equal(tell(now, true, [], new Date(now - day).toISOString()), true, "closed by hand for a whole day was forgotten");
});

test("headquarters support sets a week of hours; a viewer, the bar and a broken week change nothing", async () => {
  const env = await ctx.fresh();
  const { support, viewer, bar } = await team(env);
  const save = (who, hours) => who.post("/api/admin/location", { booth: "sample", hours });
  const saved = async () => (await support.get("/api/admin/locations")).body.locations.find((l) => l.slug === "sample").hours;
  const good = [{ weekday: 5, open: "17:00", close: "02:00" }, { weekday: 6, open: "12:00", close: "02:00" }, { weekday: 0, open: "", close: "" }];
  assert.equal((await save(viewer, good)).status, 403);
  assert.equal((await save(bar, good)).status, 403);
  assert.equal((await save(support, good)).status, 200);
  assert.deepEqual(await saved(), [{ weekday: 5, open: "17:00", close: "02:00" }, { weekday: 6, open: "12:00", close: "02:00" }]);
  const bad = [
    [{ weekday: 1, open: "17:00", close: "" }], [{ weekday: 7, open: "17:00", close: "02:00" }], [{ weekday: 1, open: "24:00", close: "02:00" }],
    [{ weekday: 1, open: "17:00", close: "02:00" }, { weekday: 1, open: "18:00", close: "02:00" }], "always",
  ];
  for (const hours of bad) assert.equal((await save(support, hours)).body.error, "bad_hours", JSON.stringify(hours));
  assert.equal((await saved()).length, 2, "a refused week leaves the saved one alone");
  assert.equal(await count(env, "venue_hours", "venue_id != 'venue-sample-bar'"), 0);
  assert.equal((await save(support, [])).status, 200);
  assert.deepEqual(await saved(), []);
});
