// GET /api/lost/request: can a code be emailed right now, and what a delete removes. POST { email }: write down that this person
// asked to be deleted. Anyone can type any address, so nothing is deleted or emailed here: a person at headquarters does it. The
// answer is the same whether or not the address has anything here.
import { WHAT_GOES, WHAT_STAYS } from "../../_lib/customers/erase.js";
import { addDeleteAsk, openAskFor } from "../../_lib/customers/db.js";
import { ASK_DAYS, cleanEmail, refuse } from "../../_lib/customers/lost.js";
import { json, newId, readJson, sha256Hex } from "../../_lib/core/http.js";
import { mailReady } from "../../_lib/core/mail.js";
import { methods } from "../../_lib/core/router.js";
import { requireIntSetting } from "../../_lib/core/settings.js";

const get = async ({ env }) => json({ ok: true, code_by_email: await mailReady(env, new Date(), "code"), days: ASK_DAYS, goes: WHAT_GOES, stays: WHAT_STAYS });

async function post({ env, request }) {
  const body = await readJson(request);
  if (body.error) return refuse(body.error, body.error === "too_large" ? 413 : 400, "That could not be read. Try again.");
  const email = cleanEmail(body.value.email);
  if (!email) return refuse("bad_email", 400, "Type the email you used at the booth.");
  const email_hash = await sha256Hex(email);
  const saved = () => json({ ok: true, days: ASK_DAYS });
  if (await openAskFor(env, email_hash)) return saved();
  const now = new Date();
  const added = await addDeleteAsk(env, {
    id: newId("ask"), email, email_hash, net_hash: await sha256Hex(`ask:${request.headers.get("cf-connecting-ip") || "unknown"}`),
    now: now.toISOString(), since: new Date(now.getTime() - 3600000).toISOString(), perNetwork: await requireIntSetting(env, "lost_codes_per_network_hour"),
  }).catch(() => true);
  // Not added: the network is over its limit, or the same address was saved a moment ago.
  if (!added && !(await openAskFor(env, email_hash))) return refuse("too_many", 429, "Too many requests from this network. Wait an hour and try again.");
  return saved();
}

export const onRequest = methods({ GET: get, POST: post });
