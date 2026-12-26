// Headquarters and its customers. GET: every address with a visit, any delete that has not finished, and every ask to be deleted
// that is still open. POST erase and close_ask (owner or support, with a reason) and POST export (owner only: the people who
// ticked the offers box). A look-only account only reads.
import { hqGet, hqPost, note, refuse } from "../../_lib/admin/route.js";
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { allCustomers, closeAsk, offerCustomers, openAsks, pendingJobs } from "../../_lib/customers/db.js";
import { erasePerson } from "../../_lib/customers/erase.js";
import { ASK_DAYS } from "../../_lib/customers/lost.js";
import { settleMissing } from "../../_lib/money/settle.js";

const due = (at) => new Date(Date.parse(at) + ASK_DAYS * 86400000).toISOString();

const HELD = {
  unused_session: "They have a paid session that is not used yet. Use it or refund it first.",
  open_payment: "A payment page is still open for this email. Wait for it to close.",
  money_moving: "A refund or a payment dispute for this email is not finished yet. Try again once it is.",
};

// A look-only account gets no address, as on every other headquarters screen.
const get = hqGet(async ({ env, acct, sample }) => {
  const addr = (email) => (acct.role === "hq_viewer" ? null : email);
  await settleMissing(env);
  return json({
    ok: true,
    role: acct.role,
    rows: (await allCustomers(env, sample)).map((p) => ({ ...p, email: addr(p.email) })),
    unfinished: sample ? [] : (await pendingJobs(env)).map((j) => ({ email: addr(j.email), at: j.created_at })),
    asks: sample ? [] : (await openAsks(env)).map((a) => ({ id: a.id, email: addr(a.email), at: a.created_at, due: due(a.created_at), stored: !!Number(a.stored) })),
  });
});

const post = hqPost(async ({ env, acct, body, now }) => {
  if (body.action === "export") {
    if (acct.role !== "hq_owner") return refuse("owner_only", 403, "Only an owner can download the list.");
    await settleMissing(env);
    const rows = await offerCustomers(env, 0);
    await note(env, acct, "customer_export", null, { detail: { people: rows.length } });
    return json({ ok: true, rows });
  }
  if (body.action !== "erase" && body.action !== "close_ask") return refuse("bad_request", 400, "That could not be read. Try again.");
  const reason = String(body.reason || "").trim().replace(/[^\s@]+@[^\s@]+/g, "[email]").slice(0, 200);
  if (!reason) return refuse("reason_needed", 400, "Say why, for the record.");
  if (body.action === "close_ask") {
    const id = String(body.id || "");
    if (!(await closeAsk(env, { id, by: acct.id, now: now.toISOString() }))) return refuse("not_open", 404, "That request is not open any more.");
    await note(env, acct, "delete_ask_closed", null, { reason, detail: { request: id } });
    return json({ ok: true, message: "Closed. Nothing was deleted." });
  }
  const out = await erasePerson(env, { email: body.email, asked_by: "hq", actor_account_id: acct.id, actor_role: acct.role, reason, now });
  if (out.status === "held") return refuse("held", 409, out.holds.map((h) => HELD[h]).join(" "));
  if (out.status === "pending") return refuse("not_finished", 503, "Not finished. The request is saved and will be tried again; you can also press Delete again.");
  return json({ ok: true, status: out.status, message: out.status === "nothing" ? "Nothing is stored under that email." : "Deleted. The payment records stay, with no name on them." });
});

export const onRequest = methods({ GET: get, POST: post });
