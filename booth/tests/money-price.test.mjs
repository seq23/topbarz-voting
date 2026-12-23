import test from "node:test";
import assert from "node:assert/strict";
import { splitSale, formatUsd } from "../functions/_lib/core/money.js";
import { resolvePrice, scheduleActiveAt, withinBounds, localParts } from "../functions/_lib/core/price.js";

const base = { price_cents: 100, venue_share_bps: 5000, share_basis: "gross_sale", fee_payer: "platform", fee_cents: 33 };

test("split: venue + platform + fee always equals the price", () => {
  for (const price of [0, 1, 99, 100, 101, 999, 1000]) {
    for (const bps of [0, 1, 3333, 5000, 9999, 10000]) {
      for (const basis of ["gross_sale", "net_of_fees"]) {
        for (const payer of ["platform", "venue"]) {
          const fee = Math.min(price, 33);
          let r;
          try { r = splitSale({ price_cents: price, venue_share_bps: bps, share_basis: basis, fee_payer: payer, fee_cents: fee }); } catch (e) {
            assert.match(e.message, /^SPLIT_/); continue;
          }
          assert.equal(r.venue_cents + r.platform_cents + r.fee_cents, price);
          assert.ok(r.venue_cents >= 0 && r.platform_cents >= 0);
        }
      }
    }
  }
});

test("split: the known cases", () => {
  assert.deepEqual(splitSale(base), { price_cents: 100, fee_cents: 33, venue_cents: 50, platform_cents: 17 });
  assert.equal(splitSale({ ...base, share_basis: "net_of_fees" }).venue_cents, 33); // 50% of 67, rounded down
  const v = splitSale({ ...base, fee_payer: "venue" });
  assert.equal(v.venue_cents, 17); // 50 - 33
  assert.equal(v.platform_cents, 50);
});

test("split: refuses anything missing or odd, never invents a default", () => {
  for (const [k, bad, code] of [
    ["price_cents", undefined, "SPLIT_BAD_PRICE"], ["price_cents", 1.5, "SPLIT_BAD_PRICE"], ["price_cents", -1, "SPLIT_BAD_PRICE"], ["price_cents", "100", "SPLIT_BAD_PRICE"],
    ["fee_cents", undefined, "SPLIT_BAD_FEE"], ["fee_cents", -1, "SPLIT_BAD_FEE"],
    ["venue_share_bps", undefined, "SPLIT_BAD_SHARE"], ["venue_share_bps", 10001, "SPLIT_BAD_SHARE"], ["venue_share_bps", -1, "SPLIT_BAD_SHARE"], ["venue_share_bps", 50.5, "SPLIT_BAD_SHARE"],
    ["share_basis", undefined, "SPLIT_BAD_BASIS"], ["share_basis", "net", "SPLIT_BAD_BASIS"],
    ["fee_payer", undefined, "SPLIT_BAD_FEE_PAYER"], ["fee_payer", "customer", "SPLIT_BAD_FEE_PAYER"],
  ]) {
    assert.throws(() => splitSale({ ...base, [k]: bad }), new RegExp(code), `${k}=${bad}`);
  }
  assert.throws(() => splitSale({ ...base, fee_cents: 101 }), /SPLIT_FEE_OVER_PRICE/);
});

test("split: a share that would leave the platform negative is refused, not invented", () => {
  assert.throws(() => splitSale({ price_cents: 100, venue_share_bps: 10000, share_basis: "gross_sale", fee_payer: "platform", fee_cents: 33 }), /SPLIT_NEGATIVE_PLATFORM/);
});

test("formatUsd", () => {
  assert.equal(formatUsd(100), "$1.00");
  assert.equal(formatUsd(5), "$0.05");
});

// ── price ──
const sched = (o = {}) => ({ id: "s1", active: 1, days: "Mon,Tue,Wed,Thu,Fri,Sat,Sun", start_local: "17:00", end_local: "19:00", price_cents: 50, ...o });
const TZ = "America/Los_Angeles";
const at = (iso) => new Date(iso);

test("price: base, schedule, promo precedence", () => {
  const now = at("2026-12-23T01:30:00Z"); // Tue 17:30 PST
  assert.deepEqual(resolvePrice({ base_cents: 100, now, timeZone: TZ }), { price_cents: 100, source: "base", ref: null });
  assert.equal(resolvePrice({ base_cents: 100, schedules: [sched()], now, timeZone: TZ }).source, "schedule");
  const promo = { code: "X", active: 1, price_cents: 0, test_mode_only: 1 };
  assert.equal(resolvePrice({ base_cents: 100, schedules: [sched()], promo, now, timeZone: TZ, testMode: true }).source, "promo");
});

test("price: no base price is an error, never a default", () => {
  assert.throws(() => resolvePrice({ base_cents: undefined, now: new Date(), timeZone: TZ }), /PRICE_NO_BASE/);
  assert.throws(() => resolvePrice({ base_cents: -1, now: new Date(), timeZone: TZ }), /PRICE_NO_BASE/);
});

test("price: a test-only promo is refused outside test mode; inactive promo refused", () => {
  const promo = { code: "X", active: 1, price_cents: 0, test_mode_only: 1 };
  assert.throws(() => resolvePrice({ base_cents: 100, promo, now: new Date(), timeZone: TZ, testMode: false }), /PROMO_TEST_ONLY/);
  assert.throws(() => resolvePrice({ base_cents: 100, promo: { ...promo, active: 0 }, now: new Date(), timeZone: TZ, testMode: true }), /PROMO_INACTIVE/);
  assert.throws(() => resolvePrice({ base_cents: 100, promo: { ...promo, price_cents: -5 }, now: new Date(), timeZone: TZ, testMode: true }), /PROMO_BAD_PRICE/);
});

test("price: window start is inclusive, end exclusive, in the venue's own time", () => {
  const s = sched();
  assert.equal(scheduleActiveAt(s, at("2026-12-23T01:00:00Z"), TZ), true);  // 17:00 PST
  assert.equal(scheduleActiveAt(s, at("2026-12-23T00:59:00Z"), TZ), false); // 16:59
  assert.equal(scheduleActiveAt(s, at("2026-12-23T02:59:00Z"), TZ), true);  // 18:59
  assert.equal(scheduleActiveAt(s, at("2026-12-23T03:00:00Z"), TZ), false); // 19:00
  assert.equal(scheduleActiveAt(sched({ active: 0 }), at("2026-12-23T01:30:00Z"), TZ), false);
  assert.equal(scheduleActiveAt(sched({ start_local: "17:00", end_local: "17:00" }), at("2026-12-23T01:30:00Z"), TZ), false);
});

test("price: a window across midnight belongs to the day it started on", () => {
  const s = sched({ days: "Fri", start_local: "22:00", end_local: "02:00" });
  assert.equal(scheduleActiveAt(s, at("2026-12-26T06:00:00Z"), TZ), true);  // Fri 22:00 PST
  assert.equal(scheduleActiveAt(s, at("2026-12-26T09:00:00Z"), TZ), true);  // Sat 01:00 PST, started Friday
  assert.equal(scheduleActiveAt(s, at("2026-12-26T11:00:00Z"), TZ), false); // Sat 03:00
  assert.equal(scheduleActiveAt(s, at("2026-12-27T09:00:00Z"), TZ), false); // Sun 01:00, Saturday never started one
});

test("price: daylight saving follows the zone (summer 17:30 PDT is 00:30Z)", () => {
  assert.equal(scheduleActiveAt(sched(), at("2026-07-15T00:30:00Z"), TZ), true);
  assert.equal(scheduleActiveAt(sched(), at("2026-07-15T01:30:00Z"), TZ), true);  // 18:30 PDT
  assert.equal(scheduleActiveAt(sched(), at("2026-07-15T02:30:00Z"), TZ), false); // 19:30 PDT
  assert.deepEqual(localParts(at("2026-07-15T00:30:00Z"), TZ), { day: 2, minutes: 17 * 60 + 30 });
  assert.throws(() => scheduleActiveAt(sched({ start_local: "25:00" }), new Date(), TZ), /PRICE_BAD_TIME/);
});

test("price: two open windows, the lowest price wins, ties by id", () => {
  const now = at("2026-12-23T01:30:00Z");
  const r = resolvePrice({ base_cents: 100, schedules: [sched({ id: "b", price_cents: 40 }), sched({ id: "a", price_cents: 40 }), sched({ id: "c", price_cents: 70 })], now, timeZone: TZ });
  assert.deepEqual(r, { price_cents: 40, source: "schedule", ref: "a" });
});

test("price: bounds are inclusive and integer only", () => {
  const v = { min_price_cents: 50, max_price_cents: 1000 };
  assert.equal(withinBounds(50, v), true);
  assert.equal(withinBounds(1000, v), true);
  assert.equal(withinBounds(49, v), false);
  assert.equal(withinBounds(1001, v), false);
  assert.equal(withinBounds(99.5, v), false);
});
