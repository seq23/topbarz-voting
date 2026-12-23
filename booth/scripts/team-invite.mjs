#!/usr/bin/env node
// Invites one person to a booth environment through the Team API, signed in as the existing hq_owner. Usage:
//   cd ~/GitHub/boss-os && npm run -s vault:run -- node <repo>/booth/scripts/team-invite.mjs \
//     --base https://staging.topbarz-booth.pages.dev --email <address> [--name "<name>"] [--role hq_owner] [--venue <venue-id>]
// The gate password and the signing-in owner's password come from the environment (BOOTH_GATE_PASSWORD, BOOTH_HQ_OWNER_PASSWORD;
// `vault:run` injects them) and are never printed. The owner's address is BOOTH_HQ_OWNER_EMAIL, else the seed placeholder. The
// invitee's address is an argument and is never written anywhere by this script. It prints the status only: if the mail was not
// accepted it says so and prints the one-time link (the link is the invitee's own, shown to you because the mail did not go).
import { totp, keyFromPage } from "./totp.mjs";
const args = process.argv.slice(2);
const opt = (name, fallback = "") => { const i = args.indexOf(name); return i === -1 ? fallback : args[i + 1] ?? fallback; };
const base = opt("--base").replace(/\/+$/, "");
const email = opt("--email");
const role = opt("--role", "hq_owner");
const name = opt("--name");
const venue = opt("--venue");

if (!/^https:\/\//.test(base) || !email) { console.error("usage: team-invite --base https://<booth host> --email <address> [--name n] [--role r] [--venue id]"); process.exit(2); }
if (new URL(base).host === "topbarz-booth.pages.dev") {
  console.error("REFUSED: the production host is never invited by this script (staging.<project>.pages.dev or a PR preview only).");
  process.exit(2);
}
const gate = process.env.BOOTH_GATE_PASSWORD;
const pass = process.env.BOOTH_HQ_OWNER_PASSWORD;
if (!gate || !pass) { console.error("MISSING: BOOTH_GATE_PASSWORD and BOOTH_HQ_OWNER_PASSWORD must be in the environment (run under vault:run)."); process.exit(2); }
const ownerEmail = process.env.BOOTH_HQ_OWNER_EMAIL || "hq-owner@booth.invalid";

const jar = new Map();
const keep = (res) => { for (const c of res.headers.getSetCookie?.() || []) { const [kv] = c.split(";"); const i = kv.indexOf("="); jar.set(kv.slice(0, i), kv.slice(i + 1)); } };
const cookies = () => [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
async function call(path, init = {}) {
  const res = await fetch(base + path, { redirect: "manual", ...init, headers: { ...(init.headers || {}), cookie: cookies() } });
  keep(res);
  return res;
}
const form = (obj) => ({ method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(obj).toString() });

const g = await call("/login", form({ step: "gate", password: gate, next: "/" }));
if (g.status !== 303) { console.error(`SIGN_IN_FAILED at the gate (status ${g.status})`); process.exit(1); }
const a = await call("/login", form({ step: "account", email: ownerEmail, password: pass, next: "/" }));
const dest = a.headers.get("location") || "";
if (a.status !== 303 || dest.includes("e=")) { console.error(`SIGN_IN_FAILED at the account step (status ${a.status})`); process.exit(1); }
if (dest.startsWith("/second-step")) {
  // Headquarters needs a second step: the owner's current six-digit code from their authenticator app (BOOTH_HQ_OWNER_CODE).
  // Foot-gun: after --enrol-owner the key is discarded, so the next run needs BOOTH_HQ_OWNER_CODE (recovery: the deploy-side D1 reset in docs/BOOTH.md).
  let code = process.env.BOOTH_HQ_OWNER_CODE;
  if (!code && args.includes("--enrol-owner")) {
    // The seed placeholder owner has never set up a second step: this run does it, from the key on the page, so the first real
    // owner can be invited with no browser step and no ordering against a deploy. The key is used here and never printed or kept;
    // once the real owner is in, they can reset the placeholder's second step from the Team page.
    const page = await (await call("/second-step")).text();
    const key = keyFromPage(page);
    if (!key) { console.error("NEEDS_CODE: this owner already has a second step; set BOOTH_HQ_OWNER_CODE to the current six-digit code."); process.exit(2); }
    code = totp(key);
  }
  if (!code) { console.error("NEEDS_CODE: set BOOTH_HQ_OWNER_CODE to the owner's current six-digit code (or pass --enrol-owner for the never-set-up placeholder), then run again."); process.exit(2); }
  const s = await call("/second-step", form({ code }));
  if (s.status !== 303 || (s.headers.get("location") || "").includes("e=")) { console.error(`SIGN_IN_FAILED at the second step (status ${s.status}); the owner may need to set it up in a browser first.`); process.exit(1); }
}

const res = await call("/api/admin/team/invite", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ email, name, role, ...(venue ? { venue_id: venue } : {}) }),
});
const out = await res.json().catch(() => ({}));
if (!res.ok || out.ok !== true) { console.error(`INVITE_FAILED status ${res.status} ${out.error || ""}`); process.exit(1); }
console.log(`INVITED role ${role}; mail ${out.invite && out.invite.mail_status}; expires ${out.invite && out.invite.expires_at}`);
if (out.link) console.log(`Mail was not accepted, so the one-time link is: ${out.link}`);
