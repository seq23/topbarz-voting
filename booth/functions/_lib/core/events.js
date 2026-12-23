// booth_events: one line per thing that happened at a booth (a door opened, a code failed, a sale paused ...). Later PRs add types.
import { insertBoothEvent } from "./db.js";
import { newId } from "./http.js";

export async function recordEvent(env, { venue_id = null, booth_id = null, type, detail = null, is_sample, now = new Date().toISOString() }) {
  if (!type) throw new Error("EVENT_NEEDS_TYPE");
  if (is_sample !== 0 && is_sample !== 1) throw new Error("EVENT_NEEDS_IS_SAMPLE");
  await insertBoothEvent(env, { id: newId("evt"), venue_id, booth_id, type, detail, now, is_sample });
}
