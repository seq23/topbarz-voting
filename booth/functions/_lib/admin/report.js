// Puts headquarters' answers together. Health is worked out when someone looks and every five minutes by the clock; either one opens
// and closes incidents and the booth's down alert through the same function (health/alerts.js).
import { readMeta } from "../core/db.js";
import { requireIntSetting } from "../core/settings.js";
import { readWaits } from "./waits.js";
import { lineView } from "../door/skip.js";
import { payBooth } from "../pay/db.js";
import { quote } from "../pay/quote.js";
import { paymentsMode } from "../pay/stripe.js";
import { RETRY_HOURS, sendDue, syncBooth } from "../health/alerts.js";
import * as hdb from "../health/db.js";
import { assess, diagnostics } from "../health/rules.js";
import { busiestHours } from "../venue/report.js";
import * as db from "./db.js";
import { expireCommands } from "../health/db.js";
import { COMMAND_MINUTES } from "./commands.js";
import { settleMissing } from "../money/settle.js";

const parse = (s) => { try { return s ? JSON.parse(s) : null; } catch { return null; } };
const RANK = { down: 0, watch: 1, off: 2, good: 3 };
const sampleHealth = (b) => ({ state: b.sample_health, word: { good: "Good", watch: "Watch", down: "Down", off: "Off" }[b.sample_health], reason: `SAMPLE: ${b.sample_reason}`, online: ["good", "watch"].includes(b.sample_health), problems: [] });

export async function healthOfAll(env, booths, now = new Date()) {
  const stuckBefore = new Date(now.getTime() - 1000 * (await requireIntSetting(env, "upload_stuck_seconds"))).toISOString();
  const [checkins, sims, trouble, open, slow_kbps] = await Promise.all([hdb.newestCheckins(env), hdb.allSims(env), db.songTrouble(env, stuckBefore), hdb.openIncidents(env), requireIntSetting(env, "slow_kbps")]);
  const out = new Map();
  let changed = false;
  for (const b of booths) {
    if (b.sample_health) { out.set(b.id, { health: sampleHealth(b), last: null }); continue; }
    const last = checkins.find((c) => c.booth_id === b.id) || null;
    const t = trouble.find((x) => x.booth_id === b.id);
    const input = {
      booth: b, last, details: parse(last?.details), sims: sims.filter((s) => s.booth_id === b.id).map((s) => s.kind), stuckUploads: Number(t?.stuck || 0), undelivered: Number(t?.undelivered || 0),
      limits: { slow_kbps, down_after_seconds: await requireIntSetting(env, "health_down_after_seconds", { booth_id: b.id, venue_id: b.venue_id }) }, now,
    };
    const health = assess(input);
    if (await syncBooth(env, b, health.problems, open.filter((i) => i.booth_id === b.id), now)) changed = true;
    out.set(b.id, { health, last, input });
  }
  if (changed) await sendDue(env, now);
  return out;
}

// The clock runs every five minutes, so eleven minutes of silence means two runs were missed.
const CLOCK_STALE_MINUTES = 11;
export async function clockState(env, now) {
  const run = parse(await readMeta(env, "clock_last"));
  if (!run) return { never: true, stale: true, ok: false, last_at: null, failed: [] };
  return { never: false, stale: now.getTime() - Date.parse(run.at) > CLOCK_STALE_MINUTES * 60000, ok: run.ok === true, last_at: run.at, failed: run.failed || [] };
}

const ZERO = { sessions: 0, revenue_cents: 0, keeps_cents: 0, fee_cents: 0 };
const add = (rows) => rows.reduce((t, r) => ({ sessions: t.sessions + Number(r.sessions), revenue_cents: t.revenue_cents + Number(r.revenue_cents), keeps_cents: t.keeps_cents + Number(r.keeps_cents), fee_cents: t.fee_cents + Number(r.fee_cents) }), ZERO);

export async function overview(env, { sample, when, now }) {
  await settleMissing(env);
  const booths = await db.booths(env, sample);
  const [cur, prev, sponsor, lastSessions, contests, health] = await Promise.all([
    db.salesByBooth(env, sample, when.from, when.to), when.prev_from ? db.salesByBooth(env, sample, when.prev_from, when.prev_to) : null, db.sponsorship(env, sample, when.from, when.to),
    db.lastSessions(env, sample), db.liveNow(env, sample, now.toISOString()), healthOfAll(env, booths, now),
  ]);
  const rows = booths.map((b) => {
    const mine = cur.find((r) => r.booth_id === b.id) || ZERO;
    const before = prev ? prev.find((r) => r.booth_id === b.id) || ZERO : null;
    const h = health.get(b.id);
    const contest = contests.find((c) => c.venue_id === b.venue_id || c.venue_id === null);
    return {
      slug: b.slug, name: b.name, venue: b.venue_name, city: `${b.city}, ${b.state}`, made_up: Boolean(b.sample_health), health: { state: h.health.state, word: h.health.word, reason: h.health.reason },
      revenue_cents: Number(mine.revenue_cents), sessions: Number(mine.sessions), prev_revenue_cents: before ? Number(before.revenue_cents) : null,
      last_session_at: lastSessions.find((r) => r.booth_id === b.id)?.at || null, last_checkin_at: h.last?.created_at || null, live_now: contest ? contest.name : null,
    };
  });
  rows.sort((a, b) => b.revenue_cents - a.revenue_cents || b.sessions - a.sessions || a.name.localeCompare(b.name));
  const attention = booths.flatMap((b) => health.get(b.id).health.problems.map((p) => ({ booth: b.slug, booth_name: b.name, level: p.level, kind: p.kind, what: p.what, customers: p.customers, first: p.first, fix: p.fix })))
    .concat(booths.filter((b) => b.sample_health === "down" || b.sample_health === "watch").map((b) => ({ booth: b.slug, booth_name: b.name, level: b.sample_health, kind: "sample", what: `SAMPLE: ${b.sample_reason}`, customers: "", first: "", fix: null })))
    .sort((a, b) => RANK[a.level] - RANK[b.level]);
  const top = rows[0] && rows[0].revenue_cents > 0 ? rows[0] : null;
  const states = booths.map((b) => health.get(b.id).health);
  return {
    now: now.toISOString(), view: sample ? "sample" : "live", period: when, clock: await clockState(env, now),
    totals: add(cur), before: prev ? add(prev) : null, sponsorship_cents: sponsor,
    top_booth: top ? { slug: top.slug, name: top.name, city: top.city, revenue_cents: top.revenue_cents } : null,
    online: { up: states.filter((h) => h.online).length, of: booths.length, down: states.filter((h) => h.state === "down").length }, attention, booths: rows,
  };
}

export async function runDiagnostics(env, booth, now) {
  const all = await healthOfAll(env, [booth], now);
  const { health, input } = all.get(booth.id);
  if (!input) return { health, checks: [] };
  const [webhookAt, emailLast] = await Promise.all([db.lastWebhook(env), db.lastEmail(env)]);
  return { health, checks: diagnostics({ ...input, webhookAt, emailLast, payments: paymentsMode(env) }) };
}

const canSeeContacts = (role) => role === "hq_owner" || role === "hq_support";
const RETRYABLE = ["pending", "failed", "cap", "unconfigured"];

export async function boothDetail(env, booth, { sample, when, role, now, visit = null }) {
  await settleMissing(env);
  const iso = now.toISOString();
  await expireCommands(env, booth.id, new Date(now.getTime() - COMMAND_MINUTES * 60000).toISOString(), iso);
  const { health, checks } = await runDiagnostics(env, booth, now);
  const real = booth.sample_health ? null : await payBooth(env, booth.slug);
  const [sales, hours, contests, commands, run, activity, visits, sims, alerts] = await Promise.all([
    db.salesByBooth(env, sample, when.from, when.to), db.salesByUtcHour(env, sample, booth.id, new Date(now.getTime() - 30 * 86400000).toISOString()), db.liveNow(env, sample, iso),
    hdb.recentCommands(env, booth.id), hdb.lastRun(env, booth.id), db.activity(env, booth.id, booth.slug, sample), db.visits(env, booth.id, sample), hdb.simsAt(env, booth.id), hdb.boothAlerts(env, booth.id),
  ]);
  const mine = sales.find((r) => r.booth_id === booth.id) || ZERO;
  return {
    // Look-only accounts see how long the line is, never who is in it.
    line: sample ? null : await lineView(env, booth.slug, { now, names: canSeeContacts(role) }),
    waits: await readWaits(env, booth),
    now: iso, booth: { slug: booth.slug, name: booth.name, venue: booth.venue_name, city: `${booth.city}, ${booth.state}`, timezone: booth.timezone, made_up: Boolean(booth.sample_health), paused: booth.sales_paused === 1 },
    health, checks, sims, commands, last_run: run ? { at: run.created_at, results: parse(run.results) } : null,
    // Ids the iPad's last check-in named. Only this booth's own unfinished recordings are listed, whatever it claims.
    kept: await db.keptTakes(env, booth.id, parse((await hdb.newestCheckins(env)).find((c) => c.booth_id === booth.id)?.details)?.kept),
    clock: await clockState(env, now), alerts: alerts.map((a) => ({ kind: a.kind, status: a.status, at: a.created_at, role: a.role, name: canSeeContacts(role) ? a.name : null, retry: RETRYABLE.includes(a.status) && now.getTime() - Date.parse(a.created_at) < RETRY_HOURS * 3600000 })),
    revenue_cents: Number(mine.revenue_cents), sessions: Number(mine.sessions), hours: busiestHours(hours, booth.timezone),
    price_cents: real ? (await quote(env, real, now)).price_cents : null, live_now: contests.find((c) => c.venue_id === booth.venue_id || c.venue_id === null)?.name || null,
    activity: activity.map((a) => ({ ...a, detail: parse(a.detail) })),
    visit: visit ? (await db.activity(env, booth.id, booth.slug, sample, visit)).reverse().map((a) => ({ ...a, detail: parse(a.detail) })) : null,
    // A viewer looks at money and health, never at who the customer is or the code that opens the door.
    visits: visits.map((v) => ({ ...v, email: canSeeContacts(role) ? v.email : null, code: canSeeContacts(role) ? v.code : null, uploaded: v.take ? v.uploaded === 1 : null })),
  };
}

export async function locationList(env, { sample, role }) {
  await settleMissing(env);
  const [rows, contacts, repairs, hours] = await Promise.all([db.locations(env, sample), db.contacts(env), db.repairs(env), db.venueHours(env)]);
  return rows.map((v) => {
    const people = contacts.filter((c) => c.venue_id === v.id);
    const missing = [!people.some((c) => /main/i.test(c.role)) && "a main contact", !people.some((c) => c.after_hours === 1) && "an after-hours contact"].filter(Boolean);
    const { id, is_made_up, owed_cents, ...rest } = v;
    return {
      ...rest, made_up: is_made_up === 1, bank_state: v.bank_state || "not_connected", owed_cents: role === "hq_owner" ? Number(owed_cents) : null, missing,
      contacts: canSeeContacts(role) ? people.map((c) => ({ id: c.id, role: c.role, name: c.name, phone: c.phone, email: c.email, after_hours: c.after_hours === 1 })) : people.map((c) => ({ role: c.role, hidden: true, after_hours: c.after_hours === 1 })),
      repairs: repairs.filter((r) => r.venue_id === id).slice(0, 20).map(({ venue_id, ...r }) => r),
      hours: hours.filter((d) => d.venue_id === id).map((d) => ({ weekday: d.weekday, open: d.open_time, close: d.close_time })),
    };
  });
}
