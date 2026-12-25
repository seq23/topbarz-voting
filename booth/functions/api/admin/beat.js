// GET /api/admin/beat: every beat with its rights record; ?id= plays one. POST { beat_id, action: approve | refuse | take_down,
// reason } decides. A takedown stops new recordings over the beat at once. No file is deleted.
import { audit } from "../../_lib/core/db.js";
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { allBeats, beatFileById, decideBeat } from "../../_lib/admin/db.js";
import { hqGet, hqPost, refuse } from "../../_lib/admin/route.js";
import { serveAudio } from "../../_lib/session/audio.js";
import { beatType } from "../../_lib/venue/beats.js";

const ACTIONS = { approve: { status: "approved", log: "beat_approved" }, refuse: { status: "refused", log: "beat_refused", reason: true }, take_down: { status: "taken_down", log: "beat_taken_down", reason: true } };

export const onRequest = methods({
  GET: hqGet(async ({ env, request, url, acct }) => {
    const id = url.searchParams.get("id");
    if (id === null) {
      const viewer = acct.role === "hq_viewer";
      return json({ ok: true, beats: (await allBeats(env)).map((b) => (viewer ? { ...b, agreed_email: null } : b)), can_decide: !viewer });
    }
    const row = await beatFileById(env, id);
    return row?.file_key ? serveAudio(env, request, row.file_key, null, beatType(row.file_key)) : refuse("unknown_beat", 404, "That beat has no file.");
  }),
  POST: hqPost(async ({ env, body, acct }) => {
    const action = Object.hasOwn(ACTIONS, body.action) ? ACTIONS[body.action] : null;
    if (!action) return refuse("unknown_action", 400, "Choose approve, refuse or take down.");
    const id = String(body.beat_id || "");
    const reason = String(body.reason || "").trim().slice(0, 200);
    if (action.reason && reason.length < 3) return refuse("reason_needed", 400, "Say why. The bar sees these words.");
    if (!(await decideBeat(env, { id, status: action.status, by: acct.id, reason: action.reason ? reason : null, now: new Date().toISOString() }))) return refuse("not_now", 409, "That beat has changed. Look again.");
    await audit(env, { actor_account_id: acct.id, actor_role: acct.role, action: action.log, target: `beat:${id}`, reason: action.reason ? reason : null });
    return json({ ok: true, status: action.status });
  }),
});
