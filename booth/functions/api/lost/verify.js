// POST /api/lost/verify { email, code }: the right code gives this browser half an hour with that address's own songs.
import { makeMeCookieValue } from "../../_lib/core/auth.js";
import { cookieHeader, json, readJson } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { badCode, checkCode, ME_COOKIE, ME_SECONDS, refuse } from "../../_lib/customers/lost.js";

async function post({ env, request }) {
  const body = await readJson(request);
  if (body.error) return refuse(body.error, body.error === "too_large" ? 413 : 400, "That could not be read. Try again.");
  const email = await checkCode(env, body.value.email, body.value.code);
  if (!email) return badCode();
  const res = json({ ok: true });
  res.headers.append("set-cookie", cookieHeader(ME_COOKIE, await makeMeCookieValue(env, email), { maxAgeSeconds: ME_SECONDS, url: new URL(request.url) }));
  return res;
}
export const onRequest = methods({ POST: post });
