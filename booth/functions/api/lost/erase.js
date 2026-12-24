// POST /api/lost/erase { confirm: "delete" }: delete the proven address's recordings, entries, name and email. Runs at once.
import { cookieHeader, json, readJson } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { erasePerson, HOLD_SAY, WHAT_STAYS } from "../../_lib/customers/erase.js";
import { ME_COOKIE, me, notSignedIn, refuse } from "../../_lib/customers/lost.js";

async function post(context) {
  const { env, request } = context;
  const email = await me(context);
  if (!email) return notSignedIn();
  const body = await readJson(request);
  if (body.error || body.value.confirm !== "delete") return refuse("confirm_needed", 400, "Confirm that you want this deleted.");
  const out = await erasePerson(env, { email, asked_by: "customer" });
  if (out.status === "held") return refuse("held", 409, out.holds.map((h) => HOLD_SAY[h]).join(" "));
  if (out.status === "pending") return json({ ok: false, error: "not_finished", message: "Not finished yet. Your request is saved and we will keep trying. You can also press Delete again." }, 503);
  const res = json({ ok: true, message: out.status === "nothing" ? "There is nothing left under this email." : `Done. Your details are deleted. ${WHAT_STAYS}` });
  res.headers.append("set-cookie", cookieHeader(ME_COOKIE, "", { clear: true, url: new URL(request.url) }));
  return res;
}
export const onRequest = methods({ POST: post });
