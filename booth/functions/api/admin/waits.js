// POST /api/admin/waits { booth, access_code_minutes, unpaid_minutes, line_minutes }: the owner changes this booth's three waits.
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { findBooth, hqPost, note, refuse } from "../../_lib/admin/route.js";
import { newWaits, readWaits, saveWaits } from "../../_lib/admin/waits.js";

export const onRequest = methods({
  POST: hqPost(async ({ env, body, acct, now }) => {
    const booth = await findBooth(env, String(body.booth || ""));
    if (!booth) return refuse("unknown_booth", 404, "That booth does not exist.");
    const { values, error } = newWaits(body);
    if (error) return refuse("bad_wait", 400, error);
    await saveWaits(env, booth, values, now);
    await note(env, acct, "waits_changed", booth.slug, { detail: values });
    return json({ ok: true, message: "Saved. The new times are used from now.", waits: await readWaits(env, booth) });
  }, { ownerOnly: true }),
});
