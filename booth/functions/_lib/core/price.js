// What a customer is charged right now. Order of precedence: a promo code on the order, then the lowest of the weekly happy hours
// and dated specials open at that moment, then the booth's base price. The base price is required: there is no default price.
// Returns { price_cents, source: 'promo' | 'schedule' | 'base', ref }.
import { localDate, wallToUtc } from "../venue/zone.js";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

// The venue-local weekday and minutes since midnight, from an instant and an IANA zone (daylight saving handled by Intl).
export function localParts(date, timeZone) {
  const fmt = new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const parts = Object.fromEntries(fmt.formatToParts(date).map((p) => [p.type, p.value]));
  const day = DAYS.indexOf(parts.weekday);
  if (day < 0) throw new Error("PRICE_BAD_ZONE");
  return { day, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

const toMinutes = (hhmm) => {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm || "");
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) throw new Error("PRICE_BAD_TIME");
  return Number(m[1]) * 60 + Number(m[2]);
};

// Start inclusive, end exclusive. A window that crosses midnight (22:00 to 02:00) belongs to the day it STARTED on.
export function scheduleActiveAt(schedule, now, timeZone) {
  if (!schedule.active) return false;
  const days = String(schedule.days).split(",").map((d) => d.trim());
  const start = toMinutes(schedule.start_local);
  const end = toMinutes(schedule.end_local);
  const { day, minutes } = localParts(now, timeZone);
  if (start === end) return false;
  if (start < end) return days.includes(DAYS[day]) && minutes >= start && minutes < end;
  if (minutes >= start) return days.includes(DAYS[day]);
  if (minutes < end) return days.includes(DAYS[(day + 6) % 7]);
  return false;
}

// Every time a weekly schedule runs between two instants, as [start, end] instants. Looks back a day, for a window past midnight.
export function scheduleWindows(schedule, from, to, timeZone) {
  const out = [];
  if (!schedule.active) return out;
  const days = String(schedule.days).split(",").map((d) => d.trim());
  const start = toMinutes(schedule.start_local);
  const end = toMinutes(schedule.end_local);
  if (start === end) return out;
  const at = (date, minutes) => wallToUtc({ ...date, hour: Math.floor(minutes / 60), minute: minutes % 60 }, timeZone).getTime();
  for (let add = -1; add <= Math.ceil((to - from) / 86400000) + 1; add += 1) {
    const date = localDate(from, timeZone, add);
    if (!days.includes(DAYS[date.weekday])) continue;
    const a = at(date, start);
    const b = at(localDate(from, timeZone, add + (end < start ? 1 : 0)), end);
    if (b > from.getTime() && a < to.getTime()) out.push([a, b]);
  }
  return out;
}

export const windowsOverlap = (a, b) => a.some(([s, e]) => b.some(([t, f]) => s < f && t < e));
export const specialWindow = (special) => [Date.parse(special.starts_at), Date.parse(special.ends_at)];

export function resolvePrice({ base_cents, schedules = [], specials = [], promo = null, now, timeZone, testMode = false }) {
  if (promo) {
    if (!promo.active) throw new Error("PROMO_INACTIVE");
    if (promo.test_mode_only && !testMode) throw new Error("PROMO_TEST_ONLY");
    if (!Number.isInteger(promo.price_cents) || promo.price_cents < 0) throw new Error("PROMO_BAD_PRICE");
    return { price_cents: promo.price_cents, source: "promo", ref: promo.code };
  }
  const iso = now.toISOString();
  const live = [...schedules.filter((s) => scheduleActiveAt(s, now, timeZone)), ...specials.filter((s) => s.starts_at <= iso && iso < s.ends_at)];
  if (live.length) {
    // More than one window open at once: the lowest price wins, ties by id, so the answer never depends on row order.
    live.sort((a, b) => a.price_cents - b.price_cents || String(a.id).localeCompare(String(b.id)));
    return { price_cents: live[0].price_cents, source: "schedule", ref: live[0].id };
  }
  if (!Number.isInteger(base_cents) || base_cents < 0) throw new Error("PRICE_NO_BASE");
  return { price_cents: base_cents, source: "base", ref: null };
}

// The next moment the price is different from what it is now, and what it becomes; null when nothing ahead changes it.
export function nextPriceChange({ base_cents, schedules = [], specials = [], now, timeZone }) {
  const current = resolvePrice({ base_cents, schedules, specials, now, timeZone }).price_cents;
  const week = new Date(now.getTime() + 8 * 86400000);
  const edges = [...specials.map(specialWindow), ...schedules.flatMap((s) => scheduleWindows(s, now, week, timeZone))].flat();
  for (const t of edges.filter((t) => t > now.getTime()).sort((a, b) => a - b)) {
    const price = resolvePrice({ base_cents, schedules, specials, now: new Date(t), timeZone }).price_cents;
    if (price !== current) return { at: new Date(t).toISOString(), price_cents: price };
  }
  return null;
}

// A venue's allowed range applies to base and schedule prices that a person sets (promo test prices are exempt by design).
export function withinBounds(price_cents, venue) {
  return Number.isInteger(price_cents) && price_cents >= venue.min_price_cents && price_cents <= venue.max_price_cents;
}
