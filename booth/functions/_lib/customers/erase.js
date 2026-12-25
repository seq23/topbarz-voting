// Deleting a person's details: one function for the person asking and for headquarters. Recordings, song pages, contest entries,
// name and email go; the money rows stay with no name on them. Anything that fails leaves the job 'pending', the clock tries it
// again, and nobody is told it is finished until it is.
import { newId, sha256Hex } from "../core/http.js";
import { addJob, blankPerson, closeEmptyAsks, failJob, holdsAnything, holdsOf, ordersOf, pendingJobFor, pendingJobs, sessionsOfOrders, shutOrders } from "./db.js";

export const HOLD_SAY = {
  unused_session: "You have a session that is paid for and not used yet. Use it, or ask the bar staff for a refund, then delete your details.",
  open_payment: "A payment page is still open for this email. Finish it or wait for it to close, then try again.",
  money_moving: "A refund or a payment dispute for this email is not finished yet. Try again once it is.",
};
// Every line here is shown before the button is pressed, so each has to stay true.
export const WHAT_GOES = "This deletes your recordings, your song pages, your contest entries and the votes on them, and your name and email.";
export const WHAT_STAYS = "We keep the payment record (amount, date and the boxes you ticked) with no name or email on it, for tax and disputes. The card company keeps its own record. Emails already sent and songs already downloaded stay where they are. Our database backups clear within 30 days.";

async function removeAudio(env, sessionIds) {
  for (const id of sessionIds) {
    let cursor;
    do {
      const page = await env.MEDIA.list({ prefix: `live/${id}/`, cursor });
      if (page.objects.length) await env.MEDIA.delete(page.objects.map((o) => o.key));
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
  }
}

// The order matters: the songs are shut first, the files go, and only then are the name and email blanked (all at once), so a
// failure part way can always be picked up again from the address.
export async function runJob(env, job, now = new Date()) {
  try {
    const orderIds = await ordersOf(env, job.email, job.created_at);
    await shutOrders(env, orderIds, now.toISOString());
    await removeAudio(env, await sessionsOfOrders(env, orderIds));
    await blankPerson(env, { job, orderIds, email_hash: await sha256Hex(job.email), now: now.toISOString() });
    return { status: "done" };
  } catch (e) {
    try {
      await failJob(env, job.id, String(e?.message || e).slice(0, 200));
    } catch { /* the job stays pending either way */ }
    return { status: "pending" };
  }
}

export async function erasePerson(env, { email, asked_by, actor_account_id = null, actor_role = "customer", reason = null, now = new Date() }) {
  const addr = String(email || "").trim().toLowerCase();
  if (!addr) return { status: "nothing" };
  let job = await pendingJobFor(env, addr);
  if (!job) {
    if (!(await holdsAnything(env, addr))) {
      await closeEmptyAsks(env, { email_hash: await sha256Hex(addr), by: actor_account_id || asked_by, now: now.toISOString() });
      return { status: "nothing" };
    }
    const holds = await holdsOf(env, addr, now.toISOString());
    if (holds.length) return { status: "held", holds };
    job = await addJob(env, { id: newId("del"), email: addr, asked_by, actor_account_id, actor_role, reason, created_at: now.toISOString() });
  }
  return runJob(env, job, now);
}

// For the clock: every erase that did not finish. False means at least one still has not.
export async function retryErasures(env, now = new Date()) {
  let ok = true;
  for (const job of await pendingJobs(env)) if ((await runJob(env, job, now)).status !== "done") ok = false;
  return ok;
}
