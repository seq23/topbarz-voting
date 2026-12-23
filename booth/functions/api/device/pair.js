// POST /api/device/pair { booth: "<slug>", label?: "..." } → { device_id, token }. Past the gate only (staff setting up an iPad).
// The token is shown ONCE; only its SHA-256 is stored. A device can then check in with it (heartbeat).
import { deviceLabelOk } from "../../_lib/device/rules.js";
import { pairedSince } from "../../_lib/health/db.js";
import { boothForPairing, insertDevice } from "../../_lib/device/db.js";
import { json, newId, randomToken, readJson, sha256Hex } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";

export const PAIRS_PER_HOUR = 200; // a runaway page is stopped; a night of testing is not

async function post({ request, env, data }) {
  if (data?.auth?.kind !== "gate" && data?.auth?.kind !== "acct") return json({ ok: false, error: "BOOTH_GATE_CLOSED" }, 403);
  const body = await readJson(request);
  if (body.error) return json({ ok: false, error: body.error }, body.error === "too_large" ? 413 : 400);
  const slug = String(body.value.booth || "");
  const label = body.value.label === undefined ? null : String(body.value.label).trim();
  if (!deviceLabelOk(label)) return json({ ok: false, error: "bad_label" }, 400);
  const booth = await boothForPairing(env, slug);
  if (!booth) return json({ ok: false, error: "unknown_booth" }, 404);
  if ((await pairedSince(env, booth.id, new Date(Date.now() - 3600000).toISOString())) >= PAIRS_PER_HOUR) return json({ ok: false, error: "too_many_devices" }, 429);
  const token = randomToken(32);
  const id = newId("dev");
  await insertDevice(env, { id, booth_id: booth.id, label, token_hash: await sha256Hex(token), user_agent: (request.headers.get("user-agent") || "").slice(0, 200), now: new Date().toISOString(), is_sample: booth.is_sample });
  return json({ ok: true, device_id: id, token });
}

export const onRequest = methods({ POST: post });
