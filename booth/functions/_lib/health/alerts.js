// The one place a booth problem opens and closes, used by the admin page and by the clock alike. A booth "goes down" once (one
// down alert to each person) and "comes back" once (one all-clear), however many times a page is reloaded. A send that fails is
// tried again by the clock and shown on the booth's admin page.
import { recordEvent } from "../core/events.js";
import { newId } from "../core/http.js";
import { sendMail } from "../core/mail.js";
import * as db from "./db.js";

export const RETRY_HOURS = 24;
const STALE_MINUTES = 4;

// Returns "down", "clear" or null: what this look changed about whether the booth can serve anyone.
export async function syncBooth(env, booth, problems, open, now) {
  const iso = now.toISOString();
  const note = (type, detail) => recordEvent(env, { venue_id: booth.venue_id, booth_id: booth.id, type, detail, is_sample: 0, now: iso });
  for (const p of problems) {
    if (open.some((i) => i.kind === p.kind)) continue;
    if (await db.openIncident(env, { id: newId("inc"), booth_id: booth.id, kind: p.kind, reason: p.what, next_step: p.first, now: iso })) await note("problem_found", { problem: p.kind, text: p.what });
  }
  for (const i of open) if (!problems.some((p) => p.kind === i.kind) && (await db.closeIncident(env, i.id, iso))) await note("problem_fixed", { problem: i.kind });

  const down = problems.find((p) => p.level === "down");
  if (down) {
    const id = newId("out");
    return (await db.openOutage(env, { id, booth_id: booth.id, venue_id: booth.venue_id, reason: down.what, next_step: down.first, now: iso })) ? "down" : null;
  }
  const outage = await db.openOutageOf(env, booth.id);
  return outage && (await db.closeOutage(env, { id: outage.id, venue_id: booth.venue_id, now: iso })) ? "clear" : null;
}

const clockTime = (iso, timeZone) => new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short", hour: "numeric", minute: "2-digit" }).format(new Date(iso));

export function alertText(row) {
  const where = `${row.booth_name} at ${row.venue_name}`;
  const since = clockTime(row.opened_at, row.timezone);
  if (row.kind === "clear") return { subject: `Booth is back: ${where}`, text: `${where} can serve again. It was down from ${since} to ${clockTime(row.closed_at, row.timezone)} (the bar's time).` };
  const over = row.closed_at ? `\n\nIt came back at ${clockTime(row.closed_at, row.timezone)}.` : "";
  return { subject: `Booth is down: ${where}`, text: `${where} has been down since ${since} (the bar's time).\n\n${row.reason}\n${row.next_step || ""}\n\nNobody can be charged while it is down.${over}` };
}

// Sends what is due. Two runs at once cannot send the same row: each must first move it to "sending".
export async function sendDue(env, now = new Date()) {
  const rows = await db.dueAlerts(env, { since: new Date(now.getTime() - RETRY_HOURS * 3600000).toISOString(), stale: new Date(now.getTime() - STALE_MINUTES * 60000).toISOString() });
  const out = { tried: 0, failed: 0 };
  for (const row of rows) {
    if (!(await db.claimAlert(env, row, now.toISOString()))) continue;
    const { status } = await sendMail(env, { to: row.email, ...alertText(row), is_sample: 0, now });
    await db.alertResult(env, row.id, status);
    out.tried++;
    if (status !== "accepted" && status !== "team_only") out.failed++;
  }
  return out;
}
