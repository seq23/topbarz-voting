// POST /api/stripe/connect-webhook: Stripe's "Connected accounts" endpoint, with its own signing secret. No gate: the signature is
// the proof.
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { handleConnectEvent } from "../../_lib/venue/stripe-connect.js";

const MAX_BYTES = 256 * 1024;

async function post({ request, env }) {
  if (!env.STRIPE_CONNECT_WEBHOOK_SECRET || !env.STRIPE_SECRET_KEY) return json({ ok: false, error: "webhook_unconfigured" }, 503);
  if (Number(request.headers.get("content-length") || 0) > MAX_BYTES) return json({ ok: false, error: "too_large" }, 413);
  const payload = await request.text();
  if (payload.length > MAX_BYTES) return json({ ok: false, error: "too_large" }, 413);
  const r = await handleConnectEvent(env, { payload, signature: request.headers.get("stripe-signature"), secret: env.STRIPE_CONNECT_WEBHOOK_SECRET });
  return json(r.body, r.status);
}

export const onRequest = methods({ POST: post });
