// POST /api/admin/check { booth }: RUN FULL CHECK. Reads every part from the newest check-in (at most seconds old when the page is open), keeps the result.
import { newId } from "../../_lib/core/http.js";
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { runDiagnostics } from "../../_lib/admin/report.js";
import { findBooth, hqPost, note, refuse } from "../../_lib/admin/route.js";
import { saveRun } from "../../_lib/health/db.js";

const post = hqPost(async ({ env, body, acct, now }) => {
  const booth = await findBooth(env, body.booth);
  if (!booth) return refuse("unknown_booth", 404, "That booth does not exist.");
  if (booth.sample_health) return refuse("sample_booth", 409, "This is a made-up sample booth. There is nothing to check.");
  const { health, checks } = await runDiagnostics(env, booth, now);
  await saveRun(env, { id: newId("run"), booth_id: booth.id, results: JSON.stringify(checks), now: now.toISOString() });
  await note(env, acct, "full_check", booth.slug, { detail: { state: health.state } });
  const bad = checks.filter((c) => c.status === "problem").length;
  const unknown = checks.filter((c) => c.status === "unknown").length;
  const summary = [bad ? `${bad} problem${bad === 1 ? "" : "s"} found.` : "No problems found.", unknown ? `${unknown} part${unknown === 1 ? "" : "s"} could not be checked yet.` : null].filter(Boolean).join(" ");
  return json({ ok: true, health, checks, message: summary });
});
export const onRequest = methods({ POST: post });
