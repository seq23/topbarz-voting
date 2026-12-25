// The mode guard. It runs FIRST on every route (functions/_middleware.js) and answers with a named stop. There are three modes:
// closed, test and live. Test takes test keys only. Live (real money) opens only when the mode, the production environment, a
// database marked live, a live secret key and the live webhook secrets all agree; anything missing or unreadable is a refusal,
// never a pass. Whether a live booth may SELL is a second question, asked at each sale (_lib/live/gate.js).
//
// Check order matters: outside live mode a live key is refused before anything else, even on a closed deployment.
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
  LIVE_ENV: "BOOTH_LIVE_NOT_PRODUCTION",
  KEY_NOT_LIVE: "BOOTH_KEY_NOT_LIVE",
  DB_NOT_LIVE: "BOOTH_DB_NOT_LIVE",
  TEST_ONLY: "BOOTH_TEST_ONLY",
};

const LIVE_KEY = /\b(?:sk|rk|pk)_live_/;
const TEST_SECRET = /^(?:sk|rk)_test_/;
const TEST_PUBLISHABLE = /^pk_test_/;
const LIVE_SECRET = /^(?:sk|rk)_live_/;
const LIVE_PUBLISHABLE = /^pk_live_/;

const stop = (name, reason, status = 503) => ({ ok: false, stop: name, status, reason });

export async function checkGuard(env) {
  if (env?.BOOTH_MODE === "live") return checkLive(env);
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

// Live mode. Every line must agree. There is no default that opens it: production is "closed" in wrangler.toml, no live key is in
// the repo or in any setting, and no code writes the database's mode row.
async function checkLive(env) {
  if (env.APP_ENV !== "production") return stop(STOPS.LIVE_ENV, "live mode runs only in production");
  // A live key anywhere but its own two names is a mistake, and a mistake with real money in it is a refusal.
  for (const [name, value] of Object.entries(env)) {
    if (name !== "STRIPE_SECRET_KEY" && name !== "STRIPE_PUBLISHABLE_KEY" && typeof value === "string" && LIVE_KEY.test(value)) return stop(STOPS.LIVE_KEY, `a live Stripe key is under the wrong name (${name})`);
  }
  if (!LIVE_SECRET.test(String(env.STRIPE_SECRET_KEY || ""))) return stop(STOPS.KEY_NOT_LIVE, "STRIPE_SECRET_KEY is not a live key");
  const publishable = env.STRIPE_PUBLISHABLE_KEY;
  if (publishable !== undefined && publishable !== "" && !LIVE_PUBLISHABLE.test(publishable)) return stop(STOPS.KEY_NOT_LIVE, "STRIPE_PUBLISHABLE_KEY is not a live key");
  if (!env.STRIPE_WEBHOOK_SECRET || !env.STRIPE_CONNECT_WEBHOOK_SECRET) return stop(STOPS.WEBHOOK_SECRET_MISSING, "both Stripe webhook secrets must be set");
  if (!env.DB) return stop(STOPS.DB_UNKNOWN, "no database binding");
  let mode;
  try {
    mode = await readMeta(env, "mode");
  } catch {
    return stop(STOPS.DB_UNKNOWN, "the database could not be read");
  }
  if (mode === null || mode === undefined) return stop(STOPS.META_MISSING, "the database has no mode row");
  if (mode !== "live") return stop(STOPS.DB_NOT_LIVE, "the database is not marked live");
  return { ok: true };
}

export const isLive = (env) => env.BOOTH_MODE === "live";
// What a screen, receipt or report calls a card payment: what Stripe's signed event said, never what this deployment is now.
export const modeWord = (order) => (order?.stripe_livemode === 1 ? "Live" : "Test");

// Asked by the code that puts the key on the wire: the key must belong to the mode this deployment is in. A live key is used only
// by a production deployment in live mode; everywhere else anything but a test key stops here, whatever let it through.
export function stripeSecretKey(env) {
  const key = String(env.STRIPE_SECRET_KEY || "");
  const live = isLive(env) && env.APP_ENV === "production";
  const name = live ? (LIVE_SECRET.test(key) ? null : STOPS.KEY_NOT_LIVE) : LIVE_KEY.test(key) ? STOPS.LIVE_KEY : TEST_SECRET.test(key) ? null : STOPS.KEY_NOT_TEST;
  if (name) throw Object.assign(new Error(name), { stop: name });
  return key;
}

// Asked again at the point where money or an order is written: the whole guard, in whichever mode this is.
export async function requireOpenMode(env) {
  const g = await checkGuard(env);
  if (!g.ok) throw Object.assign(new Error(g.stop), { stop: g.stop });
  return true;
}

// Test tools (made-up data, fake votes, resets) never run against real money.
export async function checkTestOnly(env) {
  if (isLive(env)) return stop(STOPS.TEST_ONLY, "test tools are off in live mode");
  return checkGuard(env);
}
