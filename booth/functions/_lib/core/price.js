// What a customer is charged right now. Order of precedence: a promo code on the order, then an active schedule (happy hour),
// then the booth's base price. The base price is required: there is no default price in this app.
// Returns { price_cents, source: 'promo' | 'schedule' | 'base', ref }.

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

export function resolvePrice({ base_cents, schedules = [], promo = null, now, timeZone, testMode = false }) {
  if (promo) {
    if (!promo.active) throw new Error("PROMO_INACTIVE");
    if (promo.test_mode_only && !testMode) throw new Error("PROMO_TEST_ONLY");
    if (!Number.isInteger(promo.price_cents) || promo.price_cents < 0) throw new Error("PROMO_BAD_PRICE");
    return { price_cents: promo.price_cents, source: "promo", ref: promo.code };
  }
  const live = schedules.filter((s) => scheduleActiveAt(s, now, timeZone));
  if (live.length) {
    // More than one window open at once: the lowest price wins, ties by id, so the answer never depends on row order.
    live.sort((a, b) => a.price_cents - b.price_cents || String(a.id).localeCompare(String(b.id)));
    return { price_cents: live[0].price_cents, source: "schedule", ref: live[0].id };
  }
  if (!Number.isInteger(base_cents) || base_cents < 0) throw new Error("PRICE_NO_BASE");
  return { price_cents: base_cents, source: "base", ref: null };
}

// A venue's allowed range applies to base and schedule prices that a person sets (promo test prices are exempt by design).
export function withinBounds(price_cents, venue) {
  return Number.isInteger(price_cents) && price_cents >= venue.min_price_cents && price_cents <= venue.max_price_cents;
}
