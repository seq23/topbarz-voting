// What a new happy hour or special runs into. The bar is told; nothing is refused, because the rule is simple: the lowest price wins.
import { scheduleWindows, specialWindow, windowsOverlap } from "../core/price.js";
import * as db from "./db.js";

const AHEAD_MS = 62 * 86400000; // the longest special, and a month past it

export async function overlapWarning(env, session, venue, booth_id, added, now) {
  const [from, to] = [now, new Date(now.getTime() + AHEAD_MS)];
  const windowsOf = (row) => (row.starts_at ? [specialWindow(row)] : scheduleWindows({ ...row, active: 1 }, from, to, venue.timezone));
  const mine = windowsOf(added);
  const others = [...await db.schedules(env, session, booth_id), ...await db.specials(env, session, booth_id, now.toISOString())];
  const names = others.filter((o) => o.id !== added.id && windowsOverlap(mine, windowsOf(o))).map((o) => o.name);
  return names.length ? `This overlaps ${names.join(" and ")}. While both run, customers pay the lower price.` : null;
}
