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

// [{ weekday, open, close }] (0 = Sunday) for the days the bar opens, or null if any of it is not a time. Both boxes empty = closed that day.
export function week(hours) {
  if (!Array.isArray(hours) || hours.length > 7) return null;
  const days = hours.filter((d) => d && (d.open || d.close));
  const fine = days.every((d) => Number.isInteger(d.weekday) && d.weekday >= 0 && d.weekday <= 6 && TIME.test(d.open) && TIME.test(d.close));
  return fine && new Set(days.map((d) => d.weekday)).size === days.length ? days : null;
}

const YEAR_MS = 366 * 86400000;
export const MAX_SPECIALS = 10;
export const MAX_PROMOS = 20;
const SPECIAL_MS = 31 * 86400000;

export function readSpecial(body, venue, now) {
  const name = cleanText(body.name);
  if (!name || name.length > 40) return bad("name", "Name it, in 40 letters or fewer.");
  const starts = parseWall(body.starts, venue.timezone), ends = parseWall(body.ends, venue.timezone);
  if (!starts || !ends) return bad("time", "Pick the day and time it starts and ends.");
  if (ends <= starts) return bad("time", "It has to end after it starts.");
  if (ends <= now) return bad("time", "That end time has already passed.");
  if (ends - starts > SPECIAL_MS) return bad("time", "A special can run for 31 days at most.");
  if (starts - now > YEAR_MS) return bad("time", "Pick a start within a year.");
  const price = readPrice(body.price_cents, venue);
  if (price.error) return price;
  return { value: { name, starts_at: starts.toISOString(), ends_at: ends.toISOString(), price_cents: price.value } };
}

export function readPromo(body, venue, now) {
  const code = String(body.code || "").trim().toUpperCase();
  if (!/^[A-Z0-9_-]{3,30}$/.test(code)) return bad("code", "Use 3 to 30 letters, numbers, dashes or underscores, with no spaces.");
  const price = readPrice(body.price_cents, venue);
  if (price.error) return price;
  const max_uses = body.max_uses === undefined || body.max_uses === null || body.max_uses === "" ? null : Number(body.max_uses);
  if (max_uses !== null && !(Number.isInteger(max_uses) && max_uses >= 1 && max_uses <= 10000)) return bad("max_uses", "The number of uses is a whole number from 1 to 10000, or leave it empty for no limit.");
  let ends_at = null;
  if (body.ends) {
    const ends = parseWall(body.ends, venue.timezone);
    if (!ends) return bad("ends", "Pick the day and time the code ends, or leave it empty.");
    if (ends <= now) return bad("ends", "That end time has already passed.");
    if (ends - now > YEAR_MS) return bad("ends", "Pick an end within a year.");
    ends_at = ends.toISOString();
  }
  return { value: { code, price_cents: price.value, max_uses, ends_at } };
}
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
