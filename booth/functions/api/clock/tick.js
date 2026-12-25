// POST /api/clock/tick: the scheduled Worker (booth/clock/) calls this every five minutes. The middleware lets it through only with
// the clock's token. A run that could not check something answers 500, so the Worker's own log shows red too.
import { tick } from "../../_lib/clock/run.js";
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";

async function post({ env, request }) {
  const run = await tick(env, new Date(), new URL(request.url).origin);
  return json(run, run.ok ? 200 : 500);
}

export const onRequest = methods({ POST: post });
