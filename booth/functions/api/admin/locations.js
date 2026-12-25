// GET /api/admin/locations?view=: the contact book. A viewer sees that a contact exists, never who it is.
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { ZONES } from "../../_lib/admin/add-bar.js";
import { locationList } from "../../_lib/admin/report.js";
import { hqGet } from "../../_lib/admin/route.js";

const get = hqGet(async ({ env, acct, sample }) => json({ ok: true, me: { role: acct.role }, zones: ZONES, locations: await locationList(env, { sample, role: acct.role }) }));
export const onRequest = methods({ GET: get });
