// Team invites and sign-in links: make one, mail it, and the page where the person sets their own password.
// The link holds a random 256-bit token; only its SHA-256 is stored. The person types their own password on the page; nobody
// else ever sees or sets it. Mail goes through core/mail.js (TEST: subject, allow-list, daily cap); when it cannot be sent the
// owner who asked is shown the link once so the team is never locked out by a mail setting.
import { sendMail } from "../core/mail.js";
import { b64urlEncode, newId, sha256Hex } from "../core/http.js";
import * as db from "./db.js";

export const INVITE_HOURS = 72;
export const MIN_PASSWORD = 12;
export const ROLES = ["hq_owner", "hq_support", "hq_viewer", "venue_owner", "venue_manager"];
export const ROLE_WORDS = {
  hq_owner: "Owner: sees everything at headquarters, can change anything and manage the team",
  hq_support: "Support: runs headquarters and fixes booths; cannot manage the team or see payouts",
  hq_viewer: "Viewer: looks at headquarters, changes nothing, sees no customer contact details",
  venue_owner: "Bar owner: their own bar's dashboard, price, contests and payouts",
  venue_manager: "Bar manager: runs their own bar's dashboard; never sees payouts",
};
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export const tokenHash = (token) => sha256Hex(`team-invite:${token}`);
export const newToken = () => b64urlEncode(crypto.getRandomValues(new Uint8Array(32)));

export function readPerson(body) {
  const email = String(body.email || "").trim().toLowerCase();
  const name = String(body.name || "").trim().replace(/\s+/g, " ");
  if (!EMAIL.test(email) || email.length > 254) return { error: "bad_email", message: "That email does not look right." };
  if (name.length < 1 || name.length > 80) return { error: "bad_name", message: "Add their name (up to 80 characters)." };
  return { email, name };
}

// kind 'invite': a new person. kind 'reset': a new link for someone who has an account (account = their row).
export async function makeLink(env, { by, kind, email, name, role, venue_id = null, account = null, origin, now = new Date() }) {
  const token = newToken();
  const created_at = now.toISOString();
  const expires_at = new Date(now.getTime() + INVITE_HOURS * 3600 * 1000).toISOString();
  const id = newId("inv");
  await db.revokeLiveFor(env, email, created_at);
  await db.insertInvite(env, { id, token_hash: await tokenHash(token), kind, email, name, role, venue_id, account_id: account ? account.id : null, invited_by: by.id, created_at, expires_at });
  const link = `${origin}/invite/${token}`;
  const hours = INVITE_HOURS;
  const text = kind === "reset"
    ? `${by.name} sent you a new sign-in link for the Top Barz booth team.\n\nSet a new password here (one use, good for ${hours} hours):\n${link}\n\nIf you did not expect this, ignore it: nothing changes until the link is opened.`
    : `${by.name} invited you to the Top Barz booth team as: ${ROLE_WORDS[role]}.\n\nSet your own password here (one use, good for ${hours} hours):\n${link}\n\nIf you did not expect this, ignore it: nothing changes until the link is opened.`;
  let status = "failed";
  try {
    status = (await sendMail(env, { to: email, subject: kind === "reset" ? "your new sign-in link" : "you are invited to the booth team", text, kind: "staff", is_sample: 0, now })).status;
  } catch { status = "failed"; }
  try { await db.setMailStatus(env, id, status); } catch { /* the link still works */ }
  return { id, mail_status: status, expires_at, link: status === "accepted" ? null : link };
}

export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
export const shell = (title, body, status = 200) => new Response(
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><meta name="color-scheme" content="dark light"><title>${esc(title)}</title><link rel="stylesheet" href="/css/booth.css"></head>` +
    `<body><main class="shell login"><h1 class="shell-title">Top Barz booth</h1>${body}</main></body></html>`,
  { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex, nofollow", "referrer-policy": "no-referrer" } });

// One answer for every dead link (unknown, used, revoked, expired): the page never says which.
export const deadLink = () => shell("This link is not valid", `<p class="shell-sub">This link has already been used or has expired.</p><p class="form-error" role="alert">Ask the person who invited you for a new one.</p><a class="link-btn" href="/login?step=account">Sign in</a>`, 410);

export function invitePage(invite, { error = null } = {}) {
  const reset = invite.kind === "reset";
  return shell(reset ? "Set a new password" : "Join the team",
    `<p class="shell-sub">${reset ? "Set a new password" : `Welcome, ${esc(invite.name)}`}</p>` +
    `<p>${esc(invite.email)}${reset ? "" : `<br><small>${esc(ROLE_WORDS[invite.role])}</small>`}</p>` +
    (error ? `<p class="form-error" role="alert">${esc(error)}</p>` : "") +
    `<form class="card" method="post"><label class="field"><span>New password (at least ${MIN_PASSWORD} characters)</span><input type="password" name="password" autocomplete="new-password" minlength="${MIN_PASSWORD}" required></label>` +
    `<label class="field"><span>Type it again</span><input type="password" name="again" autocomplete="new-password" minlength="${MIN_PASSWORD}" required></label>` +
    `<button class="btn" type="submit">${reset ? "Save password and sign in" : "Create my account"}</button></form>`);
}

export function passwordProblem(password, again, email) {
  if (typeof password !== "string" || password.length < MIN_PASSWORD) return `Use at least ${MIN_PASSWORD} characters.`;
  if (password.length > 200) return "That password is too long.";
  if (password !== again) return "The two passwords are not the same.";
  if (password.toLowerCase() === String(email).toLowerCase()) return "Your password cannot be your email.";
  return null;
}
