// Email through Resend, in test mode only. Rules (panel decision on test mail):
//   * the subject always starts "TEST:" so nobody mistakes it for a real receipt;
//   * a recipient must be on BOOTH_EMAIL_ALLOW (comma list of addresses or @domains), else the mail is NOT sent: status team_only;
//   * at most 20 accepted emails a day (counted from email_log, UTC day), else status cap;
//   * no key or sender configured: status unconfigured; a failed send or an unreadable log: status failed (never "accepted").
// The recipient is stored only as a SHA-256 hash.
import { countAcceptedEmailsSince, logEmail } from "./db.js";
import { newId, sha256Hex } from "./http.js";

export const DAILY_EMAIL_CAP = 20;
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
  if (env.BOOTH_MODE !== "test" || !env.RESEND_API_KEY || !env.BOOTH_EMAIL_FROM) return false;
  try {
    return (await countAcceptedEmailsSince(env, utcDayStart(now))) < DAILY_EMAIL_CAP;
  } catch {
    return false;
  }
}

export async function sendMail(env, { to, subject, text, html, is_sample, now = new Date() }) {
  if (env.BOOTH_MODE !== "test") return { status: "failed", reason: "not_test_mode" };
  if (is_sample !== 0 && is_sample !== 1) throw new Error("MAIL_NEEDS_IS_SAMPLE");
  const fullSubject = `TEST: ${subject}`;
  const iso = now.toISOString();
  const to_hash = await sha256Hex(String(to || "").trim().toLowerCase());
  const log = (status) => logEmail(env, { id: newId("eml"), to_hash, subject: fullSubject, status, now: iso, is_sample });

  if (!allowed(to, env.BOOTH_EMAIL_ALLOW)) {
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
  if (sentToday >= DAILY_EMAIL_CAP) {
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
