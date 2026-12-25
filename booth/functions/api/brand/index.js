// HQ only (the route policy gates /api/brand to HQ accounts; a read-only HQ viewer cannot write).
// GET: the challenges and how they stand. POST {...}: launch one. POST {end: <campaign>}: end it now.
// POST {new_report_link: <campaign>}: a fresh report address (the old one stops working).
// GET ?challenge=<campaign>: its entries, winner and prize. POST {challenge, disqualify: <entry>, reason} or {challenge, prize_status: <step>}.
import { audit } from "../../_lib/core/db.js";
import { json, readJson } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { activeBooths, challengeList, contestById, contestOfCampaign, endCampaign, setReportHash } from "../../_lib/contest/db.js";
import { hashReportToken, launchChallenge, newReportToken, readChallenge } from "../../_lib/contest/brand.js";
import { disqualify, markPrize, standing } from "../../_lib/contest/prize.js";

const refuse = (error, status, message) => json({ ok: false, error, message }, status);
const who = (data) => ({ actor_account_id: data?.auth?.acct?.id ?? null, actor_role: data?.auth?.acct?.role ?? "gate" });

async function challengeContest(env, id) {
  const row = await contestOfCampaign(env, String(id));
  return row ? contestById(env, row.id) : null;
}

async function get({ request, env }) {
  const one = new URL(request.url).searchParams.get("challenge");
  if (one !== null) {
    const contest = await challengeContest(env, one);
    return contest ? json({ ok: true, mode: "test", contest: await standing(env, contest, new Date()) }) : refuse("not_found", 404, "That challenge was not found.");
  }
  const [rows, booths] = await Promise.all([challengeList(env), activeBooths(env)]);
  return json({ ok: true, mode: "test", challenges: rows.map((r) => ({ ...r, booths: r.booths ? r.booths.split(", ") : [] })), booths });
}

async function post({ request, env, data }) {
  const body = await readJson(request);
  if (body.error) return refuse(body.error, body.error === "too_large" ? 413 : 400, "That could not be read. Try again.");
  const now = new Date();
  const iso = now.toISOString();
  if (body.value.disqualify !== undefined || body.value.prize_status !== undefined) {
    const contest = await challengeContest(env, body.value.challenge);
    if (!contest) return refuse("not_found", 404, "That challenge was not found.");
    const out = body.value.disqualify !== undefined;
    const by = who(data).actor_account_id;
    const done = out
      ? await disqualify(env, contest, { entry_id: body.value.disqualify, reason: body.value.reason, by, now })
      : await markPrize(env, contest, { status: String(body.value.prize_status), by, now });
    if (!done.ok) return refuse(done.error, done.status, done.message);
    await audit(env, { ...who(data), action: out ? "contest_entry_disqualified" : "contest_prize_marked", target: out ? String(body.value.disqualify) : contest.id,
      detail: out ? { contest: contest.id, reason: done.reason } : { status: String(body.value.prize_status) } });
    return json({ ok: true });
  }
  if (body.value.end !== undefined) {
    const id = String(body.value.end);
    if (!(await endCampaign(env, id, iso))) return refuse("not_live", 409, "That challenge is not running.");
    await audit(env, { ...who(data), action: "brand_ended", target: id });
    return json({ ok: true });
  }
  if (body.value.new_report_link !== undefined) {
    const id = String(body.value.new_report_link);
    const token = newReportToken();
    if (!(await setReportHash(env, id, await hashReportToken(token)))) return refuse("not_found", 404, "That challenge was not found.");
    await audit(env, { ...who(data), action: "brand_report_link_renewed", target: id });
    return json({ ok: true, report_path: `/brand/${token}` });
  }
  const wanted = readChallenge(body.value);
  if (wanted.error) return refuse(wanted.error, 400, wanted.message);
  const made = await launchChallenge(env, wanted.value, now);
  if (made.error) return refuse(made.error, made.error === "booth_busy" ? 409 : 400, made.message);
  await audit(env, { ...who(data), action: "brand_launched", target: made.value.campaign_id, detail: { booths: wanted.value.booths, hours: wanted.value.hours, paid_by: wanted.value.session_paid_by } });
  return json({ ok: true, ...made.value, report_note: "Shown once. Keep it; the page never shows it again." });
}

export const onRequest = methods({ GET: get, POST: post });
