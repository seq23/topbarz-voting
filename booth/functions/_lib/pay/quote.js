// The price at a booth right now, and what the pay page may see of a checkout.
import { resolvePrice } from "../core/price.js";
import { brandPaysFor } from "../door/db.js";
import { priceRows } from "./db.js";

export async function quote(env, booth, now = new Date(), promo = null) {
  const { base_cents, schedules, specials } = await priceRows(env, booth.id, now.toISOString());
  return resolvePrice({ base_cents, schedules, specials, promo, now, timeZone: booth.timezone, testMode: env.BOOTH_MODE === "test" });
}

// What one turn costs a person now. A live brand challenge whose brand pays makes it free; the door screen and the pay page both ask here.
export async function turnPrice(env, booth, now, contest) {
  const sponsor = contest?.kind === "brand" ? await brandPaysFor(env, contest.id) : null;
  return sponsor ? { price_cents: 0, source: "brand", campaign_id: sponsor.id } : { ...(await quote(env, booth, now)), campaign_id: null };
}

export const checkoutView = (c) => ({
  id: c.id, price_cents: c.price_cents, price_source: c.price_source, promo_code: c.promo_code ?? null, state: c.state, name: c.customer_name ?? null, expires_at: c.expires_at,
});

export const CHECKOUT_ID = /^[A-Za-z0-9_-]{43}$/;
export const SLUG = /^[a-z0-9][a-z0-9-]{0,60}$/;
export const EMAIL = /^[^@\s,;<>"]+@[^@\s,;<>"]+\.[^@\s,;<>"]+$/;

export function readCustomer(body) {
  const name = String(body.name ?? "").replace(/[\u0000-\u001f\u007f<>]/g, "").trim().replace(/\s+/g, " ");
  const email = String(body.email ?? "").trim().toLowerCase();
  if (!name || name.length > 40) return { error: "name", message: "Enter your first name." };
  if (email.length > 254 || !EMAIL.test(email)) return { error: "email", message: "Enter your email so we can send your song." };
  return { value: { name, email } };
}
