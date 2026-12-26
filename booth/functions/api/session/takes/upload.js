// PUT /api/session/takes/upload?session=&take=&part=vocal|mix  body: a 16-bit WAV. Kept at live/<session>/<take>-<part>.wav.
// Sending it again is safe, and it is accepted after the session ends: a booth that lost its internet finishes the job later.
// A file that has arrived is never replaced: the same one again is fine, a different one is refused. When storage does not answer,
// nothing is marked as arrived and the booth, which keeps its copy, sends it again.
import { recordEvent } from "../../../_lib/core/events.js";
import { json } from "../../../_lib/core/http.js";
import { methods } from "../../../_lib/core/router.js";
import { simsAt } from "../../../_lib/health/db.js";
import { dropTake, savePart, songBySession, takeById } from "../../../_lib/session/db.js";
import { deliverSong } from "../../../_lib/session/deliver.js";
import { findSession, refuse } from "../../../_lib/session/load.js";
import { ID, MAX_WAV_BYTES, PARTS, readWav } from "../../../_lib/session/rules.js";

const fingerprint = async (bytes) => new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)).join();

async function put({ request, env }) {
  const url = new URL(request.url);
  const part = url.searchParams.get("part");
  const take_id = url.searchParams.get("take") || "";
  if (!PARTS.includes(part) || !ID.test(take_id)) return refuse("bad_request", 400);
  const session = await findSession(env, url.searchParams.get("session"));
  const take = session ? await takeById(env, take_id, session.id) : null;
  if (!take) return refuse("not_found", 404);
  if ((await simsAt(env, session.booth_id)).includes("upload_stuck")) return refuse("sim_upload_stuck", 503, "SIMULATED: this upload is stuck. Retry it from the admin page.");
  const length = Number(request.headers.get("content-length") || 0);
  if (length > MAX_WAV_BYTES) return refuse("too_large", 413);
  const buf = await request.arrayBuffer();
  if (buf.byteLength > MAX_WAV_BYTES) return refuse("too_large", 413);
  const wav = readWav(buf);
  if (!wav) return refuse("not_a_wav", 400);
  const key = `live/${session.id}/${take.id}-${part}.wav`;
  try {
    let old = await env.MEDIA.get(key);
    if (!old) {
      const saved = await env.MEDIA.put(key, buf, {
        onlyIf: new Headers({ "If-None-Match": "*" }),
        httpMetadata: { contentType: "audio/wav" },
      });
      if (!saved) {
        old = await env.MEDIA.get(key);
        if (!old) throw new Error("Saved recording disappeared before it could be compared");
      }
    }
    if (old && (await fingerprint(await old.arrayBuffer())) !== (await fingerprint(buf))) return refuse("already_saved", 409, "This take is already saved.");
  } catch {
    return refuse("storage_unavailable", 503, "The file could not be saved just now. It will be sent again.");
  }
  const now = new Date();
  await savePart(env, { take_id: take.id, part, key, duration_ms: part === "mix" ? wav.duration_ms : null, now: now.toISOString() });
  // Details deleted while this was arriving: what just landed goes too.
  if (!(await findSession(env, session.id))) {
    await env.MEDIA.delete(key);
    await dropTake(env, take.id);
    return refuse("not_found", 404);
  }
  const after = await takeById(env, take.id, session.id);
  if (after.state === "uploaded" && take.state !== "uploaded") await recordEvent(env, { venue_id: session.venue_id, booth_id: session.booth_id, type: "take_uploaded", detail: { session_id: session.id, attempt_no: take.attempt_no }, is_sample: take.is_sample, now: now.toISOString() });
  if (part === "mix") {
    const song = await songBySession(env, session.id);
    if (song && song.take_id === take.id && song.email_status === "waiting_upload") await deliverSong(env, { song, session, origin: url.origin, now });
  }
  return json({ ok: true, state: after.state });
}

export const onRequest = methods({ PUT: put });
