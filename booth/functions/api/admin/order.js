// POST /api/admin/order { order, action: "new_code" | "refund", reason, confirmed? }: help one customer. Support can give a code; only an owner refunds.
import { recordEvent } from "../../_lib/core/events.js";
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { requireTestMode } from "../../_lib/core/guard.js";
import { newCode, orderById, refund } from "../../_lib/admin/db.js";
import { hqPost, note, refuse } from "../../_lib/admin/route.js";
import { drawCode } from "../../_lib/pay/fulfil.js";

const INSIDE = ["door_opened", "active"];
const post = hqPost(async ({ env, body, acct, now }) => {
  const o = await orderById(env, String(body.order || ""));
  if (!o || o.is_sample) return refuse("unknown_order", 404, "That visit does not exist.");
  if (o.status !== "paid") return refuse("already_refunded", 409, "This visit was already refunded.");
  const reason = String(body.reason || "").trim().slice(0, 200);
  if (reason.length < 3) return refuse("reason_required", 400, "Say why in a few words.");
  if (INSIDE.includes(o.code_state)) return refuse("someone_inside", 409, "They are in the booth right now. Wait until they finish, or reset the session first.");
  const iso = now.toISOString();
  const event = (type) => recordEvent(env, { venue_id: o.venue_id, booth_id: o.booth_id, type, detail: { order_id: o.id }, is_sample: 0, now: iso });

  if (body.action === "new_code") {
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
    if (o.payment_kind === "stripe_test") return refuse("stripe_refund_in_stripe", 409, "This was paid through Stripe's test page. Refund it in Stripe.");
    if (body.confirmed !== true) return refuse("confirm_first", 409, "Refund this visit?");
    await requireTestMode(env);
    if (!(await refund(env, { order_id: o.id, now: iso }))) return refuse("already_refunded", 409, "This visit was already refunded.");
    await note(env, acct, "refund", o.slug, { reason, detail: { order: o.id, price_cents: o.price_cents } });
    await event("refunded");
    return json({ ok: true, message: "SIMULATED refund. No money moved, because none was taken." });
  }
  return refuse("bad_action", 400, "Pick something to do.");
});
export const onRequest = methods({ POST: post });
