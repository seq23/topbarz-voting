// The holiday party's shared words (Scooter, 17 Nov 2026, his revision list of 18 Nov: "Event names
// use "&": Dick & Jane's and Blitz & Bubbles"). Scooter's final Official Rules and Guest Recording
// Terms (sent 9 Dec 2026, 9:28 PM CT) win over every earlier note: "Voting opens 12:00pm ET on
// Dec 13 and closes 11:59pm PT on Dec 17". The prize is Sequoia's ruling of 10 Dec 2026 (below). The partner logos are white marks on the black (scripts/make-partner-logos.mjs; Google Flow
// Music's is the white lockup sent with the rules), sized by visual weight, in one row under "in
// partnership with".
export const HOLIDAY = {
  title: "Top Barz Christmas Party",
  // The dates: the party is Sunday, December 13 (18 Nov 2026). Voting opens and closes when the
  // window says (PARTY_VOTING_STARTS_AT and PARTY_VOTING_ENDS_AT in functions/_lib/config.js, which
  // the team can move on /team), and the pages say each end in the zone the official rules use:
  // it opens 12:00 PM Eastern and closes 11:59 PM Pacific (rules section 3).
  dates: {
    party: "Sunday, December 13",
    opensZone: "America/New_York",
    closesZone: "America/Los_Angeles",
  },
  // The prize line: Sequoia's ruling of 10 Dec 2026 ("the prize is brunch at Dick & Jane's ... whatever my
  // initial email says"); her first email (9 Dec 2026): "prize is discounted brunch at dick & jane courtesy
  // of Blitz & Bubbles". The same words are in Scooter's guest terms (section 6); his rules say "at the next
  // Blitz & Bubbles event", which is at Dick & Jane's (her ruling of 10 Dec 2026), so they agree.
  prize: "Prize: a discounted brunch at Dick & Jane's, courtesy of Blitz & Bubbles.",
  // The contest's two papers, linked from every guest page's footer while the party is on.
  papers: [
    { href: "/holiday-rules", text: "Official contest rules" },
    { href: "/holiday-terms", text: "Guest recording terms" },
  ],
  partnersWith: "in partnership with",
  // height: on a desktop; mobile: on a phone (px). Order as Scooter wrote it.
  partners: [
    { name: "Google Flow Music", src: "/img/partners/google-flow-music.png", width: 914, height: 96, desktop: 30, mobile: 20 },
    { name: "Dick & Jane's", src: "/img/partners/dick-and-janes.png", width: 578, height: 270, desktop: 42, mobile: 36 },
    { name: "Blitz & Bubbles", src: "/img/partners/blitz-and-bubbles.png", width: 782, height: 270, desktop: 30, mobile: 26 },
  ],
  // The voting page while the party is on (Scooter's copy direction, 17 Nov 2026).
  home: {
    lede: "Our first-ever Christmas party, Sunday, December 13, hosted at Dick & Jane's in partnership with Google Flow Music and Blitz & Bubbles. JUMP IN THE BOOTH and make a Christmas jingle. Below are the songs recorded: vote and comment on your favorites.",
    tracksTitle: "THE CHRISTMAS JINGLES:",
    // Under each song's name: who made it (Scooter, 20 Nov 2026). {names} is "Carla & Ken".
    byLine: "by {names}",
    emptyNote: "The jingles are on their way out of the booth. Come back to listen, vote, and send your favorite to your people.",
    // Before voting opens: when it opens, in Eastern time, from the window ({when}: "Sunday, December
    // 13 at 12:00 PM EST"; formatEndsLine). Without a time to give (a page before its first answer), the
    // party night alone.
    notOpenRefusal: "Voting opens {when}.",
    notOpenFallback: "Voting opens on the party night, Sunday, December 13.",
    notOpen: "",
    galleryLabel: "Holiday GIFs and photos from the party",
    photoAlt: "Top Barz Christmas party, photo",
    footMark: "Top Barz",
    rulesLink: "Official contest rules",
    // The voting page's short rules while the party is on: the official rules (sections 3 to 5) in brief.
    rules: [
      "A like is a vote. Like as many songs as you want.",
      "One like per song for each voter. Tap the heart again to take it back.",
      "A like counts once you confirm the 6-digit code sent to you.",
      "The eligible song with the most valid votes when voting closes is the potential winner, after review.",
    ],
    pageTitle: "Vote for your favorite Christmas jingle | Top Barz",
    // The page's own words before its script runs, and what a link preview shows (written into the
    // HTML on the server by functions/index.js while the party is on).
    description: "Vote for your favorite Christmas jingle recorded in the Top Barz booth at our first-ever Christmas party, Sunday, December 13, hosted at Dick & Jane's.",
    shareTitle: "Vote for your favorite Christmas jingle | Top Barz",
    shareDescription: "Christmas jingles recorded in the Top Barz booth at Dick & Jane's. Listen, like your favorite, and send it to your people.",
    imageAlt: "Top Barz. JUMP IN THE BOOTH. Vote for your favorite Christmas jingle.",
  },
  off: "Nothing on right now",
  offNote: "The holiday contest is not open yet. Follow Top Barz on Instagram to hear when it is.",
};
// The not-open words with the time in them, or the party night alone when there is no time to give.
export const notOpenWords = (when, { listen = false } = {}) => `${when ? HOLIDAY.home.notOpenRefusal.replace("{when}", when) : HOLIDAY.home.notOpenFallback}${listen ? " You can listen now; likes open then." : ""}`;
HOLIDAY.home.notOpen = notOpenWords("", { listen: true });
