// The bar's own clock. Times are stored in UTC; "today", "this week" (Monday first) and a contest's end are the venue's wall time.
const parts = (date, timeZone) => {
  const fmt = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
  return Object.fromEntries(fmt.formatToParts(date).filter((p) => p.type !== "literal").map((p) => [p.type, Number(p.value)]));
};

const offsetMs = (ms, timeZone) => {
  const p = parts(new Date(ms), timeZone);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
};

// The instant a wall clock in that zone shows this time. Asked twice, so a day the clocks change still lands right.
export function wallToUtc({ year, month, day, hour = 0, minute = 0 }, timeZone) {
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  const first = wall - offsetMs(wall, timeZone);
  return new Date(wall - offsetMs(first, timeZone));
}

// The calendar date the venue's clock shows, `add` days on, as { year, month, day, weekday (Sunday = 0) }.
export function localDate(now, timeZone, add = 0) {
  const { year, month, day } = parts(now, timeZone);
  const d = new Date(Date.UTC(year, month - 1, day + add));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), weekday: d.getUTCDay() };
}

export function periodStarts(now, timeZone) {
  const { year, month, day } = parts(now, timeZone);
  const weekday = (new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 6) % 7; // Monday = 0
  const at = (d) => wallToUtc({ year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() }, timeZone).toISOString();
  return {
    today: at(new Date(Date.UTC(year, month - 1, day))),
    week: at(new Date(Date.UTC(year, month - 1, day - weekday))),
    month: at(new Date(Date.UTC(year, month - 1, 1))),
  };
}

export function nextMonday(now, timeZone) {
  const { year, month, day } = parts(now, timeZone);
  const today = new Date(Date.UTC(year, month - 1, day));
  const ahead = 7 - ((today.getUTCDay() + 6) % 7);
  return new Date(Date.UTC(year, month - 1, day + ahead)).toISOString().slice(0, 10);
}

export const localHour = (date, timeZone) => parts(date, timeZone).hour;

// "2026-12-31T23:00" (what a date-and-time field gives) in the venue's zone, or null when it is not a real date.
export function parseWall(text, timeZone) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(text || "");
  if (!m) return null;
  const [year, month, day, hour, minute] = m.slice(1).map(Number);
  const check = new Date(Date.UTC(year, month - 1, day, hour, minute));
  if (check.toISOString().slice(0, 16) !== text) return null;
  return wallToUtc({ year, month, day, hour, minute }, timeZone);
}
