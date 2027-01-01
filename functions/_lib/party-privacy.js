// The privacy note while the holiday party is on (/privacy; functions/privacy.js writes it into the
// page). Server-only, so it never weighs on the voting page's scripts. Checked line by line against
// Scooter's final Official Rules (section 8) and Guest Recording Terms (sections 3, 4 and 7), 10 Dec 2026.
import { CONTACT_INBOX } from "./config.js";
export const PARTY_PRIVACY = {
  pageTitle: "Privacy note | Top Barz",
  description: "What the Top Barz Christmas party collects at sign-up and in the vote, why, and who sees it.",
  html: `<h1>Privacy note</h1>
  <p>This is the Top Barz Christmas party at Dick &amp; Jane's. Here is what we collect when you sign up for the booth and when you vote, and why.</p>
  <h2>When you sign up for the booth</h2>
  <ul>
    <li>Your name, phone number, email and city, and your Instagram if you give it. Everyone signs up on their own.</li>
    <li>Your answers to any extra questions the Top Barz team adds to the sign-up. Only the signed-in team sees them.</li>
    <li>You tick one box: you are 18 or older and agree to the <a href="/holiday-terms">guest recording terms</a>. We keep when you ticked it and which terms were on the page.</li>
    <li>We use them to run the line, to text you when it is your turn, to put your song with the right people, to run the contest and to reach the winner.</li>
    <li>The signed-in Top Barz team sees your name, phone, email, city and Instagram on the line. A team member texts you from their own phone when it is your turn.</li>
    <li>Your phone and email are never shown on the site. Next to a song, people see first names only.</li>
    <li>Your details stay in this site's own database. They are not sold. Signing up does not add you to Google Flow Music's, Dick &amp; Jane's or Blitz &amp; Bubbles' marketing lists. If you win, Top Barz arranges the prize with you and Blitz &amp; Bubbles.</li>
    <li>In the booth, Google Flow Music and Top Barz may film, photograph and record your session, as the <a href="/holiday-terms">guest recording terms</a> say.</li>
  </ul>
  <h2>When you enter a song</h2>
  <ul>
    <li>We keep who ticked "Enter the contest" and when, and which version of the rules was on the page.</li>
    <li>Once a song is in the contest, anyone can hear it on the voting page. Anyone on a song can also switch on Share, which gives it a link that anyone who has it can open, in the contest or not. Otherwise only the people on it can hear it, after entering the 6-digit code we email them. Typing a song's code never puts anyone on the song.</li>
  </ul>
  <h2>When you vote</h2>
  <ul>
    <li>Your name, email and city, the first time you like, comment or share, and whether you ticked "Send me Top Barz updates" (it starts unticked).</li>
    <li>We use them to count your vote (one like per song for each email), to email you a 6-digit code so we know the email is yours, <span id="tbz-privacy-results">to send contest results,</span> to spot unfair voting, and to send updates only if you ticked the box.</li>
    <li>Your first name shows next to a comment you post. Nothing else.</li>
    <li>A scrambled form of your network address limits repeat sign-ups; the address itself is not stored.</li>
  </ul>
  <h2>Other services</h2>
  <ul id="tbz-privacy-services">
    <li>The site is served by Cloudflare.</li>
    <li>Code emails are sent by Cloudflare Email Service, or by Resend if Cloudflare cannot send one; whichever sends it is given your email address to deliver the code.</li>
    <li>GIFs come from GIPHY: a GIF search is sent to GIPHY, and a GIF loads from GIPHY's servers.</li>
  </ul>
  <h2>Questions, or want your details removed?</h2>
  <p>Email <a href="mailto:${CONTACT_INBOX}">${CONTACT_INBOX}</a>, or message <a href="https://www.instagram.com/topbarz.xyz" rel="noopener">@topbarz.xyz</a> on Instagram.</p>
  <p>The contest's <a href="/holiday-rules">official rules</a> say how entries and votes are used (section 8).</p>
  <p><a class="btn btn-small" href="/">Back to the vote</a></p>`,
};

// The NYE night's note (30 Dec 2026): the same sign-up and songs, no vote and no contest. Checked line by
// line against the NYE guest recording terms (public/nye-terms.html).
export const NYE_PRIVACY = {
  pageTitle: "Privacy note | Top Barz",
  description: "What Top Barz at Dumbo House on New Year's Eve collects at sign-up, why, and who sees it.",
  html: `<h1>Privacy note</h1>
  <p>This is Top Barz at Dumbo House on New Year's Eve. Here is what we collect when you sign up for the booth and record, and why.</p>
  <h2>When you sign up for the booth</h2>
  <ul>
    <li>Your name, phone number, email and city, and your Instagram if you give it. Everyone signs up on their own.</li>
    <li>Your answers to any extra questions the Top Barz team adds to the sign-up. Only the signed-in team sees them.</li>
    <li>You tick one box: you are 18 or older and agree to the <a href="/nye-terms">guest recording terms</a>. We keep when you ticked it and which terms were on the page.</li>
    <li>We use them to run the line, to text you when it is your turn and to put your song with the right people.</li>
    <li>The signed-in Top Barz team sees your name, phone, email, city and Instagram on the line. A team member texts you from their own phone when it is your turn.</li>
    <li>Your phone and email are never shown on the site. Next to a song, people see first names only.</li>
    <li>Your details stay in this site's own database. They are not sold.</li>
    <li>In the booth, Top Barz may film, photograph and record your session, and use that and your recording in its marketing, as the <a href="/nye-terms">guest recording terms</a> say.</li>
  </ul>
  <h2>When you claim a song after recording</h2>
  <ul>
    <li>If nobody is on your song yet, you give your name and email with its code and tick the same box: you are 18 or older and agree to the <a href="/nye-terms">guest recording terms</a>. We keep your name, your email, when you ticked it and which terms were on the page. No code is emailed at this step.</li>
    <li>We use them to put your song with you. The Top Barz team can see them. Next to a song, people see first names only; your email is never shown to anyone else on the site. Your details are not sold.</li>
  </ul>
  <h2>Your song</h2>
  <ul>
    <li>The people on a song open it with its code and their email. Any of them can switch on Share, which gives it a link that anyone who has it can open. Typing a song's code alone never puts anyone on the song.</li>
  </ul>
  <h2>Other services</h2>
  <ul id="tbz-privacy-services">
    <li>The site is served by Cloudflare.</li>
    <li>Code emails are sent by Cloudflare Email Service, or by Resend if Cloudflare cannot send one; whichever sends it is given your email address to deliver the code.</li>
  </ul>
  <h2>Questions, or want your details removed?</h2>
  <p>Email <a href="mailto:${CONTACT_INBOX}">${CONTACT_INBOX}</a>, or message <a href="https://www.instagram.com/topbarz.xyz" rel="noopener">@topbarz.xyz</a> on Instagram.</p>
  <p><a class="btn btn-small" href="/">Back to Top Barz</a></p>`,
};
