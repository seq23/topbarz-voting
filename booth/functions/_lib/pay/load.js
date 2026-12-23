// Shared by every /api/checkout route that names a checkout: read the body, find the checkout and its booth, and refuse a link pass
// that belongs to another booth.
import { requirePassBooth } from "../core/auth.js";
import { json, readJson } from "../core/http.js";
import { checkoutById, payBoothById } from "./db.js";
import { CHECKOUT_ID } from "./quote.js";

export const refuse = (error, status, message) => ({ response: json({ ok: false, error, message }, status) });

export async function loadCheckout(env, data, id) {
  const checkout = CHECKOUT_ID.test(String(id || "")) ? await checkoutById(env, String(id)) : null;
  const booth = checkout ? await payBoothById(env, checkout.booth_id) : null;
  if (!checkout || !booth) return refuse("not_found", 404, "This checkout was not found. Scan the booth's code again.");
  const wrong = requirePassBooth(data, booth.slug);
  if (wrong) return refuse(wrong.stop, wrong.status, "This link is for another booth.");
  return { checkout, booth };
}

export async function loadOpenCheckout({ request, env, data }, now = new Date()) {
  const body = await readJson(request);
  if (body.error) return refuse(body.error, body.error === "too_large" ? 413 : 400, "That could not be read. Try again.");
  const found = await loadCheckout(env, data, body.value.checkout);
  if (found.response) return found;
  if (found.checkout.state === "paid") return refuse("already_paid", 409, "This is already paid.");
  if (found.checkout.expires_at <= now.toISOString()) return refuse("checkout_expired", 410, "This page was open too long. Start again.");
  return { ...found, body: body.value };
}
