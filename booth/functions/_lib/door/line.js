// The line at one booth, worked out when someone looks (no cron). settleBooth() is called by every door, pay and session route:
//   1. a door that opened and nobody started within door_open_seconds goes back to "unused": the same code works again
//   2. a session past session_max_minutes is closed, so an empty booth never stays "occupied"
//   3. when the booth is free, the first person in line's clock starts (access_code_minutes); a clock that ran out expires the code
// Codes: unused → door_opened → active → used, or expired / refunded / cancelled. There is no state that keeps anyone inside.
import { recordEvent } from "../core/events.js";
import { requireIntSetting } from "../core/settings.js";
import { abandonSession, lastCheckin, lastEndedSession, liveCodes, moveCode, startTurn } from "./db.js";

const plus = (iso, seconds) => new Date(Date.parse(iso) + seconds * 1000).toISOString();
export const scopeOf = (booth) => ({ booth_id: booth.id, venue_id: booth.venue_id });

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
    await startTurn(env, waiting[0].id, { now: iso, expires_at: waiting[0].expires_at });
  }
  return { inside, waiting };
}

// Down = the booth's own page said it was closing, or it stopped checking in. A booth that has never checked in is "unknown", not
// "good": it is not refused (nothing is known to be broken), and no screen may show it green.
export async function boothHealth(env, booth, now = new Date()) {
  const last = await lastCheckin(env, booth.id);
  if (!last) return { state: "unknown", reason: "This booth has not checked in yet." };
  if (last.kind === "closing") return { state: "down", reason: "Booth page was closed." };
  const limit = await requireIntSetting(env, "health_down_after_seconds", scopeOf(booth));
  if (plus(last.created_at, limit) <= now.toISOString()) return { state: "down", reason: "The booth stopped checking in." };
  return { state: "up", reason: null };
}

// Can someone pay here right now? null = yes.
export async function salesStop(env, booth, now = new Date()) {
  if ((await boothHealth(env, booth, now)).state === "down") return { error: "booth_down", message: "This booth is down right now, so we are not taking payments. Back soon." };
  if (booth.sales_paused) return { error: "sales_paused", message: "This booth is not selling sessions right now. Back soon." };
  return null;
}

export async function wrappingUp(env, booth, now = new Date()) {
  const last = await lastEndedSession(env, booth.id);
  if (!last) return false;
  return plus(last.ended_at, await requireIntSetting(env, "reset_seconds", scopeOf(booth))) > now.toISOString();
}
