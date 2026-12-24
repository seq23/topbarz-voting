// The test-mode guard. It runs FIRST on every route (functions/_middleware.js) and answers with a named stop. Nothing in this
// app can move real money in P0, and this is the lock that keeps it so: a live Stripe key, a production environment, a missing
// or wrong mode, or a database it cannot read all end in a refusal, never a pass.
//
// Check order matters: a live key is refused before anything else, even on a closed deployment.
import { readMeta } from "./db.js";

export const STOPS = {
  LIVE_KEY: "BOOTH_LIVE_KEY_REFUSED",
  CLOSED: "BOOTH_CLOSED",
  MODE_NOT_TEST: "BOOTH_MODE_NOT_TEST",
  ENV_PRODUCTION: "BOOTH_ENV_PRODUCTION",
  KEY_NOT_TEST: "BOOTH_KEY_NOT_TEST",
  WEBHOOK_SECRET_MISSING: "BOOTH_WEBHOOK_SECRET_MISSING",
  META_MISSING: "BOOTH_META_MISSING",
  DB_UNKNOWN: "BOOTH_DB_UNKNOWN",
};

const LIVE_KEY = /\b(?:sk|rk|pk)_live_/;
const TEST_SECRET = /^(?:sk|rk)_test_/;
const TEST_PUBLISHABLE = /^pk_test_/;

const stop = (name, reason, status = 503) => ({ ok: false, stop: name, status, reason });

export async function checkGuard(env) {
  // 1. A live key anywhere in the environment (any string binding, whatever its name) is refused outright.
  for (const [name, value] of Object.entries(env || {})) {
    if (typeof value === "string" && LIVE_KEY.test(value)) return stop(STOPS.LIVE_KEY, `a live Stripe key is present (${name}); this app takes test keys only`);
  }
  // 2. Closed (the production deployment until Sequoia opens it).
  if (env.BOOTH_MODE === "closed") return stop(STOPS.CLOSED, "the booth app is closed");
  // 3. The environment variable must say test.
  if (env.BOOTH_MODE !== "test") return stop(STOPS.MODE_NOT_TEST, "BOOTH_MODE is not test");
  if (env.APP_ENV === "production") return stop(STOPS.ENV_PRODUCTION, "APP_ENV is production; test mode never runs there");
  // 4. Every Stripe key present must be a test key; a key with no webhook secret is refused.
  const secret = env.STRIPE_SECRET_KEY;
  const publishable = env.STRIPE_PUBLISHABLE_KEY;
  const hasKey = [secret, publishable].some((v) => v !== undefined && v !== "");
  if (secret !== undefined && secret !== "" && !TEST_SECRET.test(secret)) return stop(STOPS.KEY_NOT_TEST, "STRIPE_SECRET_KEY is not a test key");
  if (publishable !== undefined && publishable !== "" && !TEST_PUBLISHABLE.test(publishable)) return stop(STOPS.KEY_NOT_TEST, "STRIPE_PUBLISHABLE_KEY is not a test key");
  if (hasKey && !env.STRIPE_WEBHOOK_SECRET) return stop(STOPS.WEBHOOK_SECRET_MISSING, "a Stripe key is set but STRIPE_WEBHOOK_SECRET is not");
  // 5. The database must also say test. A database we cannot read is an unknown, and an unknown is a refusal.
  if (!env.DB) return stop(STOPS.DB_UNKNOWN, "no database binding");
  let mode;
  try {
    mode = await readMeta(env, "mode");
  } catch {
    return stop(STOPS.DB_UNKNOWN, "the database could not be read");
  }
  if (mode === null || mode === undefined) return stop(STOPS.META_MISSING, "the database has no mode row");
  if (mode !== "test") return stop(STOPS.MODE_NOT_TEST, "the database mode is not test");
  return { ok: true };
}

// Asked by the code that puts the key on the wire: anything but a test key stops there, whatever let it through to here.
export function testSecretKey(env) {
  const key = String(env.STRIPE_SECRET_KEY || "");
  const name = LIVE_KEY.test(key) ? STOPS.LIVE_KEY : TEST_SECRET.test(key) ? null : STOPS.KEY_NOT_TEST;
  if (name) throw Object.assign(new Error(name), { stop: name });
  return key;
}

// A rare helper for handlers that act on money later (P1): the same check, asked again at the point of use.
export async function requireTestMode(env) {
  const g = await checkGuard(env);
  if (!g.ok) throw Object.assign(new Error(g.stop), { stop: g.stop });
  return true;
}
