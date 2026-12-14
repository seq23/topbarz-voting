// The voter prize (Scooter, 14 Dec 2026: "One eligible voter will also win a discounted brunch at Dick &
// Jane's, courtesy of Top Barz ... separate from the winning-track prize. Add the 60-day redemption window
// ... Leave when it starts, the drawing, and eligibility marked for review"). Every word of it, in one
// place. Server-only: the pages carry it only where the `voter-prize` part is on (parts.js), so none of it
// reaches production before then, not even inside a script. Not in the team's words editor: it has to
// match the official rules.
// `review` is what is still open. While it holds anything, the part cannot be switched on in production
// (tests/parts.test.mjs). When Scooter settles them: write them into `rules`, empty `review`, switch the
// part on in wrangler.toml, and give the rules a new RULES_VERSION (party.js): their text changed.
export const VOTER_PRIZE = {
  line: "Voter prize: one eligible voter will win a discounted brunch at Dick & Jane's, courtesy of Top Barz.",
  prizesTitle: "The prizes",
  more: "Voter prize details",
  rulesTitle: "Voter prize (separate from the winning-track prize)",
  rules: [
    "One eligible voter will win a discounted brunch at Dick & Jane's, courtesy of Top Barz. This voter prize is separate from the winning-track prize. Sections 5 and 6 cover the winning-track prize only, and the voter prize does not affect votes, scoring or the winning track.",
    "The voter prize must be redeemed within sixty (60) days.",
  ],
  review: [
    "when the 60 days start",
    "how the voter is drawn",
    "which voters are eligible",
    "how and when the voter is notified and announced",
  ],
  // In the privacy note, in place of "to send contest results,".
  privacy: "to send contest results and to reach the voter-prize winner,",
};
