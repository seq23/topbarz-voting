// The line at one booth, worked out when someone looks (no cron). settleBooth() is called by every door, pay and session route:
//   1. a door that opened and nobody started within door_open_seconds goes back to "unused": the same code works again
//   2. a session past session_max_minutes is closed, so an empty booth never stays "occupied"
//   3. when the booth is free, the first person in line's clock starts (access_code_minutes); a clock that ran out expires the code
// Codes: unused → door_opened → active → used, or expired / refunded / cancelled. There is no state that keeps anyone inside.
import { recordEvent } from "../core/events.js";
import { sendMail } from "../core/mail.js";
import { requireIntSetting } from "../core/settings.js";
import { simsAt } from "../health/db.js";
import { reachability } from "../health/rules.js";
import { abandonSession, claimTurnEmail, lastCheckin, lastEndedSession, liveCodes, moveCode, noteTurnEmail, startTurn, turnEmailFacts } from "./db.js";

const plus = (iso, seconds) => new Date(Date.parse(iso) + seconds * 1000).toISOString();
export const scopeOf = (booth) => ({ booth_id: booth.id, venue_id: booth.venue_id });

// One "your turn" email per code, and only for someone who had to wait: a person who just paid is looking at the screen.
// The row is written before the send, so two pages looking at once send one. A mail problem never stops the line.
const WAITED_MS = 60_000;
async function tellTurn(env, booth, code, now) {
  if (now.getTime() - Date.parse(code.created_at) <= WAITED_MS) return;
  try {
    const iso = now.toISOString();
    if (!(await claimTurnEmail(env, { code_id: code.id, order_id: code.order_id, now: iso }))) return;
    const facts = await turnEmailFacts(env, code.order_id);
    if (!facts?.customer_email) return await noteTurnEmail(env, code.id, "no_address");
    const by = new Intl.DateTimeFormat("en-US", { timeZone: facts.timezone, hour: "numeric", minute: "2-digit" }).format(new Date(code.expires_at));
    const sent = await sendMail(env, {
      to: facts.customer_email, is_sample: facts.is_sample, now,
      subject: `It is your turn at ${facts.venue_name}`,
      text: `It is your turn in the booth at ${facts.venue_name}. Your door code is ${code.code}. Use it by ${by}.`,
    });
    await noteTurnEmail(env, code.id, sent.status);
  } catch (e) {
    await recordEvent(env, { venue_id: booth.venue_id, booth_id: booth.id, type: "turn_email_failed", detail: { order_id: code.order_id }, is_sample: 0, now: now.toISOString() }).catch(() => {});
    console.error("TURN_EMAIL_FAILED", String(e?.message || e));
  }
}

export async function settleBooth(env, booth, now = new Date()) {
  const iso = now.toISOString();
  const scope = scopeOf(booth);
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
  let waiting = codes.filter((c) => c.state === "unused");
  for (const c of [...waiting]) {
    if (c.expires_at && c.expires_at <= iso) {
      if (await moveCode(env, c.id, "unused", "expired", iso)) await recordEvent(env, { venue_id: booth.venue_id, booth_id: booth.id, type: "code_expired", detail: { order_id: c.order_id }, is_sample: 0, now: iso });
      waiting = waiting.filter((w) => w !== c);
    }
  }
  if (!inside && waiting[0] && !waiting[0].turn_started_at) {
    const minutes = await requireIntSetting(env, "access_code_minutes", scope);
    waiting[0].turn_started_at = iso;
    waiting[0].expires_at = plus(iso, minutes * 60);
    if (await startTurn(env, waiting[0].id, { now: iso, expires_at: waiting[0].expires_at })) await tellTurn(env, booth, waiting[0], now);
  }
  return { inside, waiting };
}

// Down = the booth's own page said it was closing, or it stopped checking in. A booth that has never checked in is "unknown", not
// "good": it is not refused (nothing is known to be broken), and no screen may show it green.
export async function boothHealth(env, booth, now = new Date()) {
  const [last, sims, limitSeconds] = await Promise.all([lastCheckin(env, booth.id), simsAt(env, booth.id), requireIntSetting(env, "health_down_after_seconds", scopeOf(booth))]);
  const { state, reason } = reachability({ last, sims, limitSeconds, now });
  return { state, reason };
}

// Can someone pay here right now? null = yes.
export async function salesStop(env, booth, now = new Date()) {
  if ((await boothHealth(env, booth, now)).state === "down") return { error: "booth_down", message: "This booth is down right now, so we are not taking payments. Back soon." };
  if (booth.sales_paused) return { error: "sales_paused", message: "This booth is not selling sessions right now. Back soon." };
  return null;
}

// line_max is the most people a booth takes at once. Asked before anyone types a thing; the pay route takes the place itself.
export const lineMax = (env, booth) => requireIntSetting(env, "line_max", scopeOf(booth));
export const LINE_FULL = { error: "line_full", message: "The line is full right now. Nothing was charged. Try again in a few minutes." };

// An estimate, never a promise: the bar's average minutes times the people ahead. Screens always say "about".
export async function waitMinutes(env, booth, ahead) {
  return ahead * (await requireIntSetting(env, "line_minutes", scopeOf(booth)));
}

export async function wrappingUp(env, booth, now = new Date()) {
  const last = await lastEndedSession(env, booth.id);
  if (!last) return false;
  return plus(last.ended_at, await requireIntSetting(env, "reset_seconds", scopeOf(booth))) > now.toISOString();
}
