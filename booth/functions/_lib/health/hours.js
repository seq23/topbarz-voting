// When a dead booth is worth an email. Bar people close the booth page every night; that is not news. Pure: no SQL.
// Times are the wall clock in the bar's time zone, so a clock change moves nothing: the bar opens at 5 by its own clock.
import { localDate, wallToUtc } from "../venue/zone.js";

export const OPENING_GRACE_MINUTES = 15; // the iPad gets this long after opening before anyone is told
export const EARLY_CLOSE_MINUTES = 60; // a page closed this near to closing time is the night ending
export const FORGOTTEN_HOURS = 24; // no hours set: a page closed this long was not the night ending

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const minutes = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

function wallClock(now, timeZone) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const get = (type) => parts.find((p) => p.type === type).value;
  return { day: DAYS.indexOf(get("weekday")), at: Number(get("hour")) * 60 + Number(get("minute")) };
}

// rows: [{ weekday, open_time, close_time }]. null = no hours were ever set.
export function openState(rows, timeZone, now) {
  if (!rows.length) return null;
  const { day, at } = wallClock(now, timeZone);
  // Today's window, and yesterday's when it runs past midnight.
  for (const [weekday, sinceMidnight] of [[day, at], [(day + 6) % 7, at + 1440]]) {
    const row = rows.find((r) => r.weekday === weekday);
    if (!row) continue;
    const open = minutes(row.open_time);
    let close = minutes(row.close_time);
    if (close === open) { if (sinceMidnight < 1440) return { open: true, since: Infinity, toClose: Infinity }; continue; }
    if (close < open) close += 1440;
    if (sinceMidnight >= open && sinceMidnight < close) return { open: true, since: sinceMidnight - open, toClose: close - sinceMidnight };
  }
  return { open: false, since: 0, toClose: 0 };
}

// The instant the bar next closes: null when it is closed now, Infinity when it stays open all week. Windows that touch are one.
export function closesAt(rows, timeZone, now) {
  const at = (date, hhmm) => wallToUtc({ ...date, hour: Number(hhmm.slice(0, 2)), minute: Number(hhmm.slice(3, 5)) }, timeZone).getTime();
  let end = null;
  for (let add = -1; add <= 8; add += 1) {
    const date = localDate(now, timeZone, add);
    const row = rows.find((r) => r.weekday === date.weekday);
    if (!row) continue;
    const open = at(date, row.open_time);
    const close = at(localDate(now, timeZone, add + (minutes(row.close_time) <= minutes(row.open_time) ? 1 : 0)), row.close_time);
    if (end === null) { if (open <= now.getTime() && now.getTime() < close) end = close; }
    else if (open <= end) end = Math.max(end, close);
    else break;
  }
  return end !== null && end - now.getTime() >= 7 * 86400000 ? Infinity : end;
}

// closedByHand: the page said goodbye (as opposed to going silent). lastAt: when it last checked in.
export function worthTelling({ rows, timeZone, closedByHand, lastAt, now }) {
  const state = openState(rows, timeZone, now);
  if (!state) return !closedByHand || (Boolean(lastAt) && now.getTime() - Date.parse(lastAt) >= FORGOTTEN_HOURS * 3600000);
  if (!state.open || state.since < OPENING_GRACE_MINUTES) return false;
  return !(closedByHand && state.toClose <= EARLY_CLOSE_MINUTES);
}
