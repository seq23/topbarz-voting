// GET /api/admin/audio?take=&exp=&grant=: plays what /api/admin/listen allowed. The link works for the account that gave the reason, and nobody else.
import { hmacOk } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { songByTake } from "../../_lib/admin/db.js";
import { hqGet, refuse } from "../../_lib/admin/route.js";
import { serveAudio } from "../../_lib/session/audio.js";

const get = hqGet(async ({ env, request, url, acct, now }) => {
  const [take, exp, grant] = ["take", "exp", "grant"].map((k) => url.searchParams.get(k) || "");
  if (!/^\d+$/.test(exp) || Number(exp) * 1000 <= now.getTime() || !(await hmacOk(env.BOOTH_SESSION_SECRET, `listen.${acct.id}.${take}.${exp}`, grant))) return refuse("listen_first", 403, "Choose Play again.");
  const row = await songByTake(env, take);
  return row?.mix_key ? serveAudio(env, request, row.mix_key) : refuse("unknown_song", 404, "That song does not exist.");
});
export const onRequest = methods({ GET: get });
