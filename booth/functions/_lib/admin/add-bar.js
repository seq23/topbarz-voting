// Add a bar: headquarters makes a new bar and its booth, closed, with sales paused until headquarters opens it.
// Nothing about money is filled in for the owner: the price, the song length and the bar's share are typed every time.
import { week } from "../venue/rules.js";
import { addedAs, findBar, insertBar, slugTaken } from "./db.js";

export const ZONES = [
  ["America/New_York", "Eastern"], ["America/Chicago", "Central"], ["America/Denver", "Mountain"], ["America/Phoenix", "Arizona"],
  ["America/Los_Angeles", "Pacific"], ["America/Anchorage", "Alaska"], ["Pacific/Honolulu", "Hawaii"], ["America/Puerto_Rico", "Atlantic (Puerto Rico)"],
];
// 120 seconds because a longer take would not fit the upload limit (session/rules.js, MAX_WAV_BYTES).
export const LIMITS = { price_cents: [100, 5000], recording_seconds: [30, 120], share_percent: [0, 100] };

const words = (v, max) => {
  const t = typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "";
  return t && t.length <= max ? t : null;
};
const slugOf = (s) => s.normalize("NFKD").toLowerCase().replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
const whole = (v, [min, max]) => Number.isInteger(v) && v >= min && v <= max;
// `field` is the form's own name for the box the refusal is about.
const no = (error, message, field = error) => ({ error, message, field });

export function readBar(body) {
  const name = words(body.name, 60), city = words(body.city, 60), booth_name = words(body.booth_name, 40);
  if (!name) return no("name", "Type the bar's name, in 60 letters or fewer.");
  if (!city) return no("city", "Type the city, in 60 letters or fewer.");
  const state = String(body.state || "").trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(state)) return no("state", "Type the state as two letters, like TX.");
  if (!ZONES.some(([zone]) => zone === body.timezone)) return no("timezone", "Pick the bar's time zone.");
  if (!booth_name || !slugOf(booth_name)) return no("booth_name", "Name the booth with letters or numbers, in 40 or fewer.");
  if (!whole(body.price_cents, LIMITS.price_cents)) return no("price", "Type the price of one visit, from $1 to $50.");
  if (!whole(body.recording_seconds, LIMITS.recording_seconds)) return no("length", "Type the song length in seconds, from 30 to 120.", "recording_seconds");
  const share = typeof body.share_percent === "number" ? body.share_percent : NaN;
  if (!(share >= 0 && share <= 100 && Math.abs(share * 100 - Math.round(share * 100)) < 1e-6)) return no("share", "Type the bar's share as a percent from 0 to 100.", "share_percent");
  const hours = week(body.hours);
  if (!hours?.length) return no("hours", "Give an opening and a closing time for at least one day, and leave both empty for a closed day.");
  return { value: { name, city, state, timezone: body.timezone, booth_name, price_cents: body.price_cents, recording_seconds: body.recording_seconds,
    share_bps: Math.round(share * 100), hours: hours.map((d) => ({ weekday: d.weekday, open: d.open, close: d.close })).sort((a, b) => a.weekday - b.weekday) } };
}

// The same bar sent twice (a double tap, or a retry after a lost answer) makes one bar and is said so; anything else with that name is refused.
async function already(env, value) {
  const old = await findBar(env, value);
  if (!old) return null;
  if ((await addedAs(env, old.booth_id)) === JSON.stringify(value)) return { slug: old.slug, created: false };
  return no("bar_exists", "There is already a bar with that name in that city. Nothing was added. If this is a second place, put the street in the name.", "name");
}

export async function addBar(env, value, { by, now }) {
  const first = await already(env, value);
  if (first) return first;
  const slug = slugOf(value.booth_name);
  // The other tap can land between the two looks, so the name is checked against this same request before it is refused.
  if (await slugTaken(env, slug)) return (await already(env, value)) || no("booth_name_taken", "Another booth already uses that name. Give this one a different name.", "booth_name");
  const key = [value.name, value.city, value.state].map(slugOf).join("-");
  try {
    await insertBar(env, { ...value, venue_id: `venue-${key}`, booth_id: `booth-${key}`, slug, by, at: now.toISOString(), added_as: JSON.stringify(value) });
  } catch (e) {
    // Two taps at once: the other one got there first and the database refused this one whole.
    const second = await already(env, value);
    if (second) return second;
    throw e;
  }
  return { slug, created: true };
}
