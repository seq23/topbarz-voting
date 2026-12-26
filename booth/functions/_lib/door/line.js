// The line at one booth, worked out when someone looks (no cron). settleBooth() is called by every door, pay and session route:
//   1. a door that opened and nobody started within door_open_seconds goes back to "unused": the same code works again
//   2. a session past session_max_minutes is closed, so an empty booth never stays "occupied"
//   3. when the booth is free, the first person in line's clock starts (access_code_minutes); a clock that ran out expires the code
// Codes: unused → door_opened → active → used, or expired / refunded / cancelled. There is no state that keeps anyone inside.
// While the booth is broken no clock runs and each paid, unstarted order is made good, once for that outage.
import { recordEvent } from "../core/events.js";
import { sendMail } from "../core/mail.js";
import { requireIntSetting } from "../core/settings.js";
import { sendDue } from "../health/alerts.js";
import { isLive } from "../core/guard.js";
import { saleStop } from "../live/gate.js";
import { closeOutage, hoursOf, openOutage, openOutageOf, simsAt } from "../health/db.js";
import { closesAt } from "../health/hours.js";
import { QUIET_SECONDS, reachability } from "../health/rules.js";
import { newId } from "../core/http.js";
import { firstHoldTaken } from "../pay/db.js";
import { closeStaleHolds } from "../pay/hold.js";
import { venueBeats } from "../session/db.js";
import { abandonSession, brokenTurns, claimTurnEmail, lastCheckin, lastEndedSession, liveCodes, moveCode, noteTurnEmail, pauseWaitingClocks, startTurn, turnEmailFacts } from "./db.js";
import { claimRemedy } from "./remedy.js";

const plus = (iso, seconds) => new Date(Date.parse(iso) + seconds * 1000).toISOString();
export const scopeOf = (booth) => ({ booth_id: booth.id, venue_id: booth.venue_id });

// One "your turn" email per code, and only for someone who had to wait: a person who just paid is looking at the screen.
// The row is written before the send, so two pages looking at once send one. A mail problem never stops the line.
const WAITED_MS = 60_000;
async function tellTurn(env, booth, code, now) {
  if (now.getTime() - Date.parse(code.line_at || code.created_at) <= WAITED_MS) return;
  try {
    const iso = now.toISOString();
    const key = [code.id, code.code, code.line_at].filter(Boolean).join(":"); // a new code, or a guest back in line, is a new turn with its own email
    if (!(await claimTurnEmail(env, { code_id: key, order_id: code.order_id, now: iso }))) return;
    const facts = await turnEmailFacts(env, code.order_id);
    if (!facts?.customer_email) return await noteTurnEmail(env, key, "no_address");
    const by = new Intl.DateTimeFormat("en-US", { timeZone: facts.timezone, hour: "numeric", minute: "2-digit" }).format(new Date(code.expires_at));
    const sent = await sendMail(env, {
      kind: "turn",
      to: facts.customer_email, is_sample: facts.is_sample, now,
      subject: `It is your turn at ${facts.venue_name}`,
      text: `It is your turn in the booth at ${facts.venue_name}. Your door code is ${code.code}. Use it by ${by}.`,
    });
    await noteTurnEmail(env, key, sent.status);
  } catch (e) {
    await recordEvent(env, { venue_id: booth.venue_id, booth_id: booth.id, type: "turn_email_failed", detail: { order_id: code.order_id }, is_sample: 0, now: now.toISOString() }).catch(() => {});
    console.error("TURN_EMAIL_FAILED", String(e?.message || e));
  }
}

// The outage record names the incident, so one outage can make one guest good once however many pages look at it. It is opened
// quietly: who gets an email is decided by the health sweep, which sees the same open record.
const NEXT_STEP = { mic: "On the iPad: Settings, Safari, Microphone, Allow. Then test the mic." };
async function keepOutage(env, booth, health, now) {
  const iso = now.toISOString();
  if (health.state === "up") {
    const open = await openOutageOf(env, booth.id);
    if (open && (await closeOutage(env, { id: open.id, venue_id: booth.venue_id, now: iso }))) await sendDue(env, now);
    return;
  }
  // A reload says goodbye and hello again within seconds: a closed page is only a broken booth once it has stayed closed.
  if (!health.broken || !health.lasted) return;
  if (!(await openOutageOf(env, booth.id))) {
    await openOutage(env, { id: newId("out"), booth_id: booth.id, venue_id: booth.venue_id, reason: health.reason, next_step: NEXT_STEP[health.why] || "Check the iPad's power and Wi-Fi, then open the booth page again.", now: iso, tell: false });
  }
  const outage = await openOutageOf(env, booth.id);
  if (!outage) return;
  for (const order_id of await brokenTurns(env, booth.id, health.since, outage.id)) await claimRemedy(env, { order_id, incident: outage.id, kind: "make_good", bound: health.since, now: iso });
}

export async function settleBooth(env, booth, now = new Date()) {
  const iso = now.toISOString();
  const scope = scopeOf(booth);
  const health = await boothHealth(env, booth, now);
  try {
    await keepOutage(env, booth, health, now);
  } catch (e) {
    // The line still works; the next page to look tries the make-good again.
    await recordEvent(env, { venue_id: booth.venue_id, booth_id: booth.id, type: "make_good_failed", detail: {}, is_sample: 0, now: iso }).catch(() => {});
    console.error("MAKE_GOOD_FAILED", String(e?.message || e));
  }
  await closeStaleHolds(env, booth, now);
  let codes = await liveCodes(env, booth.id);

  for (const c of codes) {
    if (c.state === "door_opened" && plus(c.updated_at, await requireIntSetting(env, "door_open_seconds", scope)) <= iso) {
      if (await moveCode(env, c.id, "door_opened", "unused", iso)) await recordEvent(env, { venue_id: booth.venue_id, booth_id: booth.id, type: "door_timeout", detail: { order_id: c.order_id }, is_sample: 0, now: iso });
      c.state = "unused";
    }
    if (c.state === "active" && plus(c.session_started_at || c.updated_at, 60 * (await requireIntSetting(env, "session_max_minutes", scope))) <= iso) {
      if (await moveCode(env, c.id, "active", "used", iso)) {
        if (c.session_id) await abandonSession(env, c.session_id, iso);
        await recordEvent(env, { venue_id: booth.venue_id, booth_id: booth.id, type: "session_timeout", detail: { order_id: c.order_id }, is_sample: 0, now: iso });
      }
      c.state = "used";
    }
  }
  codes = codes.filter((c) => c.state !== "used");

  const inside = codes.find((c) => c.state === "door_opened" || c.state === "active") || null;
  let waiting = codes.filter((c) => c.state === "unused" && !c.skipped_at); // a guest who was not there waits outside the line
  if (health.stalled) {
    await pauseWaitingClocks(env, booth.id, iso, health.since);
    for (const c of waiting) if (c.expires_at && c.expires_at > health.since) Object.assign(c, { expires_at: null, turn_started_at: null });
  }
  for (const c of [...waiting]) {
    if (c.expires_at && c.expires_at <= iso) {
      if (await moveCode(env, c.id, "unused", "expired", iso)) await recordEvent(env, { venue_id: booth.venue_id, booth_id: booth.id, type: "code_expired", detail: { order_id: c.order_id }, is_sample: 0, now: iso });
      waiting = waiting.filter((w) => w !== c);
    }
  }
  if (!health.stalled && !inside && waiting[0] && !waiting[0].turn_started_at) {
    const minutes = await requireIntSetting(env, "access_code_minutes", scope);
    waiting[0].turn_started_at = iso;
    waiting[0].expires_at = plus(iso, minutes * 60);
    if (await startTurn(env, waiting[0].id, { now: iso, expires_at: waiting[0].expires_at })) await tellTurn(env, booth, waiting[0], now);
  }
  return { inside, waiting, broken: health.broken };
}

// Down = the booth's own page said it was closing, it stopped checking in, or it may not use its microphone. A booth that has
// never checked in is "unknown", not "good": it is not refused (nothing is known to be broken), and no screen may show it green.
// `broken` is down in a way that stops a paid guest singing (failing payments only stop new sales); `since` is when it last worked.
const micBlocked = (details) => { try { return JSON.parse(details || "{}")?.mic === "denied"; } catch { return false; } };
export async function boothHealth(env, booth, now = new Date()) {
  const [last, sims, limitSeconds] = await Promise.all([lastCheckin(env, booth.id), simsAt(env, booth.id), requireIntSetting(env, "health_down_after_seconds", scopeOf(booth))]);
  let { state, why, reason } = reachability({ last, sims: sims.filter((s) => s !== "payment_failed"), limitSeconds, now });
  if (state === "up" && micBlocked(last.details)) [state, why, reason] = ["down", "mic", "The iPad is not allowed to use its microphone."];
  const broken = state === "down";
  const stalled = broken || why === "quiet"; // no guest's clock runs while the iPad is not answering
  if (!broken && sims.includes("payment_failed")) ({ state, why, reason } = reachability({ last, sims, limitSeconds, now }));
  const since = why === "offline" || !last ? now.toISOString() : last.created_at;
  const lasted = why !== "closed" || Date.parse(last.created_at) + Math.min(QUIET_SECONDS, limitSeconds) * 1000 <= now.getTime(); // make-goods after 5 minutes closed
  return { state, why, reason, broken, stalled, since, lasted };
}

// Can someone pay here right now? null = yes.
export async function salesStop(env, booth, now = new Date()) {
  if ((await boothHealth(env, booth, now)).state === "down") return { error: "booth_down", message: "This booth is down right now, so we are not taking payments. Back soon." };
  if (booth.sales_paused) return { error: "sales_paused", message: "This booth is not selling sessions right now. Back soon." };
  if (isLive(env)) return saleStop(env, booth, { now }); // it asks for an approved beat too
  // Nobody pays, or uses a free code, for a room with nothing to record over (25 Dec 2026: a test bar with no beats sold a session).
  return (await venueBeats(env, booth.venue_id)).length ? null : { error: "no_beats", message: "This booth has no beats loaded yet, so we are not taking payments. Nothing was charged. Back soon." };
}

// What the door says in place of the price, so nobody scans or types their name to be told no: "closed", "no_beats" or null.
// Reads only: the door asks every 2 seconds, and saleStop() can switch live sales off.
export async function doorShut(env, booth, now = new Date()) {
  const { timeZone, rows } = await hoursOf(env, booth.venue_id);
  if (rows.length && closesAt(rows, timeZone, now) === null) return "closed";
  return (await venueBeats(env, booth.venue_id)).length ? null : "no_beats";
}

// line_max is the most people a booth takes at once. Asked before anyone types a thing; the pay route takes the place itself.
export const lineMax = (env, booth) => requireIntSetting(env, "line_max", scopeOf(booth));
export const LINE_FULL = { error: "line_full", message: "The line is full right now. Nothing was charged. Try again in a few minutes." };

// Why, and about when to try again. A place opens when the first in line's time runs out, when somebody who never finished paying
// loses their hold, or when a turn ends. Anything else room() found (closing soon) keeps its own words.
export async function fullSays(env, booth, space, now = new Date()) {
  if (space.full !== LINE_FULL) return space.full;
  const iso = now.toISOString();
  const first = (await liveCodes(env, booth.id)).find((c) => c.state === "unused" && c.expires_at > iso);
  const taken_at = await firstHoldTaken(env, booth.id, iso);
  const holdEnds = taken_at && new Date(Date.parse(taken_at) + 60000 * (await requireIntSetting(env, "unpaid_minutes", scopeOf(booth)))).toISOString();
  const next = [first?.expires_at, holdEnds].filter(Boolean).sort()[0];
  const minutes = next ? Math.max(1, Math.ceil((Date.parse(next) - now.getTime()) / 60000)) : await requireIntSetting(env, "line_minutes", scopeOf(booth));
  const taken = space.max === 1 ? "the one place is taken" : `all ${space.max} places are taken`;
  return { error: "line_full", message: `The line is full: ${taken}. Nothing was charged. Try again in about ${minutes === 1 ? "1 minute" : `${minutes} minutes`}.` };
}

const CLOSED = { error: "bar_closed", message: "The booth is closed right now, so we are not taking payments. Come back when the bar is open." };
const CLOSING = { error: "closing_soon", message: "The bar closes too soon for one more turn. Nothing was charged." };

// The most places that can be taken now: line_max, or fewer near closing time, because the whole line and one more turn must end
// before the bar shuts. A bar with no hours set has no limit. { stop } when it is closed, else { max, full } (full = why no more).
export async function room(env, booth, now = new Date()) {
  const max = await lineMax(env, booth);
  const { timeZone, rows } = await hoursOf(env, booth.venue_id);
  if (!rows.length) return { max, full: LINE_FULL };
  const end = closesAt(rows, timeZone, now);
  if (end === null) return { stop: CLOSED };
  const fit = Math.max(0, Math.floor((end - now.getTime()) / ((await requireIntSetting(env, "line_minutes", scopeOf(booth))) * 60000)));
  return fit < max ? { max: fit, full: CLOSING } : { max, full: LINE_FULL };
}

// An estimate, never a promise: the bar's average minutes times the people ahead. Screens always say "about".
export async function waitMinutes(env, booth, ahead) {
  return ahead * (await requireIntSetting(env, "line_minutes", scopeOf(booth)));
}

export async function wrappingUp(env, booth, now = new Date()) {
  const last = await lastEndedSession(env, booth.id);
  if (!last) return false;
  return plus(last.ended_at, await requireIntSetting(env, "reset_seconds", scopeOf(booth))) > now.toISOString();
}
