// POST /api/admin/song { take, action: "resend" | "hide" | "feature" | "unfeature" }
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { makePrivate, readyToResend, songByTake } from "../../_lib/admin/db.js";
import { hqPost, note, refuse } from "../../_lib/admin/route.js";
import { featureSong, unfeatureSong } from "../../_lib/contest/db.js";
import { clearSims } from "../../_lib/health/db.js";
import { sessionById, songById } from "../../_lib/session/db.js";
import { deliverSong } from "../../_lib/session/deliver.js";

const SAY = {
  accepted: "Sent.", team_only: "Not sent: in test mode, email goes to the team only.", unconfigured: "Not sent: email is not set up on this test yet.", cap: "Not sent: today's limit of test emails is used up.",
  waiting_upload: "The song has not finished uploading. It will be sent as soon as it arrives. Retry the upload first.", failed: "The email was not accepted. Try again in a minute.", sending: "It is being sent right now.",
};
const post = hqPost(async ({ env, body, acct, url, now }) => {
  const row = await songByTake(env, String(body.take || ""));
  if (!row) return refuse("unknown_song", 404, "That song does not exist.");
  if (row.is_sample) return refuse("sample_song", 409, "This is a made-up sample song.");
  if (body.action === "hide") {
    const done = await makePrivate(env, row.id);
    await note(env, acct, "song_hidden", row.slug, { detail: { take: row.take_id } });
    return json({ ok: true, message: done ? "Hidden from the public page." : "It was already private." });
  }
  if (body.action === "feature") {
    if (!(await featureSong(env, { venue_id: row.venue_id, ref: row.id, by: acct.id, now: now.toISOString() }))) return refuse("not_featurable", 409, "Only a public song in a contest can be featured.");
    await note(env, acct, "song_featured", row.slug, { detail: { take: row.take_id } });
    return json({ ok: true, message: "Pinned to the top of its bar's contest page. This is not permission to use it in ads." });
  }
  if (body.action === "unfeature") {
    if (await unfeatureSong(env, row.venue_id)) await note(env, acct, "song_unfeatured", row.slug, { detail: { take: row.take_id } });
    return json({ ok: true, message: "No longer featured." });
  }
  if (body.action !== "resend") return refuse("bad_action", 400, "Pick something to do.");
  await clearSims(env, row.booth_id, ["song_not_delivered"]);
  await readyToResend(env, row.id);
  const status = await deliverSong(env, { song: await songById(env, row.id), session: await sessionById(env, row.session_id), origin: url.origin, now });
  await note(env, acct, "song_resent", row.slug, { detail: { take: row.take_id, status } });
  return json({ ok: true, status, sent: status === "accepted", message: SAY[status] || SAY.failed });
});
export const onRequest = methods({ POST: post });
