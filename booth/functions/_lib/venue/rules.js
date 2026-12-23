// What a bar may type: pure checks, no SQL. Each returns { value } or { error, message } with words the bar can act on.
import { parseWall } from "./zone.js";

export const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const SLUG = /^[a-z0-9][a-z0-9-]{0,60}$/;
export const ID = /^[A-Za-z0-9_-]{1,80}$/;
export const MAX_SCHEDULES = 10;
export const DEMO_PRIZE = "(Demo prize, not awarded)";
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const usd = (c) => `$${(c / 100).toFixed(2)}`;
const bad = (error, message) => ({ error, message });

export const cleanText = (v) => (typeof v === "string" ? v : "").replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim();

export function readPrice(price_cents, venue) {
  if (!Number.isInteger(price_cents)) return bad("price", "Type a price like 5 or 5.50.");
  if (price_cents < venue.min_price_cents || price_cents > venue.max_price_cents) return bad("price_range", `Pick a price from ${usd(venue.min_price_cents)} to ${usd(venue.max_price_cents)}.`);
  return { value: price_cents };
}

export function readSchedule(body, venue) {
  const name = cleanText(body.name);
  if (!name || name.length > 40) return bad("name", "Name it, in 40 letters or fewer.");
  const days = Array.isArray(body.days) ? DAYS.filter((d) => body.days.includes(d)) : [];
  if (!days.length) return bad("days", "Pick at least one day.");
  if (!TIME.test(body.start || "") || !TIME.test(body.end || "")) return bad("time", "Pick a start and an end time.");
  if (body.start === body.end) return bad("time", "The start and the end cannot be the same time.");
  const price = readPrice(body.price_cents, venue);
  if (price.error) return price;
  return { value: { name, days: days.join(","), start: body.start, end: body.end, price_cents: price.value } };
}

const YEAR_MS = 366 * 86400000;
export function readContest(body, { timeZone, now }) {
  if (body.prize_real) return bad("real_prize_refused", "Real prizes are off in test mode.");
  const name = cleanText(body.name);
  if (!name || name.length > 60) return bad("name", "Give the contest a name, in 60 letters or fewer.");
  const prompt = cleanText(body.prompt);
  if (!prompt || prompt.length > 140) return bad("prompt", "Say what to make, in 140 letters or fewer.");
  const prize = cleanText(body.prize);
  if (!prize || prize.length > 80) return bad("prize", "Name the prize, in 80 letters or fewer.");
  const ends = parseWall(body.ends, timeZone);
  if (!ends) return bad("ends", "Pick the day and time it ends.");
  if (ends <= now) return bad("ends", "That end time has already passed.");
  if (ends - now > YEAR_MS) return bad("ends", "Pick an end within a year.");
  return { value: { name, prompt, prize_text: `${prize} ${DEMO_PRIZE}`, ends_at: ends.toISOString() } };
}
