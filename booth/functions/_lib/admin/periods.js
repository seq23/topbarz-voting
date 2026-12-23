// Headquarters' dates: New York time, weeks start Monday. Each range is compared with the same point in the one before it.
import { wallToUtc } from "../venue/zone.js";

export const HQ_ZONE = "America/New_York";
const DAY = 86400000;
const today = (now) => Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: HQ_ZONE, year: "numeric", month: "numeric", day: "numeric" }).formatToParts(now).map((p) => [p.type, Number(p.value)]));
const local = (d) => wallToUtc({ year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() }, HQ_ZONE);
const parseDay = (s) => { const d = /^\d{4}-\d{2}-\d{2}$/.test(s || "") ? new Date(`${s}T00:00:00.000Z`) : null; return d && !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s ? d : null; };

// { from, to, prev_from, prev_to } as ISO strings (prev_* null when there is nothing to compare), or null for a range that makes no sense.
export function period(range, now, custom = {}) {
  const { year, month, day } = today(now);
  const d = new Date(Date.UTC(year, month - 1, day));
  let start;
  let before;
  if (range === "today") { start = d; before = new Date(d.getTime() - DAY); }
  else if (range === "week") { start = new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * DAY); before = new Date(start.getTime() - 7 * DAY); }
  else if (range === "month") { start = new Date(Date.UTC(year, month - 1, 1)); before = new Date(Date.UTC(year, month - 2, 1)); }
  else if (range === "all") return { from: "1970-01-01T00:00:00.000Z", to: now.toISOString(), prev_from: null, prev_to: null };
  else if (range === "custom") {
    const a = parseDay(custom.from);
    const b = parseDay(custom.to);
    if (!a || !b || a > b) return null;
    const days = Math.round((b - a) / DAY) + 1;
    return { from: local(a).toISOString(), to: local(new Date(b.getTime() + DAY)).toISOString(), prev_from: local(new Date(a.getTime() - days * DAY)).toISOString(), prev_to: local(a).toISOString() };
  } else return null;
  const from = local(start);
  const prev = local(before);
  return { from: from.toISOString(), to: now.toISOString(), prev_from: prev.toISOString(), prev_to: new Date(Math.min(prev.getTime() + (now.getTime() - from.getTime()), from.getTime())).toISOString() };
}
