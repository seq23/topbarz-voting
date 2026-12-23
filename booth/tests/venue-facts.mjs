// Puts sales, songs, entries and payouts straight into the test database, so the dashboard's tests do not wait for the other PRs.
import { acctCookie, gateCookie, send } from "./helpers.mjs";

export const BAR = "venue-sample-bar";
export const OTHER = "venue-sample-lab";
export const OWNER = "venue-owner@booth.invalid";
let n = 0;
const insert = (env, table, row) => {
  const keys = Object.keys(row);
  return env.DB.prepare(`INSERT INTO ${table} (${keys.join(", ")}) VALUES (${keys.map((_, i) => `?${i + 1}`).join(", ")})`).bind(...Object.values(row)).run();
};
const boothOf = (venue) => (venue === BAR ? "booth-sample-1" : "booth-sample-2");

export async function order(env, o = {}) {
  const id = `ord-${n += 1}`;
  const price = o.price_cents ?? 100;
  const venue = o.venue_id || BAR;
  const venue_cents = o.venue_cents ?? Math.floor(price / 2);
  const fee_cents = o.fee_cents ?? 0;
  await insert(env, "orders", { id, venue_id: venue, booth_id: boothOf(venue), customer_name: "Marcus", payment_kind: "simulated", price_source: "base", venue_share_bps: 5000, share_basis: "gross_sale", fee_payer: "platform",
    status: "paid", is_sample: 0, created_at: new Date().toISOString(), ...o, price_cents: price, fee_cents, venue_cents, platform_cents: price - fee_cents - venue_cents });
  return id;
}

export async function song(env, o = {}) {
  const venue_id = o.venue_id || BAR; const booth_id = boothOf(venue_id); const is_sample = o.is_sample ?? 0;
  const at = o.created_at || new Date().toISOString();
  const order_id = await order(env, { venue_id, is_sample, customer_name: o.name || "Marcus", price_cents: 0, payment_kind: "freetest", created_at: at });
  const k = n += 1;
  await insert(env, "sessions", { id: `ses-${k}`, venue_id, booth_id, order_id, total_attempts: 3, state: "finished", started_at: at, is_sample });
  await insert(env, "takes", { id: `tak-${k}`, session_id: `ses-${k}`, venue_id, booth_id, attempt_no: 1, state: "uploaded", mix_key: `live/ses-${k}/tak-${k}-mix.wav`, started_at: at, is_sample });
  await insert(env, "songs", { id: `secret-link-${k}`, venue_id, booth_id, session_id: `ses-${k}`, take_id: `tak-${k}`, title: o.title || "Song", visibility: o.visibility || "private", created_at: at, is_sample });
  await env.MEDIA.put(`live/ses-${k}/tak-${k}-mix.wav`, new Uint8Array([82, 73, 70, 70, k]));
  return { id: `secret-link-${k}`, take: `tak-${k}` };
}

export async function entry(env, { contest_id, song_id, votes = 0, venue_id = BAR, is_sample = 0 }) {
  const id = `ent-${n += 1}`; const at = new Date().toISOString();
  await insert(env, "contest_entries", { id, contest_id, song_id, venue_id, public_ok: 1, entered_at: at, is_sample });
  for (let i = 0; i < votes; i += 1) await insert(env, "vote_events", { id: `${id}-v${i}`, contest_id, entry_id: id, voter_key: `k${i}`, first_name: "T", email: "t@example.test", device_id: "d", created_at: at, is_sample });
  return id;
}

export async function account(env, { email, role, venue_id }) {
  await insert(env, "accounts", { id: `acct-${n += 1}`, email, name: "T", role, venue_id, pw_hash: "x", pw_salt: "x", pw_iterations: 1, active: 1, created_at: "2026-01-01T00:00:00.000Z" });
  return email;
}

export async function as(env, email) {
  const cookies = { booth_gate: await gateCookie(env), booth_acct: await acctCookie(env, email) };
  return { get: (path) => send(env, { path, cookies }), post: (path, body) => send(env, { method: "POST", path, body, cookies }) };
}
export { insert };
