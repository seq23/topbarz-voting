// The customer's steps as one-line helpers, so each test starts where it needs to (a paid order, an open door, a session under way).
import { gateCookie, makeEnv, seedExample, send } from "./helpers.mjs";

export const CONSENT = { recording_terms: true, age_21: true, marketing: false };

// One database per test file (starting one is the slow part), wiped back to the seed before each test.
export async function sharedEnv() {
  const ctx = await makeEnv({}, { seed: false });
  const limits = (await ctx.env.DB.prepare("SELECT * FROM settings").all()).results; // what the migrations put there
  const tables = (await ctx.env.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name <> 'audit_log'").all()).results.map((r) => r.name);
  const fresh = async (extra = {}) => {
    await ctx.env.DB.batch([
      ctx.env.DB.prepare("PRAGMA defer_foreign_keys = ON"),
      ...tables.map((t) => ctx.env.DB.prepare(`DELETE FROM ${t}`)),
      ...limits.map((r) => ctx.env.DB.prepare("INSERT INTO settings (scope, key, value, updated_at) VALUES (?1, ?2, ?3, ?4)").bind(r.scope, r.key, r.value, r.updated_at)),
    ]);
    await seedExample(ctx.env, { passwords: {} });
    return { ...ctx.env, ...extra };
  };
  return { fresh, dispose: ctx.dispose };
}

export async function customer(env, slug = "sample") {
  const cookies = { booth_gate: await gateCookie(env, new Date()) };
  const post = (path, body) => send(env, { method: "POST", path, body, cookies });
  const get = (path) => send(env, { path, cookies });
  const me = {
    cookies, post, get,
    open: async () => (await post("/api/checkout/open", { booth: slug })).body,
    pay: (checkout, extra = {}) => post("/api/checkout/pay", { checkout, name: "Marcus", email: "marcus@example.com", consents: CONSENT, ...extra }),
    status: async (checkout) => (await get(`/api/checkout/status?checkout=${checkout}`)).body,
    unlock: (code) => post("/api/door/unlock", { booth: slug, code }),
    door: async () => (await get(`/api/door/state?booth=${slug}`)).body,
    current: async () => (await get(`/api/session/current?booth=${slug}`)).body,
    // A paid code: simulated $ by default, or free with the promo code.
    async buy({ promo = null, ...extra } = {}) {
      const { checkout } = await me.open();
      if (promo) await post("/api/checkout/promo", { checkout: checkout.id, code: promo });
      const paid = await me.pay(checkout.id, extra);
      if (paid.body.next === "simulate") await post("/api/checkout/simulate", { checkout: checkout.id });
      const status = await me.status(checkout.id);
      return { checkout: checkout.id, code: status.code.value };
    },
    async enter(extra) {
      const bought = await me.buy({ promo: "FREETEST", ...extra });
      await me.unlock(bought.code);
      const { session } = (await post("/api/session/start", { booth: slug })).body;
      const { beats } = await me.current();
      return { ...bought, session, beat_id: beats[0].id };
    },
    take: (s) => post("/api/session/takes/start", { session: s.session, beat_id: s.beat_id }),
    upload: (s, take, part, bytes = wav()) => send(env, { method: "PUT", path: `/api/session/takes/upload?session=${s.session}&take=${take}&part=${part}`, body: bytes, cookies }),
    leave: (session) => post("/api/session/finish", { booth: slug, session }),
  };
  return me;
}

export const count = async (env, table, where = "1=1", ...params) => (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).bind(...params).first()).n;

// Moves the clock by moving the rows: every time a test names goes back by `seconds`.
export async function age(env, table, columns, seconds) {
  for (const row of (await env.DB.prepare(`SELECT rowid AS r, * FROM ${table}`).all()).results) {
    for (const c of columns) if (row[c]) await env.DB.prepare(`UPDATE ${table} SET ${c} = ?1 WHERE rowid = ?2`).bind(new Date(Date.parse(row[c]) - seconds * 1000).toISOString(), row.r).run();
  }
}

export function wav({ frames = 4410, channels = 1, rate = 44100 } = {}) {
  const data = frames * channels * 2;
  const b = Buffer.alloc(44 + data);
  b.write("RIFF", 0); b.writeUInt32LE(36 + data, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(channels, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * channels * 2, 28); b.writeUInt16LE(channels * 2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(data, 40);
  for (let i = 0; i < frames * channels; i++) b.writeInt16LE(Math.round(Math.sin(i / 20) * 8000), 44 + i * 2);
  return new Uint8Array(b);
}
