// topbarz-mailer: sends ONE code email through Cloudflare Email Service for the voting site's Pages
// Functions (service binding MAILER; functions/_lib/verify.js). Pages Functions cannot hold a
// send_email binding, so this Worker holds it. No route and no workers.dev URL (wrangler.toml):
// nothing on the internet can call it; only the voting project's binding can.
//
// It answers { ok: true, messageId } or { ok: false, code, sent } where `sent` is "no" (Cloudflare
// refused with a code that means nothing went out: safe to try another sender) or "unknown" (it may
// have gone out: the caller never sends a second one). The caller decides the fallback.

// The one address this Worker sends from. wrangler.toml allowed_sender_addresses repeats it, so a
// bug here still cannot send as anyone else (tests/mailer.test.mjs checks they agree).
export const FROM = { email: "topbarz@mail.joinwestpeek.com", name: "Top Barz Voting" };

// Cloudflare's documented error codes that mean the message was NOT accepted
// (developers.cloudflare.com/email-service/api/send-emails/workers-api, "Error handling").
// E_INTERNAL_SERVER_ERROR and any code not listed here stay "unknown".
export const NOT_SENT_CODES = new Set([
  "E_VALIDATION_ERROR", "E_FIELD_MISSING", "E_TOO_MANY_RECIPIENTS", "E_TOO_MANY_ATTACHMENTS",
  "E_SENDER_NOT_VERIFIED", "E_SENDER_DOMAIN_NOT_AVAILABLE", "E_SENDER_DOMAIN_NOT_CONFIGURED",
  "E_EMAIL_SENDING_NOT_READY", "E_RECIPIENT_NOT_ALLOWED", "E_RECIPIENT_PLAN_RESTRICTED",
  "E_RECIPIENT_SUPPRESSED", "E_ACCOUNT_SUSPENDED", "E_CONTENT_TOO_LARGE", "E_RATE_LIMIT_EXCEEDED",
  "E_DAILY_LIMIT_EXCEEDED", "E_HEADER_NOT_ALLOWED", "E_HEADER_USE_API_FIELD", "E_HEADER_VALUE_INVALID",
  "E_HEADER_VALUE_TOO_LONG", "E_HEADER_NAME_INVALID", "E_HEADERS_TOO_LARGE", "E_HEADERS_TOO_MANY",
  "E_DELIVERY_FAILED",
]);

const MAX = { subject: 200, body: 20_000 };
const one = (to) => typeof to === "string" && to.length <= 254 && /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(to);
const reply = (obj, status = 200) => Response.json(obj, { status });

export default {
  async fetch(request, env) {
    if (request.method !== "POST") return reply({ ok: false, code: "method", sent: "no" }, 405);
    let msg;
    try { msg = await request.json(); } catch { return reply({ ok: false, code: "bad_json", sent: "no" }, 400); }
    // One recipient, plain strings, bounded: this is a code sender, not a mail relay.
    if (!msg || !one(msg.to) || typeof msg.subject !== "string" || !msg.subject || msg.subject.length > MAX.subject
      || typeof msg.text !== "string" || !msg.text || msg.text.length > MAX.body
      || typeof msg.html !== "string" || !msg.html || msg.html.length > MAX.body) {
      return reply({ ok: false, code: "bad_request", sent: "no" }, 400);
    }
    if (!env?.EMAIL || typeof env.EMAIL.send !== "function") return reply({ ok: false, code: "no_binding", sent: "no" }, 503);
    try {
      const res = await env.EMAIL.send({ to: msg.to, from: FROM, subject: msg.subject, text: msg.text, html: msg.html });
      return reply({ ok: true, messageId: res?.messageId ?? null });
    } catch (err) {
      const code = typeof err?.code === "string" ? err.code : "unknown";
      console.error("topbarz-mailer: send refused", code);
      return reply({ ok: false, code, sent: NOT_SENT_CODES.has(code) ? "no" : "unknown" }, 502);
    }
  },
};
