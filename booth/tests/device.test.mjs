import test from "node:test";
import assert from "node:assert/strict";
import { makeEnv, send, gateCookie, passCookie } from "./helpers.mjs";

let ctx;
let gate;
test.before(async () => {
  ctx = await makeEnv();
  gate = { booth_gate: await gateCookie(ctx.env, new Date()) };
});
test.after(async () => { await ctx.dispose(); });

const pair = async (body = { booth: "sample" }, cookies = gate) => send(ctx.env, { method: "POST", path: "/api/device/pair", body, cookies });
const beat = async (token, body = {}, cookies = gate) => send(ctx.env, { method: "POST", path: "/api/device/heartbeat", body, cookies, headers: token ? { authorization: `Bearer ${token}` } : {} });

test("pair: past the gate only; the token is shown once and only its hash is kept", async () => {
  assert.equal((await pair({ booth: "sample" }, {})).status, 401); // no gate cookie
  const r = await pair({ booth: "sample", label: "Front iPad" });
  assert.equal(r.status, 200);
  assert.ok(r.body.token.length >= 32);
  const row = await ctx.env.DB.prepare("SELECT token_hash, label FROM devices WHERE id = ?1").bind(r.body.device_id).first();
  assert.notEqual(row.token_hash, r.body.token);
  assert.match(row.token_hash, /^[0-9a-f]{64}$/);
  assert.equal(row.label, "Front iPad");
  const all = JSON.stringify((await ctx.env.DB.prepare("SELECT * FROM devices").all()).results);
  assert.ok(!all.includes(r.body.token));
});

test("pair: a link pass can never pair a device", async () => {
  const pass = await passCookie(ctx.env, { b: "sample" }, new Date(), 600);
  const r = await send(ctx.env, { method: "POST", path: "/api/device/pair", body: { booth: "sample" }, cookies: { booth_pass: pass } });
  assert.ok([401, 403].includes(r.status), `status ${r.status}`);
  assert.equal(r.body?.token, undefined);
});

test("pair: unknown booth, bad label, bad json and an oversize body are refused", async () => {
  assert.equal((await pair({ booth: "nope" })).status, 404);
  assert.equal((await pair({ booth: "sample", label: "" })).status, 400);
  assert.equal((await pair({ booth: "sample", label: "x".repeat(200) })).status, 400);
  assert.equal((await pair("{not json")).status, 400);
  assert.equal((await pair({ booth: "sample", label: "x".repeat(200000) })).status, 413);
});

test("pair: an inactive booth cannot be paired", async () => {
  await ctx.env.DB.prepare("UPDATE booths SET active = 0 WHERE slug = 'sample-2'").run();
  assert.equal((await pair({ booth: "sample-2" })).status, 404);
  await ctx.env.DB.prepare("UPDATE booths SET active = 1 WHERE slug = 'sample-2'").run();
});

test("heartbeat: records a check-in for the device's own booth, whatever the body says", async () => {
  const p = (await pair({ booth: "sample" })).body;
  const r = await beat(p.token, { kind: "heartbeat", app_version: "0.1.0", details: { battery: 90 }, booth_id: "booth-sample-2", booth: "sample-2" });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.commands, []);
  const c = await ctx.env.DB.prepare("SELECT booth_id, kind, app_version FROM device_checkins WHERE device_id = ?1").bind(p.device_id).first();
  assert.equal(c.booth_id, "booth-sample-1");
  assert.equal(c.app_version, "0.1.0");
  const d = await ctx.env.DB.prepare("SELECT last_seen_at FROM devices WHERE id = ?1").bind(p.device_id).first();
  assert.ok(d.last_seen_at);
});

test("heartbeat: no token, a wrong token, a revoked device and a paused-off booth are all refused", async () => {
  assert.equal((await beat(null)).status, 401);
  assert.equal((await beat("a".repeat(43))).status, 401);
  assert.equal((await beat("short")).status, 401);
  const p = (await pair({ booth: "sample" })).body;
  assert.equal((await beat(p.token)).status, 200);
  await ctx.env.DB.prepare("UPDATE devices SET revoked_at = 'now' WHERE id = ?1").bind(p.device_id).run();
  assert.equal((await beat(p.token)).status, 401);
  const q = (await pair({ booth: "sample" })).body;
  await ctx.env.DB.prepare("UPDATE booths SET active = 0 WHERE slug = 'sample'").run();
  assert.equal((await beat(q.token)).status, 401);
  await ctx.env.DB.prepare("UPDATE booths SET active = 1 WHERE slug = 'sample'").run();
});

test("heartbeat: bad kind, bad version and oversize details are refused and write nothing", async () => {
  const p = (await pair({ booth: "sample" })).body;
  const before = (await ctx.env.DB.prepare("SELECT COUNT(*) AS n FROM device_checkins").first()).n;
  assert.equal((await beat(p.token, { kind: "reboot" })).status, 400);
  assert.equal((await beat(p.token, { app_version: "1 2 3" })).status, 400);
  assert.equal((await beat(p.token, { details: { x: "y".repeat(5000) } })).status, 413);
  assert.equal((await beat(p.token, { details: "z".repeat(100000) })).status, 413);
  assert.equal((await ctx.env.DB.prepare("SELECT COUNT(*) AS n FROM device_checkins").first()).n, before);
});

test("heartbeat: an outage while recording answers an error, never ok", async () => {
  const p = (await pair({ booth: "sample" })).body;
  const real = ctx.env.DB;
  const broken = new Proxy(real, { get: (t, k) => (k === "batch" ? () => { throw new Error("db down"); } : Reflect.get(t, k).bind(t)) });
  const env = { ...ctx.env, DB: broken };
  let status;
  try { status = (await send(env, { method: "POST", path: "/api/device/heartbeat", body: {}, cookies: gate, headers: { authorization: `Bearer ${p.token}` } })).status; } catch { status = 500; }
  assert.ok(status >= 500, `status ${status}`);
});
