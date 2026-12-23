// Headquarters accounts and an iPad, for the P5 tests.
import { acctCookie, gateCookie, send } from "./helpers.mjs";

export async function team(env) {
  const make = async (role) => {
    const email = `${role}@booth.invalid`;
    await env.DB.prepare("INSERT INTO accounts (id, email, name, role, venue_id, pw_hash, pw_salt, pw_iterations, active, created_at) VALUES (?1, ?2, ?1, ?3, ?4, 'x', 'x', 1, 1, '2026-01-01T00:00:00.000Z')")
      .bind(role, email, role, role.startsWith("venue") ? "venue-sample-bar" : null).run();
    const cookies = { booth_gate: await gateCookie(env, new Date()), booth_acct: await acctCookie(env, email) };
    return { cookies, get: (path) => send(env, { path, cookies }), post: (path, body) => send(env, { method: "POST", path, body, cookies }) };
  };
  return { owner: await make("hq_owner"), support: await make("hq_support"), viewer: await make("hq_viewer"), bar: await make("venue_owner") };
}
export async function ipad(env, slug = "sample") {
  const cookies = { booth_gate: await gateCookie(env, new Date()) };
  const { token } = (await send(env, { method: "POST", path: "/api/device/pair", body: { booth: slug }, cookies })).body;
  const say = async (body) => (await send(env, { method: "POST", path: "/api/device/heartbeat", body, cookies, headers: { authorization: `Bearer ${token}` } })).body;
  const well = { page: "p1", mic: "granted", mic_level: 0.4, kbps: 9000, beats: { total: 3, bad: 0 }, waiting: 0, free_mb: 5000 };
  return { say, well, beat: (extra = {}, more = {}) => say({ app_version: "abc", details: { ...well, ...extra }, ...more }), close: (page = "p1") => say({ kind: "closing", details: { page } }) };
}
