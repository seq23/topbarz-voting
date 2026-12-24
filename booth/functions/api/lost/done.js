// POST /api/lost/done: forget the proven address on this device (a shared phone at a bar).
import { cookieHeader, json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { ME_COOKIE } from "../../_lib/customers/lost.js";

async function post({ request }) {
  const res = json({ ok: true });
  res.headers.append("set-cookie", cookieHeader(ME_COOKIE, "", { clear: true, url: new URL(request.url) }));
  return res;
}
export const onRequest = methods({ POST: post });
