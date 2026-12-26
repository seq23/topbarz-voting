// "I lost my song": prove the address with a 6-digit code, then see the songs or delete the details. The answer is the same whether
// or not the address has anything here, so the page never tells anyone who has been to a booth.
import { ME_COOKIE, ME_SECONDS, verifyMeCookie } from "../core/auth.js";
import { hmac, hmacOk, json, newId, parseCookies, sha256Hex } from "../core/http.js";
import { mailReady, sendMail } from "../core/mail.js";
import { requireIntSetting } from "../core/settings.js";
import { EMAIL } from "../pay/quote.js";
import { addLostCode, hasOrders, spendTry, useCode } from "./db.js";

export const refuse = (error, status, message) => json({ ok: false, error, message }, status);
// How long headquarters has to act on an ask to be deleted. The page says it to the person, so it is a promise.
export const ASK_DAYS = 7;
export const cleanEmail = (v) => {
  const e = String(v || "").trim().toLowerCase();
  return e.length <= 200 && EMAIL.test(e) ? e : null;
};

export const SENT_SAY = "If that address has a song here, a code is on its way. It works for {minutes} minutes.";
const TEST_SAY = " In TEST mode, email only goes to the team.";
const BAD_CODE = "That code did not work. Check it, or ask for a new one.";
export { ME_COOKIE, ME_SECONDS };

function sixDigits() {
  const n = new Uint32Array(1);
  do crypto.getRandomValues(n); while (n[0] >= 4294000000); // no digit is more likely than another
  return String(n[0] % 1000000).padStart(6, "0");
}
const codeText = (email_hash, code) => `lost.${email_hash}.${code}`;

export function codeEmail({ code, minutes }) {
  const text = `Your Top Barz code is ${code}\n\nType it on the lost song page. It works for ${minutes} minutes.\nIf you did not ask for it, ignore this email: nothing happens without the code.`;
  const html = `<p>Your Top Barz code is</p><p style="font-size:32px;font-weight:700;letter-spacing:6px;margin:8px 0">${code}</p><p>Type it on the lost song page. It works for ${minutes} minutes.</p><p>If you did not ask for it, ignore this email: nothing happens without the code.</p>`;
  return { subject: "Your Top Barz code", text, html };
}

export async function requestCode({ env, request, waitUntil }, email, now = new Date()) {
  const addr = cleanEmail(email);
  if (!addr) return refuse("bad_email", 400, "Type the email you used at the booth.");
  if (!(await mailReady(env, now, "code"))) return refuse("mail_down", 503, "We cannot send email right now, so we cannot send a code. Try again later.");
  const [minutes, perAddress, perNetwork] = await Promise.all(["lost_code_minutes", "lost_codes_per_address_hour", "lost_codes_per_network_hour"].map((k) => requireIntSetting(env, k)));
  const email_hash = await sha256Hex(addr);
  const known = await hasOrders(env, addr);
  const code = sixDigits();
  const added = await addLostCode(env, {
    id: newId("lst"), email_hash, net_hash: await sha256Hex(`lost:${request.headers.get("cf-connecting-ip") || "unknown"}`),
    code_hash: known ? await hmac(env.BOOTH_SESSION_SECRET, codeText(email_hash, code)) : null,
    now: now.toISOString(), expires_at: new Date(now.getTime() + minutes * 60000).toISOString(), since: new Date(now.getTime() - 3600000).toISOString(), perAddress, perNetwork,
  });
  if (!added) return refuse("too_many", 429, "Too many codes were asked for. Wait an hour and try again.");
  // Sent after the answer, so a known address takes no longer to answer than an unknown one.
  if (known) waitUntil(sendMail(env, { to: addr, ...codeEmail({ code, minutes }), kind: "code", is_sample: 0, now }).catch(() => {}));
  return json({ ok: true, message: SENT_SAY.replace("{minutes}", minutes) + (env.BOOTH_MODE === "test" ? TEST_SAY : "") });
}

// Returns the address when the code is right, else null.
export async function checkCode(env, email, code, now = new Date()) {
  const addr = cleanEmail(email);
  if (!addr || !/^\d{6}$/.test(String(code || "").trim())) return null;
  const email_hash = await sha256Hex(addr);
  const row = await spendTry(env, { email_hash, now: now.toISOString(), max: await requireIntSetting(env, "lost_code_tries") });
  if (!row?.code_hash || !(await hmacOk(env.BOOTH_SESSION_SECRET, codeText(email_hash, String(code).trim()), row.code_hash))) return null;
  return (await useCode(env, row.id, now.toISOString())) ? addr : null;
}
export const badCode = () => refuse("bad_code", 400, BAD_CODE);

export async function me({ env, request }) {
  return (await verifyMeCookie(env, parseCookies(request)[ME_COOKIE]))?.e || null;
}
export const notSignedIn = () => refuse("code_first", 401, "That took a while. Ask for a new code.");
