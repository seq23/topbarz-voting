// GET /vote/<contest>: the page a voter's phone opens from the QR code. A pass for that contest (or the gate) opens it; nothing else.
import { json } from "../_lib/core/http.js";
import { methods } from "../_lib/core/router.js";
import { serveShell } from "../_lib/core/shell.js";
import { contestById } from "../_lib/contest/db.js";
import { CONTEST_ID } from "../_lib/contest/tally.js";

async function get(context) {
  const id = String(context.params.id || "");
  const contest = CONTEST_ID.test(id) ? await contestById(context.env, id) : null;
  if (!contest || contest.status === "draft") return json({ ok: false, error: "not_found" }, 404);
  return serveShell(context, "vote");
}

export const onRequest = methods({ GET: get });
