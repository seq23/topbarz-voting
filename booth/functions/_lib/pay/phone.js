// One phone, told apart by a random cookie it is given when the pay page opens. Never an address: a whole bar can share one
// wifi. It only counts for a guest's own phone (the pass from the sign), never for the bar's iPad or staff. Clearing cookies
// gets a new phone, so this stops one person tapping, not a person set on it; the bar's "Not here" button clears those.
import { cookieHeader, parseCookies, randomToken, sha256Hex } from "../core/http.js";

const PHONE_COOKIE = "booth_phone";
const TOKEN = /^[A-Za-z0-9_-]{20,64}$/;
const KEPT_SECONDS = 30 * 24 * 3600;

const guest = (data) => data.auth?.kind === "pass";

export async function phoneOf(request, data) {
  const value = parseCookies(request)[PHONE_COOKIE];
  return guest(data) && TOKEN.test(value || "") ? sha256Hex(value) : null;
}

export function newPhoneHeaders(request, data) {
  if (!guest(data) || TOKEN.test(parseCookies(request)[PHONE_COOKIE] || "")) return {};
  return { "set-cookie": cookieHeader(PHONE_COOKIE, randomToken(24), { maxAgeSeconds: KEPT_SECONDS, url: request.url }) };
}
