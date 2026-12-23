// POST /api/device/heartbeat  Authorization: Bearer <device token>  { kind?: "heartbeat" | "closing", app_version?, details? }
// P0 stub: it records the check-in and answers the server's time and an empty command list. P5 fills `commands` and the health rules.
// The booth is taken from the device's own row; a body that names another booth is ignored.
import { APP_VERSION, CHECKIN_KINDS, MAX_DETAILS_BYTES } from "../../_lib/device/rules.js";
import { deviceByTokenHash, insertCheckin } from "../../_lib/device/db.js";
import { json, newId, readJson, sha256Hex } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";

async function post({ request, env }) {
  const m = /^Bearer\s+([A-Za-z0-9_-]{20,100})$/.exec(request.headers.get("authorization") || "");
  if (!m) return json({ ok: false, error: "device_token_required" }, 401);
  const device = await deviceByTokenHash(env, await sha256Hex(m[1]));
  if (!device) return json({ ok: false, error: "device_unknown" }, 401);
  const body = await readJson(request, MAX_DETAILS_BYTES + 512);
  if (body.error) return json({ ok: false, error: body.error }, body.error === "too_large" ? 413 : 400);
  const kind = body.value.kind === undefined ? "heartbeat" : body.value.kind;
  if (!CHECKIN_KINDS.includes(kind)) return json({ ok: false, error: "bad_kind" }, 400);
  const version = body.value.app_version === undefined ? null : String(body.value.app_version);
  if (version !== null && !APP_VERSION.test(version)) return json({ ok: false, error: "bad_version" }, 400);
  const details = body.value.details === undefined ? null : JSON.stringify(body.value.details);
  if (details !== null && details.length > MAX_DETAILS_BYTES) return json({ ok: false, error: "details_too_large" }, 413);
  const now = new Date().toISOString();
  await insertCheckin(env, { id: newId("chk"), booth_id: device.booth_id, device_id: device.id, kind, app_version: version, details, now, is_sample: device.is_sample });
  return json({ ok: true, server_time: now, commands: [] });
}

export const onRequest = methods({ POST: post });
