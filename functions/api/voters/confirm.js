// POST /api/voters/confirm — Authorization: Bearer <voter token>; no body. The voting page's
// "Confirm my email" button (13 Dec 2026): a voter let in without a code (the day's codes had run
// out) is sent a 6-digit code at the email ON FILE for that token's voter, in one tap. The email is
// read from the voter's own row, never from the request, and is never in the answer (not even
// masked): on a shared phone the code goes only to the owner's inbox, and the person holding the
// phone learns nothing. The code is then entered at POST /api/voters/verify with the same token.
//
// Same rules as the gate's send (functions/_lib/verify.js): the daily budget, one address's share of
// it, the 60-second resend and the per-email hourly cap. Answers:
//   { verification: "code_sent", sent, resend_in_seconds, expires_in_seconds }  (sent: false = the
//     code sent under a minute ago is still good; nothing new went out)
//   { verification: "confirmed" }  the email has already entered its code: nothing to do
//   401 invalid_token, 409 verification_off, 429 resend_cooldown / code_limit,
//   503 code_unavailable (the budget is spent, or the mail service failed: never a pass).
import { VERIFICATION, verificationStatus } from "../../_lib/config.js";
import { HttpError, ipHash, json, route } from "../../_lib/http.js";
import { requireVoter } from "../../_lib/token.js";
import { newCode, releaseSendSlot, sendCode, storeCode, takeSendSlot } from "../../_lib/verify.js";

const unavailable = () => new HttpError(503, "code_unavailable", "We could not send your code right now. Try again in a little while. Your likes are kept.");

export const onRequest = route({
  async POST({ request, env }) {
    const voterId = await requireVoter(request, env);
    if (!verificationStatus(env).available) throw new HttpError(409, "verification_off", "Codes are not in use right now.");
    const db = env.DB;
    const voter = await db.prepare("SELECT id, email, verified FROM voters WHERE id = ?1").bind(voterId).first();
    if (!voter) throw new HttpError(401, "invalid_token", "Sign in again to continue.");
    if (voter.verified === 1) return json({ verification: "confirmed" });

    const nowS = Math.floor(Date.now() / 1000);
    const codeSent = (sent, resendIn, expiresIn) => json({ verification: "code_sent", sent, resend_in_seconds: resendIn, expires_in_seconds: expiresIn });
    const take = await takeSendSlot(env, voter.id, nowS, await ipHash(request, env));
    if (take.refused === "cooldown") {
      if (take.liveFor > 0) return codeSent(false, take.wait, take.liveFor);
      throw new HttpError(429, "resend_cooldown", `You can ask for a new code in ${take.wait} seconds.`, { retry_after_seconds: take.wait });
    }
    if (take.refused === "hourly") {
      const minutes = Math.ceil(take.wait / 60);
      throw new HttpError(429, "code_limit", `We have sent ${VERIFICATION.sendsPerEmailPerHour} codes to this email in the last hour. Use the newest one, or try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`, { retry_after_seconds: take.wait });
    }
    if (take.refused === "budget") throw unavailable();

    const code = newCode();
    const mail = await sendCode(env, voter.email, code);
    if (!mail.ok) {
      if (mail.sent === "no") await releaseSendSlot(db, take.slot);
      throw unavailable();
    }
    await storeCode(env, db, voter.id, code, nowS);
    return codeSent(true, VERIFICATION.resendCooldown, VERIFICATION.codeTtl);
  },
});
