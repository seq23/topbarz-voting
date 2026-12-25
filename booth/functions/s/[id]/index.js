// GET /s/<song id>: the private song page. An id that is not a song (a door code, a guess) is a plain 404.
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { serveShell } from "../../_lib/core/shell.js";
import { songById } from "../../_lib/session/db.js";
import { SONG_ID } from "../../_lib/session/rules.js";

async function get(context) {
  const id = String(context.params.id || "");
  if (!SONG_ID.test(id) || !(await songById(context.env, id))) return json({ ok: false, error: "not_found" }, 404);
  return serveShell(context, "song");
}

export const onRequest = methods({ GET: get });
