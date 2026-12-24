// Every total reads the ledger, so every total first asks for the rows of any order that has none yet (seeded demo data, or rows a
// preview had before migration 0800). Insert-only: the order is read, never changed.
import { settleMoney, unsettledOrders } from "./db.js";

export async function settleMissing(env) {
  const orders = await unsettledOrders(env);
  if (!orders.length) return 0;
  const statements = [];
  for (const o of orders) {
    const base = { order_id: o.id, venue_id: o.venue_id, booth_id: o.booth_id, is_sample: o.is_sample, now: o.created_at };
    const platform = o.price_cents - o.fee_cents - o.venue_cents;
    statements.push(settleMoney(env, { ...base, ref: `sale:${o.id}`, kind: "sale", gross_cents: o.price_cents, fee_cents: o.fee_cents, venue_cents: o.venue_cents, platform_cents: platform }));
    if (o.status === "refunded") {
      statements.push(settleMoney(env, { ...base, ref: `refund:before:${o.id}`, kind: "refund", gross_cents: -o.price_cents, fee_cents: 0, venue_cents: -o.venue_cents, platform_cents: o.venue_cents - o.price_cents }));
    }
  }
  await env.DB.batch(statements);
  return orders.length;
}
