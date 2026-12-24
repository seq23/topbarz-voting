// POST /api/lost/code { email }: mail a 6-digit code, if that address has anything here. The answer never says which.
import { refuse, requestCode } from "../../_lib/customers/lost.js";
import { readJson } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";

async function post(context) {
  const body = await readJson(context.request);
  if (body.error) return refuse(body.error, body.error === "too_large" ? 413 : 400, "That could not be read. Try again.");
  return requestCode(context, body.value.email);
}
export const onRequest = methods({ POST: post });
