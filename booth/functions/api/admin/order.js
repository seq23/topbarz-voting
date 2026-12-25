// POST /api/admin/order { order, action: "new_code" | "refund", reason, confirmed? }: help one customer. Support can give a code; only an owner refunds.
import { recordEvent } from "../../_lib/core/events.js";
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { requireTestMode } from "../../_lib/core/guard.js";
import { newCode, orderById } from "../../_lib/admin/db.js";
import { publicRefund, refundQuestion, refundSays, requestRefund } from "../../_lib/money/refunds.js";
import { settleMissing } from "../../_lib/money/settle.js";
import { hqPost, note, refuse } from "../../_lib/admin/route.js";
import { drawCode } from "../../_lib/pay/fulfil.js";

const INSIDE = ["door_opened", "active"];
const post = hqPost(async ({ env, body, acct, now }) => {
  await settleMissing(env);
  const o = await orderById(env, String(body.order || ""));
  if (!o || o.is_sample) return refuse("unknown_order", 404, "That visit does not exist.");
  if (o.status !== "paid") return refuse("already_refunded", 409, "This visit was already refunded.");
  const reason = String(body.reason || "").trim().slice(0, 200);
  if (reason.length < 3) return refuse("reason_required", 400, "Say why in a few words.");
  const iso = now.toISOString();
  const event = (type) => recordEvent(env, { venue_id: o.venue_id, booth_id: o.booth_id, type, detail: { order_id: o.id }, is_sample: 0, now: iso });

  if (body.action === "new_code") {
    if (INSIDE.includes(o.code_state)) return refuse("someone_inside", 409, "They are in the booth right now. Wait until they finish, or reset the session first.");
    for (let i = 0; i < 40; i++) {
      const code = drawCode();
      try {
        if (!(await newCode(env, { order_id: o.id, code_id: o.code_id, code, now: iso }))) return refuse("code_not_changed", 409, "This visit cannot get a new code.");
      } catch (e) { if (/UNIQUE/i.test(String(e?.message))) continue; throw e; }
      await note(env, acct, "new_code", o.slug, { reason, detail: { order: o.id } });
      await event("new_code_given");
      return json({ ok: true, code, message: `New code: ${code}. It gives a full new turn.` });
    }
    return refuse("no_free_code", 503, "No code was free. Try again.");
  }
  if (body.action === "refund") {
    if (acct.role !== "hq_owner") return refuse("owner_only", 403, "Only an owner can refund.");
    // amount_cents left out means everything that is left. request_key is made once per refund the person means, so two presses are one.
    const amount = body.amount_cents === undefined || body.amount_cents === null ? null : body.amount_cents;
    if (amount !== null && (!Number.isInteger(amount) || amount <= 0)) return refuse("bad_amount", 400, "Type an amount above zero.");
    const key = String(body.request_key || "");
    if (!/^[A-Za-z0-9-]{8,64}$/.test(key)) return refuse("request_key_required", 400, "Reload the page and try again.");
    await requireTestMode(env);
    const r = body.confirmed === true ? await requestRefund(env, { order_id: o.id, amount_cents: amount, request_key: `hq:${key}`, asked_by: acct.id, now: iso }) : await refundQuestion(env, o.id, amount);
    if (r.error === "turn_on") return refuse("someone_inside", 409, "They are in the booth right now. Wait until they finish, or reset the session first.");
    if (r.error === "nothing_left") return refuse("already_refunded", 409, "All of this visit is already refunded or on its way back.");
    if (r.error === "over_amount") return refuse("over_amount", 409, `That is more than is left to refund: $${(r.remaining_cents / 100).toFixed(2)}.`);
    if (r.error) return refuse(r.error, 409, "That refund could not be made.");
    if (body.confirmed !== true) return refuse("confirm_first", 409, r.message);
    if (!r.repeat) {
      await note(env, acct, "refund", o.slug, { reason, detail: { order: o.id, amount_cents: r.refund.amount_cents, state: r.refund.state } });
    }
    if (r.refund.state === "failed") return refuse("refund_failed", 502, refundSays(r.refund));
    return json({ ok: true, message: refundSays(r.refund), refund: publicRefund(r.refund) }, r.refund.state === "unknown" ? 202 : 200);
  }
  return refuse("bad_action", 400, "Pick something to do.");
});
export const onRequest = methods({ POST: post });
