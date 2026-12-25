// GET /vote/<contest>: the page a voter's phone opens from the QR code. A pass for that contest (or the gate) opens it; nothing else.
import { methods } from "../_lib/core/router.js";
import { openPage } from "../_lib/core/shell.js";
import { contestById } from "../_lib/contest/db.js";
import { CONTEST_ID } from "../_lib/contest/tally.js";

async function get(context) {
  const id = String(context.params.id || "");
  return openPage(context, "vote", "vote", async () => {
    const contest = CONTEST_ID.test(id) ? await contestById(context.env, id) : null;
    return contest && contest.status !== "draft";
  });
}

export const onRequest = methods({ GET: get });
