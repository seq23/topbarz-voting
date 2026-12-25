// Email through Resend. Live mode (production only) sends to the person, with no "TEST:", only the kinds in LIVE_KINDS, and
// under its own daily cap; receipts and refund receipts are Stripe's. Rules in test mode (panel decision on test mail):
//   * the subject always starts "TEST:" so nobody mistakes it for a real receipt;
//   * a recipient must be on BOOTH_EMAIL_ALLOW (comma list of addresses or @domains), else the mail is NOT sent: status team_only;
//   * at most 20 accepted emails a day (counted from email_log, UTC day), else status cap;
//   * no key or sender configured: status unconfigured; a failed send or an unreadable log: status failed (never "accepted").
// The recipient is stored only as a SHA-256 hash.
import { countAcceptedEmailsSince, logEmail } from "./db.js";
import { newId, sha256Hex } from "./http.js";

export const DAILY_EMAIL_CAP = 20;
export const LIVE_DAILY_EMAIL_CAP = 90;
// Your turn, a finished song, a lost-song code, and mail to the booth's own staff. No marketing send exists.
export const LIVE_KINDS = ["turn", "song", "code", "staff"];

const liveMail = (env) => env.BOOTH_MODE === "live" && env.APP_ENV === "production";
const capFor = (env) => (liveMail(env) ? LIVE_DAILY_EMAIL_CAP : DAILY_EMAIL_CAP);
export const DEFAULT_ENDPOINT = "https://api.resend.com/emails";

export function allowed(to, allowList) {
  const addr = String(to || "").trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(addr)) return false;
  const entries = String(allowList || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  return entries.some((e) => (e.startsWith("@") ? addr.endsWith(e) : addr === e));
}

const utcDayStart = (now) => `${now.toISOString().slice(0, 10)}T00:00:00.000Z`;

// Whether any mail could leave at all right now. The answer never depends on the recipient, so a page may say it to anyone.
export async function mailReady(env, now = new Date()) {
  if (!(env.BOOTH_MODE === "test" || liveMail(env)) || !env.RESEND_API_KEY || !env.BOOTH_EMAIL_FROM) return false;
  try {
    return (await countAcceptedEmailsSince(env, utcDayStart(now))) < capFor(env);
  } catch {
    return false;
  }
}

export async function sendMail(env, { to, subject, text, html, kind, is_sample, now = new Date() }) {
  const live = liveMail(env);
  if (!live && env.BOOTH_MODE !== "test") return { status: "failed", reason: "mail_closed" };
  if (is_sample !== 0 && is_sample !== 1) throw new Error("MAIL_NEEDS_IS_SAMPLE");
  if (live && !LIVE_KINDS.includes(kind)) return { status: "failed", reason: "kind_not_sent_live" };
  const fullSubject = live ? subject : `TEST: ${subject}`;
  const iso = now.toISOString();
  const to_hash = await sha256Hex(String(to || "").trim().toLowerCase());
  const log = (status) => logEmail(env, { id: newId("eml"), to_hash, subject: fullSubject, status, now: iso, is_sample });

  // Made-up sample rows never leave as real mail.
  if (live && is_sample === 1) return { status: "failed", reason: "sample_data" };
  if (!live && !allowed(to, env.BOOTH_EMAIL_ALLOW)) {
    try { await log("team_only"); } catch { /* the mail was not sent either way */ }
    return { status: "team_only" };
  }
  if (!env.RESEND_API_KEY || !env.BOOTH_EMAIL_FROM) return { status: "unconfigured" };

  let sentToday;
  try {
    sentToday = await countAcceptedEmailsSince(env, utcDayStart(now));
  } catch {
    return { status: "failed", reason: "log_unreadable" }; // cannot prove the cap, so do not send
  }
  if (sentToday >= capFor(env)) {
    try { await log("cap"); } catch { /* nothing was sent */ }
    return { status: "cap" };
  }

  let ok = false;
  try {
    const res = await fetch(env.BOOTH_RESEND_ENDPOINT || DEFAULT_ENDPOINT, {
      method: "POST",
      headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({ from: env.BOOTH_EMAIL_FROM, to: [String(to).trim()], subject: fullSubject, text, html }),
    });
    ok = res.ok;
  } catch {
    ok = false;
  }
  try { await log(ok ? "accepted" : "failed"); } catch { /* the send result still stands */ }
  return ok ? { status: "accepted" } : { status: "failed", reason: "send_failed" };
}
