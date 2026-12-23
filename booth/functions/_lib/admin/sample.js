// The made-up history, built from the seed file's own numbers (kept in the database's meta row). Pure: rows in, rows out. The same
// day always gives the same rows, every row is is_sample = 1, and every made-up booth is inactive, so nobody can open or pay at one.
import { splitSale } from "../core/money.js";
import { wallToUtc } from "../venue/zone.js";

const DAY = 86400000;
const NAMES = ["Marcus", "Tasha", "Dre", "Keisha", "Andre", "Nia", "Malik", "Jada", "Chris", "Imani", "Terrence", "Bri"];
const TITLES = ["Last Call", "Neon Verse", "Corner Booth", "Ten Toes", "Late Shift", "Good Company", "One Take", "House Lights"];
const SONGS_PER_BOOTH = 12; // the newest visits get a session and a song; older ones are sales only

function dice(seed) { // mulberry32: small, even and repeatable
  let a = 0;
  for (const ch of seed) a = (Math.imul(a, 31) + ch.charCodeAt(0)) | 0;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const slugOf = (id) => String(id).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

// `real` = the booths people can open, which get history too: [{ id, venue_id, timezone, share_bps, share_basis }].
export function sampleRows(spec, { real, beat_id = null, now }) {
  const iso = now.toISOString();
  const out = { venues: [], booths: [], prices: [], sample_booths: [], venue_contacts: [], orders: [], access_codes: [], sessions: [], takes: [], songs: [] };
  const plan = spec.history ? real.map((b) => ({ ...b, perDay: spec.history.sessions_per_day, price: spec.history.price_cents })) : [];
  for (const b of spec.booths) {
    const key = slugOf(b.id);
    const venue_id = `venue-made-up-${key}`;
    out.venues.push({ id: venue_id, name: b.venue, city: b.city, state: b.state, timezone: b.timezone, venue_share_bps: spec.venue.share_bps, share_basis: spec.venue.share_basis, fee_payer: "platform", platform_fee_cents: 0, min_price_cents: 0, max_price_cents: Math.max(1000, b.price_cents), active: 0, is_sample: 1, created_at: iso });
    out.booths.push({ id: `made-up-${key}`, venue_id, slug: `made-up-${key}`, name: b.name, device_mode: "one_device", sales_paused: 0, active: 0, is_sample: 1, created_at: iso });
    out.prices.push({ id: `price-made-up-${key}`, booth_id: `made-up-${key}`, price_cents: b.price_cents, effective_from: "1970-01-01T00:00:00.000Z", set_by: "sample", is_sample: 1, created_at: iso });
    out.sample_booths.push({ booth_id: `made-up-${key}`, health: ["good", "watch", "down", "off"].includes(b.health) ? b.health : "off", reason: b.health_reason || "Sample booth" });
    (b.contacts || []).forEach((c, i) => out.venue_contacts.push({ id: `contact-made-up-${key}-${i}`, venue_id, role: c.role, name: c.name, phone: c.phone || null, email: c.email || null, after_hours: /after/i.test(c.role) ? 1 : 0, is_sample: 1, created_at: iso }));
    plan.push({ id: `made-up-${key}`, venue_id, timezone: b.timezone, share_bps: spec.venue.share_bps, share_basis: spec.venue.share_basis, perDay: b.sessions_per_day, price: b.price_cents });
  }
  const busy = (spec.history?.busiest_hours || ["21"]).map((h) => parseInt(h, 10));
  const days = Math.min(60, spec.history?.days || 30);
  for (const b of plan) {
    const visits = [];
    for (let back = 0; back < days; back++) {
      const d = new Date(now.getTime() - back * DAY);
      const roll = dice(`${b.id}:${d.toISOString().slice(0, 10)}`);
      const [lo, hi] = [0, 5, 6].includes(d.getUTCDay()) ? b.perDay.weekend : b.perDay.weekday;
      for (let i = 0, n = lo + Math.floor(roll() * (hi - lo + 1)); i < n; i++) {
        const hour = roll() < 0.75 ? busy[Math.floor(roll() * busy.length)] : 17 + Math.floor(roll() * 7);
        const at = wallToUtc({ year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), hour, minute: Math.floor(roll() * 60) }, b.timezone);
        if (at < now) visits.push({ id: `made-up-${slugOf(b.id)}-${d.toISOString().slice(0, 10)}-${i}`, at: at.toISOString(), name: NAMES[Math.floor(roll() * NAMES.length)], title: TITLES[Math.floor(roll() * TITLES.length)] });
      }
    }
    visits.sort((x, y) => (x.at < y.at ? 1 : -1));
    visits.forEach((v, i) => {
      const fee_cents = Math.min(Math.round(b.price * 0.029) + 30, b.price - Math.floor((b.price * b.share_bps) / 10000));
      const base = { venue_id: b.venue_id, booth_id: b.id, is_sample: 1 };
      out.orders.push({ id: `order-${v.id}`, ...base, customer_name: v.name, customer_email: null, payment_kind: "simulated", price_source: "base", venue_share_bps: b.share_bps, share_basis: b.share_basis, fee_payer: "platform", ...splitSale({ price_cents: b.price, venue_share_bps: b.share_bps, share_basis: b.share_basis, fee_payer: "platform", fee_cents }), status: "paid", created_at: v.at });
      if (i >= SONGS_PER_BOOTH) return;
      out.sessions.push({ id: `session-${v.id}`, ...base, order_id: `order-${v.id}`, code_id: null, beat_id, total_attempts: 3, favourite_take_id: `take-${v.id}`, state: "finished", started_at: v.at, ended_at: v.at });
      out.takes.push({ id: `take-${v.id}`, ...base, session_id: `session-${v.id}`, attempt_no: 1, state: "failed", duration_ms: 60000, started_at: v.at });
      out.songs.push({ id: `song-${v.id}`, ...base, session_id: `session-${v.id}`, take_id: `take-${v.id}`, title: v.title, display_name: v.name, visibility: "private", email_status: "accepted", delivered_at: v.at, created_at: v.at });
    });
  }
  delete out.access_codes;
  return out;
}
