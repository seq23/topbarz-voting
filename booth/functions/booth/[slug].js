// GET /booth/<slug>: the kiosk shell: the door (js/door.js) and the recording screens (js/session/).
// An unknown slug is a 404 page a person can read; the page itself holds nothing private (it asks /api/state and /api/device/* for the rest).
import { methods } from "../_lib/core/router.js";
import { openPage } from "../_lib/core/shell.js";
import { boothBySlug } from "../_lib/state/db.js";

async function get(context) {
  const slug = String(context.params.slug || "");
  return openPage(context, "booth", "booth", async () => /^[a-z0-9][a-z0-9-]{0,60}$/.test(slug) && boothBySlug(context.env, slug));
}

export const onRequest = methods({ GET: get });
