// POST /api/device/heartbeat  Authorization: Bearer <device token>
//   { kind?: "heartbeat" | "closing", app_version?, details?, results?: [{ id, ok, note }] }
// Records the check-in, takes in what earlier commands did, and hands out the commands waiting for this booth (each one once).
// The booth is taken from the device's own row; a body that names another booth is ignored.
import { APP_VERSION, CHECKIN_KINDS, MAX_DETAILS_BYTES } from "../../_lib/device/rules.js";
import { deviceByTokenHash, insertCheckin } from "../../_lib/device/db.js";
import { recordEvent } from "../../_lib/core/events.js";
import { json, newId, readJson, sha256Hex } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { requireIntSetting } from "../../_lib/core/settings.js";
import { settleBooth } from "../../_lib/door/line.js";
import { COMMAND_MINUTES, clearedBy } from "../../_lib/admin/commands.js";
import { beatFiles, checkinsSince, clearSims, expireCommands, finishCommand, lastForDevice, takeCommands } from "../../_lib/health/db.js";

const PER_MINUTE = 60;
const read = (details) => { try { return JSON.parse(details || "{}") || {}; } catch { return {}; } };
const pageOf = (details) => read(details).page || null;

async function post({ request, env }) {
  const m = /^Bearer\s+([A-Za-z0-9_-]{20,100})$/.exec(request.headers.get("authorization") || "");
  if (!m) return json({ ok: false, error: "device_token_required" }, 401);
  const device = await deviceByTokenHash(env, await sha256Hex(m[1]));
  if (!device) return json({ ok: false, error: "device_unknown" }, 401);
  const body = await readJson(request, MAX_DETAILS_BYTES + 2048);
  if (body.error) return json({ ok: false, error: body.error }, body.error === "too_large" ? 413 : 400);
  const kind = body.value.kind === undefined ? "heartbeat" : body.value.kind;
  if (!CHECKIN_KINDS.includes(kind)) return json({ ok: false, error: "bad_kind" }, 400);
  const version = body.value.app_version === undefined ? null : String(body.value.app_version);
  if (version !== null && !APP_VERSION.test(version)) return json({ ok: false, error: "bad_version" }, 400);
  let details = body.value.details === undefined ? null : JSON.stringify(body.value.details);
  if (details !== null && details.length > MAX_DETAILS_BYTES) return json({ ok: false, error: "details_too_large" }, 413);
  const at = new Date();
  const now = at.toISOString();
  if ((await checkinsSince(env, device.id, new Date(at.getTime() - 60000).toISOString())) >= PER_MINUTE) return json({ ok: false, error: "slow_down" }, 429);

  // The old page's goodbye can arrive after the new page's first hello (a reload). It is not the booth closing.
  if (kind === "closing") {
    const last = await lastForDevice(env, device.id);
    const page = pageOf(details);
    if (page && last && last.kind === "heartbeat" && pageOf(last.details) && pageOf(last.details) !== page) return json({ ok: true, ignored: "another_page_is_open" });
    // A goodbye measures nothing. What the iPad last measured stands, so a blocked mic is still blocked while the goodbye is young.
    if (last?.details) details = JSON.stringify({ ...read(last.details), page });
  }
  // Looked at before this check-in is written: a silence nobody was watching is still made good now, and the next look closes it.
  try {
    await settleBooth(env, { id: device.booth_id, venue_id: device.venue_id }, at);
  } catch (e) {
    console.error("HEARTBEAT_SETTLE_FAILED", String(e?.message || e));
  }
  await insertCheckin(env, { id: newId("chk"), booth_id: device.booth_id, device_id: device.id, kind, app_version: version, details, now, is_sample: device.is_sample });

  for (const r of Array.isArray(body.value.results) ? body.value.results.slice(0, 10) : []) {
    const done = r && typeof r.id === "string" ? await finishCommand(env, device.booth_id, { id: r.id, ok: r.ok === true, note: String(r.note || "").slice(0, 200) || null, now }) : null;
    if (!done) continue;
    if (r.ok === true && clearedBy(done.type).length) await clearSims(env, device.booth_id, clearedBy(done.type));
    await recordEvent(env, { venue_id: device.venue_id, booth_id: device.booth_id, type: r.ok === true ? "command_finished" : "command_failed", detail: { command: done.type, note: String(r.note || "").slice(0, 200) }, is_sample: 0, now });
  }
  if (kind === "closing") return json({ ok: true, server_time: now, commands: [] });
  await expireCommands(env, device.booth_id, new Date(at.getTime() - COMMAND_MINUTES * 60000).toISOString(), now);
  const scope = { booth_id: device.booth_id, venue_id: device.venue_id };
  return json({
    ok: true, server_time: now, commands: await takeCommands(env, device.booth_id, now),
    every_seconds: await requireIntSetting(env, "health_checkin_seconds", scope), beats: (await beatFiles(env, device.venue_id)).map((b) => b.id), version: String(env.CF_PAGES_COMMIT_SHA || "local").slice(0, 12),
  });
}

export const onRequest = methods({ POST: post });
