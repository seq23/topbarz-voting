// /terms, /refunds and /privacy. One version and one DRAFT mark for all three, from policies.js; the words are only changed there
// and here, together. Every sentence says what the booth does today, so a change in behaviour changes the sentence.
import { readMeta } from "../core/db.js";
import { esc, shell } from "../team/invite.js";
import { POLICY } from "./policies.js";

// The public contact is typed by an owner on the Go live page and kept in the database, never in this repo. Until one is saved,
// or when it cannot be read, the page names no address, and the checklist row keeps real money off.
export const CONTACT_KEY = "support_email";
const contactLine = async (env) => {
  const email = await readMeta(env, CONTACT_KEY).catch(() => null);
  return email ? `<p data-contact>Questions: <a href="mailto:${esc(email)}">${esc(email)}</a></p>` : "<p data-contact>Questions: ask the team at the bar.</p>";
};

export const PAGES = {
  terms: {
    title: "Terms",
    lines: [
      "You are buying one turn in the Top Barz booth at the bar where you pay. Top Barz sells it, not the bar.",
      "You must be 21 or older.",
      "Your code works once, at this booth, until the time shown.",
      "Your words are yours. You are responsible for them. Do not use someone else's song, name or private details.",
      "We may remove a song that breaks these rules or the law.",
      "Staff may refuse a turn for safety. If you have not started, you get your money back.",
      "Everyone inside the booth must agree to be recorded and be 21 or older. The person paying confirms that the others agreed.",
    ],
  },
  refunds: {
    title: "Refunds",
    lines: [
      "If the booth fails, or you did not get your turn because of us, choose a new turn or a full refund.",
      "If you have not used your code, ask within 24 hours for a full refund.",
      "Once you finish a recording, the sale is final unless the booth or the song file failed.",
      "Refunds go to the card you used. Banks often take several days.",
      "Nothing here limits rights the law gives you.",
    ],
  },
  privacy: {
    title: "Privacy",
    lines: [
      "We keep your name, email, recording and order so we can run your turn and send your song.",
      "Stripe handles your card. We never see the full number.",
      "The bar sees your first name and song title with its sales. It gets your email only if you ticked the offers box.",
      "We do not sell your details.",
      "Your song link works for a limited number of days, written in the email with it.",
      "You can delete your song and details from your song page.",
      "We keep the payment record, without your name or email, for tax and disputes.",
    ],
  },
};

export async function policyPage(env, kind) {
  const page = PAGES[kind];
  const draft = POLICY.draft ? `<p class="form-error" data-draft>DRAFT, not yet approved.${env.BOOTH_MODE === "test" ? " The booth is in test: no real money is taken." : ""}</p>` : "";
  const others = Object.entries(PAGES).filter(([k]) => k !== kind).map(([k, p]) => `<a href="/${k}">${p.title}</a>`).join(" &middot; ");
  return shell(page.title,
    `<h2 class="shell-sub">${esc(page.title)}</h2>${draft}${page.lines.map((line) => `<p>${esc(line)}</p>`).join("")}` +
    `${await contactLine(env)}<p class="muted small">Version ${esc(POLICY.version)}</p><p class="tap-link">${others}</p>`);
}
