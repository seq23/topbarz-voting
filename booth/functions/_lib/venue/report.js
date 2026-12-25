// Puts the dashboard's one answer together, and the words of the live feed.
import { nextPriceChange, resolvePrice } from "../core/price.js";
import { requireIntSetting } from "../core/settings.js";
import { doorShut } from "../door/line.js";
import { lineView } from "../door/skip.js";
import { hoursOf, simsAt } from "../health/db.js";
import { reachability } from "../health/rules.js";
import * as db from "./db.js";
import { localHour, periodStarts } from "./zone.js";
import { settleMissing } from "../money/settle.js";
import { readAccent } from "./look.js";

const usd = (c) => `$${(c / 100).toFixed(2)}`;
const firstName = (name) => String(name || "").trim().split(/\s+/)[0] || "Someone";

export function feedLine(row) {
  if (row.type === "song") return `${firstName(row.name)} finished a song`;
  if (row.type === "entry") return `New contest entry${row.label ? `: ${row.label}` : ""}`;
  if (row.kind === "brand") return `${firstName(row.name)} started a session. Sponsored by ${row.label || "a brand"}`;
  if (row.kind === "freetest") return `${firstName(row.name)} started a free test session`;
  // What the card was charged, and what has gone back said apart: a part refund never rewrites the price the guest paid.
  const back = Number(row.back) || 0;
  return `${firstName(row.name)} paid ${usd(row.cents + back)}${back > 0 ? `, ${usd(back)} given back` : ""}`;
}

export function busiestHours(rows, timeZone) {
  const hours = Array(24).fill(0);
  for (const r of rows) hours[localHour(new Date(`${r.hour}:00:00.000Z`), timeZone)] += Number(r.n);
  return hours;
}

const SHUT = { closed: "Not selling: closed by your opening hours. The iPad is checking in.", no_beats: "Not selling: no beats are switched on. The iPad is checking in." };

// Never "good" for a booth nobody has heard from. The same rule as the door's: a closing page or silence is Down.
// shut is doorShut()'s answer, so the owner's page never says Open while the door says closed.
export function boothStatus({ paused, last, sims = [], limitSeconds, now, shut = null }) {
  const reach = reachability({ last, sims, limitSeconds, now });
  if (reach.state === "down") return { state: "down", text: { closed: "Down: the booth page was closed", silent: "Down: the booth stopped checking in" }[reach.why] || `Down: ${reach.reason}` };
  if (paused) return { state: "paused", text: "Sales are paused" };
  if (reach.state === "unknown") return { state: "unknown", text: "Not checked in yet" };
  if (SHUT[shut]) return { state: "shut", text: SHUT[shut] };
  if (reach.why === "quiet") return { state: "up", text: "Selling, but the iPad has been quiet for a few minutes" };
  return { state: "up", text: "Open and checking in" };
}

async function boothView(env, s, booth, venue, now) {
  const iso = now.toISOString();
  const [base, schedules, specials, last, limitSeconds, sims, shut] = await Promise.all([
    db.basePrice(env, s, booth.id, iso), db.schedules(env, s, booth.id), db.specials(env, s, booth.id, iso), db.lastCheckin(env, s, booth.id),
    requireIntSetting(env, "health_down_after_seconds", { booth_id: booth.id, venue_id: booth.venue_id }),
    simsAt(env, booth.id), doorShut(env, booth, now),
  ]);
  const prices = { base_cents: base?.price_cents, schedules, specials, now, timeZone: venue.timezone };
  const price = resolvePrice(prices);
  return {
    line: await lineView(env, booth.slug, { now }),
    slug: booth.slug, name: booth.name, paused: booth.sales_paused === 1, status: boothStatus({ paused: booth.sales_paused === 1, last, sims, limitSeconds, now, shut }),
    price_cents: price.price_cents, base_cents: base.price_cents, schedule_now: price.source === "schedule" ? price.ref : null, next_change: nextPriceChange(prices),
    specials: specials.map(({ id, name, price_cents, starts_at, ends_at }) => ({ id, name, price_cents, starts_at, ends_at })),
    schedules: schedules.map(({ id, name, days, start_local, end_local, price_cents }) => ({ id, name, days, start: start_local, end: end_local, price_cents })),
  };
}

export async function liveReport(env, s, sample, now = new Date()) {
  await settleMissing(env);
  const venue = await db.venueRow(env, s);
  if (!venue) return null;
  const from = periodStarts(now, venue.timezone);
  const monthAgo = new Date(now.getTime() - 30 * 86400000).toISOString();
  const [today, week, month, sponsors, hourRows, feed, song, boothRows, contest, promos] = await Promise.all([
    db.salesSince(env, s, sample, from.today), db.salesSince(env, s, sample, from.week), db.salesSince(env, s, sample, from.month),
    db.sponsorSince(env, s, sample, from.month), db.salesByUtcHour(env, s, sample, monthAgo), db.feedRows(env, s, sample, 20), db.topSong(env, s, sample),
    db.booths(env, s), db.latestContest(env, s, sample), db.promos(env, s, now.toISOString()),
  ]);
  return {
    now: now.toISOString(), view: sample ? "sample" : "live",
    promos: promos.map((p) => ({ ...p, used: Number(p.used), ended: !!p.ends_at && p.ends_at <= now.toISOString() })),
    open_hours: (await hoursOf(env, venue.id)).rows,
    look: await db.lookRow(env, venue.id).then((l) => ({ accent: l?.accent_color || null, accent_used: Boolean(readAccent(l?.accent_color)), has_logo: Boolean(l?.logo_key) })),
    venue: { name: venue.name, timezone: venue.timezone, share_bps: venue.venue_share_bps, min_price_cents: venue.min_price_cents, max_price_cents: venue.max_price_cents },
    totals: { today, week, month }, sponsors, hours: busiestHours(hourRows, venue.timezone),
    feed: feed.map((r) => ({ type: r.type, text: feedLine(r), at: r.at })),
    top_song: song ? { title: song.title || "Untitled", name: firstName(song.name), votes: song.votes, take: song.take } : null,
    booths: await Promise.all(boothRows.map((b) => boothView(env, s, b, venue, now))),
    contest: contest ? { ...contest, status: contest.status === "live" && contest.ends_at && contest.ends_at <= now.toISOString() ? "ended" : contest.status } : null,
  };
}
