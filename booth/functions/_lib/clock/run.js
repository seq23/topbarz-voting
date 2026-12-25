// What the clock does every five minutes. Anything timed hangs on this one call: there is no second scheduler. One booth that cannot
// be checked does not stop the others, and the run is recorded as failed by name, never as fine.
import { booths } from "../admin/db.js";
import { retryErasures } from "../customers/erase.js";
import { healthOfAll } from "../admin/report.js";
import { settleBooth } from "../door/line.js";
import { sendDue } from "../health/alerts.js";
import { watch } from "../live/watch.js";
import { sendUnsent } from "../money/refunds.js";
import { saveClockRun } from "../health/db.js";

export async function tick(env, now = new Date(), origin = "") {
  const list = await booths(env, 0);
  const failed = [];
  for (const b of list) {
    try {
      await healthOfAll(env, [b], now);
      // A broken booth's make-goods do not wait for anyone to open a page.
      await settleBooth(env, b, now);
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
  // A delete request that did not finish (storage or the database was down) is tried again until it does.
  try {
    if (!(await retryErasures(env, now))) failed.push("delete requests");
  } catch {
    failed.push("delete requests");
  }
  // A refund the card company may never have heard of is sent again here: no page has to be open for it.
  try {
    if (!(await sendUnsent(env, now.toISOString()))) failed.push("refunds");
  } catch {
    failed.push("refunds");
  }
  // Live only: a paid page with no order, the daily compare with Stripe, the payment check.
  try {
    if (!(await watch(env, { now, origin }))) failed.push("money checks");
  } catch {
    failed.push("money checks");
  }
  const run = { at: now.toISOString(), ok: failed.length === 0, booths: list.length, failed };
  await saveClockRun(env, JSON.stringify(run), run.at);
  return run;
}
