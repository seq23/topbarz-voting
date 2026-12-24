// What the clock does every five minutes. Anything timed hangs on this one call: there is no second scheduler. One booth that cannot
// be checked does not stop the others, and the run is recorded as failed by name, never as fine.
import { booths } from "../admin/db.js";
import { healthOfAll } from "../admin/report.js";
import { sendDue } from "../health/alerts.js";
import { saveClockRun } from "../health/db.js";

export async function tick(env, now = new Date()) {
  const list = await booths(env, false);
  const failed = [];
  for (const b of list) {
    try {
      await healthOfAll(env, [b], now);
    } catch {
      failed.push(b.slug);
    }
  }
  // Also with nothing newly changed: an email that failed earlier is tried again here.
  try {
    await sendDue(env, now);
  } catch {
    failed.push("alert emails");
  }
  const run = { at: now.toISOString(), ok: failed.length === 0, booths: list.length, failed };
  await saveClockRun(env, JSON.stringify(run), run.at);
  return run;
}
