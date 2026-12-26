// Small pure helpers for the dashboard (tests/venue.test.mjs runs them in Node).
export function dollarsToCents(text) {
  const m = /^\$?\s*(\d{1,5})(?:\.(\d{1,2}))?$/.exec(String(text).trim());
  return m ? Number(m[1]) * 100 + Number((m[2] || "").padEnd(2, "0")) : null;
}

// A moment said on the bar's clock: the day of the week when it is close, the date when it is not.
export function whenIn(iso, timeZone, now) {
  const at = new Date(iso);
  const far = Math.abs(at - now) > 6 * 86400000;
  return new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit", ...(far ? { month: "short", day: "numeric" } : { weekday: "short" }) }).format(at);
}

// "17:00" as a bar reads a clock: "5:00 PM". And a typed end ("2026-12-26T14:00") as "Sat, Dec 26 at 2:00 PM".
export function clockLabel(hhmm) {
  const [h, m] = String(hhmm).split(":");
  return `${h % 12 || 12}:${m} ${h < 12 ? "AM" : "PM"}`;
}
export function typedWhen(local) {
  const [day, time] = String(local).split("T");
  return `${new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" }).format(new Date(`${day}T12:00:00Z`))} at ${clockLabel(time)}`;
}

export const hourLabel = (h) => `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}`;

export function busiestLine(hours) {
  const top = Math.max(...hours);
  if (!top) return "No sessions yet.";
  const h = hours.indexOf(top);
  return `${hourLabel(h)} to ${hourLabel((h + 1) % 24)} is your busiest hour: ${top} ${top === 1 ? "session" : "sessions"}.`;
}

export function timeLeft(endsAt, nowIso) {
  const min = Math.ceil((Date.parse(endsAt) - Date.parse(nowIso)) / 60000);
  if (min <= 0) return "Ended";
  if (min < 60) return `${min} min left`;
  if (min < 48 * 60) return `${Math.floor(min / 60)} h ${min % 60} min left`;
  return `${Math.floor(min / 1440)} days left`;
}

export function ago(at, nowIso) {
  const s = Math.max(0, Math.round((Date.parse(nowIso) - Date.parse(at)) / 1000));
  if (s < 10) return "just now";
  if (s < 60) return `${s} s ago`;
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}
