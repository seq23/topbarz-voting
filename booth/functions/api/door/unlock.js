// POST /api/door/unlock { booth, code }: the keypad. The server alone decides. Every wrong try is written down; after
// code_wrong_tries in a row the keypad rests for code_cooldown_seconds.
import { recordEvent } from "../../_lib/core/events.js";
import { json, newId, readJson } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { requireIntSetting } from "../../_lib/core/settings.js";
import { codeAtBooth, doorBooth, logAttempt, openDoorWith, pauseWaitingClocks, recentAttempts } from "../../_lib/door/db.js";
import { scopeOf, settleBooth } from "../../_lib/door/line.js";
import { rejoin } from "../../_lib/door/skip.js";
import { SLUG } from "../../_lib/pay/quote.js";

const TRY_WINDOW_MS = 10 * 60000;
const SAY = { invalid: "INVALID CODE, TRY AGAIN", expired: "CODE EXPIRED", occupied: "OCCUPIED", cooldown: "TOO MANY TRIES" };
const no = (error, status, extra = {}) => json({ ok: false, error, message: SAY[error], ...extra }, status);

async function post({ request, env }) {
  const body = await readJson(request);
  if (body.error) return json({ ok: false, error: body.error }, body.error === "too_large" ? 413 : 400);
  const slug = String(body.value.booth || "");
  const code = String(body.value.code || "");
  const booth = SLUG.test(slug) ? await doorBooth(env, slug) : null;
  if (!booth) return json({ ok: false, error: "unknown_booth" }, 404);
  if (!/^\d{4}$/.test(code)) return json({ ok: false, error: "bad_code", message: "Enter all 4 numbers." }, 400);

  const now = new Date();
  const iso = now.toISOString();
  const scope = scopeOf(booth);
  const event = (type, detail) => recordEvent(env, { venue_id: booth.venue_id, booth_id: booth.id, type, detail, is_sample: 0, now: iso });

  const tries = await requireIntSetting(env, "code_wrong_tries", scope);
  const rest = await requireIntSetting(env, "code_cooldown_seconds", scope);
  const recent = await recentAttempts(env, booth.id, tries, new Date(now.getTime() - TRY_WINDOW_MS).toISOString());
  if (recent.length >= tries && recent.every((a) => a.ok === 0)) {
    const wait = Math.ceil((Date.parse(recent[0].created_at) + rest * 1000 - now.getTime()) / 1000);
    if (wait > 0) { await event("code_blocked", { wait_seconds: wait }); return no("cooldown", 429, { wait_seconds: wait }); }
  }

  const line = await settleBooth(env, booth, now);
  // Someone inside: the same answer for every code, so the keypad never says which codes exist. The code that is already in use
  // is the one exception: it reads as invalid, because it is.
  if (line.inside && line.inside.code !== code) { await event("code_while_occupied", null); return no("occupied", 409); }

  const row = await codeAtBooth(env, booth.id, code);
  const attempt = (ok) => logAttempt(env, { id: newId("try"), booth_id: booth.id, venue_id: booth.venue_id, code_tried: code, ok: ok ? 1 : 0, now: iso });
  if (!row || row.state !== "unused") {
    await attempt(false);
    const expired = row?.state === "expired";
    await event("code_refused", { reason: row ? row.state : "unknown" });
    return expired ? no("expired", 410) : no("invalid", 403);
  }
  // Passed over and now back: the end of the line. With nobody else waiting, that is straight in.
  if (row.skipped_at) {
    await rejoin(env, booth.id, row.id, iso);
    const ahead = (await settleBooth(env, booth, now)).waiting.findIndex((c) => c.id === row.id);
    if (ahead > 0) { await attempt(true); await event("code_rejoined", { order_id: row.order_id }); return no("rejoined", 409, { ahead, message: `WELCOME BACK. YOU ARE IN LINE, ${ahead} AHEAD.` }); }
  }
  if (!(await openDoorWith(env, { id: row.id, booth_id: booth.id, now: iso }))) { await event("code_while_occupied", null); return no("occupied", 409); }
  await attempt(true);
  await pauseWaitingClocks(env, booth.id, iso);
  await event("door_opened", { order_id: row.order_id, name: row.customer_name, simulated: true });
  return json({ ok: true, message: "WELCOME, STEP INSIDE", name: row.customer_name });
}

export const onRequest = methods({ POST: post });
