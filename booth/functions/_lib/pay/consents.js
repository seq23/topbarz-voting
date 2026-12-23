// The exact words a customer agrees to at checkout. The page shows these strings and the order saves them verbatim, with a hash, a
// version and the time (the consents table), so what was agreed can always be shown. Change a word = a new version.
import { sha256Hex } from "../core/http.js";

export const CONSENT_VERSION = "test-2026-12-23";

export const CONSENTS = [
  {
    kind: "recording_terms",
    required: true,
    wording: "I agree to be recorded, and Top Barz may store my song to send it to me. It stays private unless I share it.",
  },
  { kind: "age_21", required: true, wording: "I am 21 or older." },
  { kind: "marketing", required: false, wording: "Send me offers from Top Barz and this venue (optional)." },
];

export const PRIVACY_LINE = "We'll use your email to send your song. We won't send you promos unless you say yes.";

export const consentView = () => CONSENTS.map(({ kind, required, wording }) => ({ kind, required, wording }));

// Every kind is kept with a yes or a no. Returns { error } when a required one is missing.
export function readConsents(body) {
  const given = body && typeof body === "object" ? body : {};
  const out = {};
  for (const c of CONSENTS) {
    out[c.kind] = given[c.kind] === true;
    if (c.required && !out[c.kind]) return { error: `consent_${c.kind}` };
  }
  return { value: out };
}

export async function consentRows(given) {
  return Promise.all(CONSENTS.map(async (c) => ({ kind: c.kind, wording: c.wording, wording_hash: await sha256Hex(c.wording), version: CONSENT_VERSION, given: given?.[c.kind] ? 1 : 0 })));
}
