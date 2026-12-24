// The bar owner's customer list: this bar's own visitors who ticked the offers box, and nobody else. GET shows it; POST is the
// download, so it is written down. The venue comes from the sign-in, never from the request.
import { scopedDb } from "../../_lib/core/db.js";
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { venueContacts } from "../../_lib/customers/db.js";
import { note, sampleOf, venueGet, venuePost } from "../../_lib/venue/route.js";

export const onRequest = methods({
  GET: venueGet(async ({ env, request }, session) => json({ ok: true, rows: await venueContacts(scopedDb(env, session), sampleOf(request.url)) }), { ownerOnly: true }),
  POST: venuePost(async ({ env }, session) => {
    const rows = await venueContacts(scopedDb(env, session), 0);
    await note(env, session, "customer_export", null, { people: rows.length });
    return json({ ok: true, rows });
  }, { ownerOnly: true }),
});
