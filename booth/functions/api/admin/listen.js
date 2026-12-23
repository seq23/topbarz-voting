// POST /api/admin/listen { take, reason }: a play link for one song, 10 minutes, for this account only. A private song needs a reason
// from the list, and the reason is written down BEFORE the link exists: no record, no sound.
import { hmac } from "../../_lib/core/http.js";
import { recordEvent } from "../../_lib/core/events.js";
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { songByTake } from "../../_lib/admin/db.js";
import { hqPost, note, refuse } from "../../_lib/admin/route.js";

export const REASONS = ["Customer asked for help", "Checking sound quality", "Checking a reported song"];
export const grantFor = (env, acct, take, exp) => hmac(env.BOOTH_SESSION_SECRET, `listen.${acct.id}.${take}.${exp}`);

const post = hqPost(async ({ env, body, acct, now }) => {
  const row = await songByTake(env, String(body.take || ""));
  if (!row) return refuse("unknown_song", 404, "That song does not exist.");
  if (!row.mix_key) return refuse("no_audio", 409, row.is_sample ? "Sample songs have no sound." : "This song has not finished uploading.");
  if (row.visibility !== "public" && !REASONS.includes(body.reason)) return refuse("reason_required", 400, "This song is private. Choose why you need to hear it.", { reasons: REASONS });
  await note(env, acct, "song_played", row.slug, { reason: row.visibility === "public" ? "Public song" : body.reason, detail: { take: row.take_id } });
  await recordEvent(env, { venue_id: row.venue_id, booth_id: row.booth_id, type: "song_played", detail: { take: row.take_id }, is_sample: 0, now: now.toISOString() });
  const exp = Math.floor(now.getTime() / 1000) + 600;
  return json({ ok: true, url: `/api/admin/audio?${new URLSearchParams({ take: row.take_id, exp, grant: await grantFor(env, acct, row.take_id, exp) })}` });
});
export const onRequest = methods({ POST: post });
