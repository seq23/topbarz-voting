// GET /api/venue/beat?id=: the bar hears one beat on its own list. POST with an MP3 as the body uploads one (owner only; name,
// genre, bpm and agreed=1 in the address). It is stored privately and stays off everywhere until headquarters approves it.
import { json, newId } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { serveAudio } from "../../_lib/session/audio.js";
import { insertBeat, venueBeatFile } from "../../_lib/venue/db.js";
import { BEAT_LIMIT, BEAT_MAX_BYTES, RIGHTS_STATEMENT, beatType, isMp3 } from "../../_lib/venue/beats.js";
import { note, refuse, venueGet } from "../../_lib/venue/route.js";

const tooBig = () => refuse("too_large", 413, "That file is too big. Use an MP3 under 15 MB.");
const words = (value, max) => String(value || "").replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

export const onRequest = methods({
  GET: venueGet(async ({ request, env }, session) => {
    const row = await venueBeatFile(env, session, new URL(request.url).searchParams.get("id") || "");
    return row?.file_key ? serveAudio(env, request, row.file_key, null, beatType(row.file_key)) : refuse("unknown_beat", 404, "That beat is not on your list.");
  }),
  POST: venueGet(async ({ request, env }, session) => {
    const q = new URL(request.url).searchParams;
    const name = words(q.get("name"), 40), genre = words(q.get("genre"), 30);
    const bpm = q.get("bpm") ? Number(q.get("bpm")) : null;
    if (!name) return refuse("name_needed", 400, "Name the beat.");
    if (bpm !== null && !(Number.isInteger(bpm) && bpm >= 40 && bpm <= 240)) return refuse("bad_bpm", 400, "BPM is a whole number from 40 to 240, or leave it empty.");
    if (q.get("agreed") !== "1") return refuse("rights_needed", 400, "Tick the box about rights first.");
    const declared = Number(request.headers.get("content-length"));
    if (!Number.isFinite(declared) || declared <= 0 || declared > BEAT_MAX_BYTES) return tooBig();
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (bytes.length > BEAT_MAX_BYTES) return tooBig();
    if (!isMp3(bytes)) return refuse("not_an_mp3", 415, "That is not an MP3 file.");
    const id = newId("beat");
    const file_key = `beats/${id}.mp3`;
    // With no record a file could never be played, so the object written here, and nothing else, goes again when the record is not made.
    const drop = () => env.MEDIA.delete(file_key).catch(() => {});
    let made;
    try {
      await env.MEDIA.put(file_key, bytes, { httpMetadata: { contentType: "audio/mpeg" } });
      made = await insertBeat(env, session, { id, name, genre: genre || null, bpm, file_key, statement: RIGHTS_STATEMENT, limit: BEAT_LIMIT, now: new Date().toISOString() });
    } catch {
      await drop();
      return refuse("not_saved", 503, "We could not save that beat just now. Try again in a minute.");
    }
    if (!made) {
      await drop();
      return refuse("beat_limit", 409, `You have ${BEAT_LIMIT} beats waiting or approved. Top Barz can take one down.`);
    }
    await note(env, session, "beat_uploaded", id, { name, bytes: bytes.length });
    return json({ ok: true, id, status: "waiting" });
  }, { ownerOnly: true }),
});
