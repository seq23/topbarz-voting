// Song links and the song email. "Sent" is only ever said after the mail service accepts the message.
import { makePass } from "../core/auth.js";
import { recordEvent } from "../core/events.js";
import { sendMail } from "../core/mail.js";
import { requireIntSetting } from "../core/settings.js";
import { simsAt } from "../health/db.js";
import { claimSend, setSongEmail, songById, waitForUpload } from "./db.js";
import { songEmail } from "./rules.js";

export async function songLink(env, song, origin, now = new Date()) {
  const days = await requireIntSetting(env, "song_link_days", { booth_id: song.booth_id, venue_id: song.venue_id });
  return { days, url: `${origin}/s/${song.id}?pass=${await makePass(env, { s: song.id }, now, days * 86400)}` };
}

// waiting_upload: they asked for it before the file arrived; the upload route calls this again when it lands.
export async function deliverSong(env, { song, session, origin, now = new Date() }) {
  if (song.email_status === "accepted") return "accepted";
  if (!song.mix_key) {
    if (!(await waitForUpload(env, song.id))) return "sending";
    // The file can land between reading the song and writing "waiting": the upload saw nothing to send, so look once more.
    song = await songById(env, song.id);
    if (!song.mix_key) return "waiting_upload";
  }
  if (!(await claimSend(env, song.id))) return "sending";
  let status = "failed";
  try {
    const { url, days } = await songLink(env, song, origin, now);
    // The simulated "song not delivered" fault sends nothing and is written down as failed, like a real refusal.
    if (!(await simsAt(env, song.booth_id)).includes("song_not_delivered")) status = (await sendMail(env, { kind: "song", to: session.customer_email, ...songEmail({ name: session.customer_name, title: song.title, venue_name: song.venue_name, url, days }), is_sample: song.is_sample, now })).status;
  } finally {
    await setSongEmail(env, song.id, status, status === "accepted" ? now.toISOString() : null);
  }
  await recordEvent(env, { venue_id: song.venue_id, booth_id: song.booth_id, type: status === "accepted" ? "song_sent" : "song_not_sent", detail: { session_id: session.id, status }, is_sample: song.is_sample, now: now.toISOString() });
  return status;
}
