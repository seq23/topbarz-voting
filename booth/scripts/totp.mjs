// The six-digit code (RFC 6238: HMAC-SHA1, 30 s steps, 6 digits) for a base32 key, and the key's place on the setup page.
// Used by team-invite.mjs only for the never-set-up placeholder owner; tests/second-step.test.mjs proves it against the server.
import { createHmac } from "node:crypto";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function totp(key, now = Date.now()) {
  let bits = "";
  for (const ch of key.replace(/ /g, "")) {
    const v = ALPHABET.indexOf(ch);
    if (v === -1) throw new Error("not a base32 key");
    bits += v.toString(2).padStart(5, "0");
  }
  const bytes = Buffer.from((bits.match(/.{8}/g) || []).map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(now / 30000)));
  const h = createHmac("sha1", bytes).update(counter).digest();
  const o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1000000).padStart(6, "0");
}

// The setup key as the enrol page shows it, or null when the page is not the enrol page (the person already has a second step).
export const keyFromPage = (html) => (String(html).match(/<b translate="no">([A-Z2-7 ]{16,})<\/b>/) || [])[1] || null;
