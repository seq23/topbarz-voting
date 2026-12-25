// POST /api/admin/add-bar { name, city, state, timezone, booth_name, price_cents, recording_seconds, share_percent, hours }:
// an owner adds a bar and its booth. It starts with sales paused; headquarters opens it from the booth's own page.
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { addBar, readBar } from "../../_lib/admin/add-bar.js";
import { beatsAt } from "../../_lib/admin/db.js";
import { hqPost, note, refuse } from "../../_lib/admin/route.js";

export const onRequest = methods({
  POST: hqPost(async ({ env, body, acct, now }) => {
    const { value, error, message, field } = readBar(body);
    if (error) return refuse(error, 400, message, { field });
    const made = await addBar(env, value, { by: acct.id, now });
    if (made.error) return refuse(made.error, 409, made.message, { field: made.field });
    if (!made.created) return json({ ok: true, created: false, booth: made.slug, message: `${value.name} is already added. Nothing new was made.` });
    await note(env, acct, "bar_added", made.slug, { detail: value });
    const noBeats = (await beatsAt(env, made.slug)) === 0 ? " It has no beats yet, so add one from the bar's own account before you open sales." : "";
    return json({ ok: true, created: true, booth: made.slug,
      message: `${value.name} is added and closed: sales are paused until you open them. The booth screen is /booth/${made.slug}.${noBeats}` });
  }, { ownerOnly: true }),
});
