// The test-mode guard: every named stop, in order, on every kind of route; and a database it cannot read is a refusal.
import test from "node:test";
import assert from "node:assert/strict";
import { makeEnv, send, gateCookie } from "./helpers.mjs";
import { checkGuard, STOPS } from "../functions/_lib/core/guard.js";

// A key built at run time, so this file never holds a live-key literal.
const live = (prefix) => `${prefix}_${"li" + "ve"}_${"x".repeat(24)}`;

test("a healthy test environment passes", async () => {
  const { env, dispose } = await makeEnv();
  try { assert.deepEqual(await checkGuard(env), { ok: true }); } finally { await dispose(); }
});

test("a live key in ANY string binding is refused first, even when the mode says closed", async () => {
  const { env, dispose } = await makeEnv();
  try {
    for (const [name, value] of [["STRIPE_SECRET_KEY", live("sk")], ["STRIPE_PUBLISHABLE_KEY", live("pk")], ["SOMETHING_ELSE", live("rk")]]) {
      for (const mode of ["test", "closed"]) {
        const g = await checkGuard({ ...env, BOOTH_MODE: mode, [name]: value });
        assert.equal(g.stop, STOPS.LIVE_KEY, `${name} / ${mode}`);
        assert.equal(g.status, 503);
      }
    }
  } finally { await dispose(); }
});

test("every route answers the named stop for a live key: pages, API, open assets, the webhook, the login", async () => {
  const { env, dispose } = await makeEnv({ STRIPE_SECRET_KEY: live("sk"), STRIPE_WEBHOOK_SECRET: "whsec_x" });
  try {
    const paths = ["/", "/login", "/api/state", "/robots.txt", "/css/booth.css", "/api/stripe/webhook", "/booth/sample", "/admin", "/api/device/heartbeat"];
    for (const p of paths) {
      for (const method of ["GET", "POST"]) {
        const r = await send(env, { method, path: p });
        assert.equal(r.status, 503, `${method} ${p}`);
        assert.match(r.text, /BOOTH_LIVE_KEY_REFUSED/, `${method} ${p}`);
      }
    }
  } finally { await dispose(); }
});

test("closed: pages answer 200 Coming soon with noindex and nothing else; the API answers the 503 stop", async () => {
  const { env, dispose } = await makeEnv({ BOOTH_MODE: "closed" });
  try {
    const page = await send(env, { path: "/" });
    assert.equal(page.status, 200);
    assert.match(page.text, /Coming soon/);
    assert.match(page.headers.get("x-robots-tag"), /noindex/);
    assert.doesNotMatch(page.text, /Sample Bar|login|password/i);
    const deep = await send(env, { path: "/booth/sample" });
    assert.match(deep.text, /Coming soon/);
    const api = await send(env, { path: "/api/state" });
    assert.equal(api.status, 503);
    assert.equal(api.body.stop, "BOOTH_CLOSED");
    const hook = await send(env, { method: "POST", path: "/api/stripe/webhook" });
    assert.equal(hook.status, 503);
  } finally { await dispose(); }
});

test("a mode that is missing or not 'test' is refused", async () => {
  const { env, dispose } = await makeEnv();
  try {
    assert.equal((await checkGuard({ ...env, BOOTH_MODE: undefined })).stop, STOPS.MODE_NOT_TEST);
    assert.equal((await checkGuard({ ...env, BOOTH_MODE: "live" })).stop, STOPS.LIVE_ENV, "live outside production");
    assert.equal((await checkGuard({ ...env, BOOTH_MODE: "production" })).stop, STOPS.MODE_NOT_TEST, "an unknown mode");
    assert.equal((await checkGuard({ ...env, BOOTH_MODE: "" })).stop, STOPS.MODE_NOT_TEST);
  } finally { await dispose(); }
});

test("test mode never runs in a production environment", async () => {
  const { env, dispose } = await makeEnv({ APP_ENV: "production" });
  try {
    const r = await send(env, { path: "/api/state" });
    assert.equal(r.status, 503);
    assert.equal(r.body.stop, "BOOTH_ENV_PRODUCTION");
  } finally { await dispose(); }
});

test("Stripe keys must be test keys, and a key needs its webhook secret", async () => {
  const { env, dispose } = await makeEnv();
  try {
    assert.equal((await checkGuard({ ...env, STRIPE_SECRET_KEY: "sk_tst_nope", STRIPE_WEBHOOK_SECRET: "w" })).stop, STOPS.KEY_NOT_TEST);
    assert.equal((await checkGuard({ ...env, STRIPE_PUBLISHABLE_KEY: "pk_nope", STRIPE_WEBHOOK_SECRET: "w" })).stop, STOPS.KEY_NOT_TEST);
    assert.equal((await checkGuard({ ...env, STRIPE_SECRET_KEY: "sk_test_abc" })).stop, STOPS.WEBHOOK_SECRET_MISSING);
    assert.deepEqual(await checkGuard({ ...env, STRIPE_SECRET_KEY: "sk_test_abc", STRIPE_PUBLISHABLE_KEY: "pk_test_abc", STRIPE_WEBHOOK_SECRET: "whsec_t" }), { ok: true });
  } finally { await dispose(); }
});

test("the database must also say test: a different mode, no row, no binding and an unreadable database are all refusals", async () => {
  const { env, dispose } = await makeEnv();
  try {
    await env.DB.prepare("UPDATE meta SET value = 'live' WHERE key = 'mode'").run();
    assert.equal((await checkGuard(env)).stop, STOPS.MODE_NOT_TEST);
    await env.DB.prepare("DELETE FROM meta WHERE key = 'mode'").run();
    assert.equal((await checkGuard(env)).stop, STOPS.META_MISSING);
    assert.equal((await checkGuard({ ...env, DB: undefined })).stop, STOPS.DB_UNKNOWN);
    const broken = { prepare: () => { throw new Error("D1 is down"); } };
    assert.equal((await checkGuard({ ...env, DB: broken })).stop, STOPS.DB_UNKNOWN);
    const r = await send({ ...env, DB: broken }, { path: "/api/state" });
    assert.equal(r.status, 503);
    assert.equal(r.body.stop, "BOOTH_DB_UNKNOWN");
  } finally { await dispose(); }
});

test("a refused guard never lets a valid gate cookie through", async () => {
  const { env, dispose } = await makeEnv();
  try {
    const cookie = await gateCookie(env);
    const ok = await send(env, { path: "/api/state", cookies: { booth_gate: cookie } });
    assert.equal(ok.status, 200);
    await env.DB.prepare("UPDATE meta SET value = 'live' WHERE key = 'mode'").run();
    const refused = await send(env, { path: "/api/state", cookies: { booth_gate: cookie } });
    assert.equal(refused.status, 503);
  } finally { await dispose(); }
});
