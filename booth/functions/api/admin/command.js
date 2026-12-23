// POST /api/admin/command { booth, type, confirmed? }: the fixed list in _lib/admin/commands.js. A command that disturbs the booth warns
// first when someone is inside (409 someone_inside), and the mic test and test sound wait until it is empty.
import { recordEvent } from "../../_lib/core/events.js";
import { newId } from "../../_lib/core/http.js";
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { COMMANDS, clearedBy, clearsFirst } from "../../_lib/admin/commands.js";
import { setPaused } from "../../_lib/admin/db.js";
import { findBooth, hqPost, note, refuse } from "../../_lib/admin/route.js";
import { settleBooth } from "../../_lib/door/line.js";
import { clearSims, queueCommand } from "../../_lib/health/db.js";
import { endSession, insideNow } from "../../_lib/session/db.js";

const post = hqPost(async ({ env, body, acct, now }) => {
  const booth = await findBooth(env, body.booth);
  if (!booth) return refuse("unknown_booth", 404, "That booth does not exist.");
  if (booth.sample_health) return refuse("sample_booth", 409, "This is a made-up sample booth. Nothing can be sent to it.");
  const type = String(body.type || "");
  const c = Object.hasOwn(COMMANDS, type) ? COMMANDS[type] : null;
  if (!c) return refuse("unknown_command", 400, "That is not something a booth can do.");
  await settleBooth(env, booth, now);
  const inside = await insideNow(env, booth.id);
  if (inside && c.empty_only) return refuse("booth_in_use", 409, "Someone is in the booth. Try again when it is empty.");
  if (inside && c.disturbs && body.confirmed !== true) return refuse("someone_inside", 409, `Someone is in the booth${inside.session_id ? " recording" : ""} right now. ${c.label} anyway?`);
  if (c.confirm && body.confirmed !== true) return refuse("confirm_first", 409, `${c.label}?`);

  const iso = now.toISOString();
  const id = newId("cmd");
  const event = (name, detail) => recordEvent(env, { venue_id: booth.venue_id, booth_id: booth.id, type: name, detail, is_sample: 0, now: iso });
  let result = null;
  if (type === "pause_sales" || type === "resume_sales") { await setPaused(env, booth.id, type === "pause_sales"); result = type === "pause_sales" ? "Sales are paused." : "Sales are on."; }
  if (type === "open_door") { await event("door_opened_by_team", { simulated: true }); result = "SIMULATED: this test has no real door."; }
  if (type === "reset_session" && inside?.session_id) { await endSession(env, { session_id: inside.session_id, code_id: inside.code_id, state: "abandoned", now: iso }); await event("session_reset_by_team", { order_id: inside.order_id }); }
  if (c.by === "server" || clearsFirst(type)) await clearSims(env, booth.id, clearedBy(type));
  await queueCommand(env, { id, booth_id: booth.id, type, state: c.by === "server" ? "finished" : "queued", by: acct.id, result, now: iso });
  await note(env, acct, "command", booth.slug, { detail: { command: type } });
  return json({ ok: true, id, state: c.by === "server" ? "finished" : "queued", message: result || "Sent to the iPad." });
});
export const onRequest = methods({ POST: post });
