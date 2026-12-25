// GET /s/<song id>: the private song page. An id that is not a song (a door code, a guess) is a 404 page.
import { methods } from "../../_lib/core/router.js";
import { openPage } from "../../_lib/core/shell.js";
import { songById } from "../../_lib/session/db.js";
import { SONG_ID } from "../../_lib/session/rules.js";

async function get(context) {
  const id = String(context.params.id || "");
  return openPage(context, "song", "song", async () => SONG_ID.test(id) && songById(context.env, id));
}

export const onRequest = methods({ GET: get });
