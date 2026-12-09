// The holiday party's shared words (Scooter, 17 Nov 2026, his revision list of 18 Nov: "Event names
// use "&": Dick & Jane's and Blitz & Bubbles", and his decisions of 19 Nov: "Voting closes Friday,
// November 27 at 11:59pm Eastern. Restore the countdown with the cutoff date and time visible",
// "Use "Prize details TBD" for now"). Sequoia, 9 Dec 2026: voting opens 12 PM 13 Dec and closes 11:59 PM PT
// 17 Dec (the team can move either end on /team), shown in Pacific time; "prize is discounted brunch at
// dick & jane courtesy of Blitz & Bubbles". The partner logos are white versions of the marks Scooter sent (scripts/make-partner-logos.mjs),
// sized by visual weight rather than one shared height (his note: 20 to 46 px each, none reading
// bigger than the rest), in one row under "in partnership with".
export const HOLIDAY = {
  title: "Top Barz Christmas Party",
  // The dates: the party is Sunday, December 13 (18 Nov 2026). Voting opens and closes when the
  // team's window says (/team; the default is PARTY_VOTING_STARTS_AT and PARTY_VOTING_ENDS_AT in
  // functions/_lib/config.js), and the pages say both in this zone (Sequoia, 9 Dec 2026: "11:59pm PT").
  dates: {
    party: "Sunday, December 13",
    zone: "America/Los_Angeles",
  },
  // The prize line (Sequoia, 9 Dec 2026), the venue spelled as the site spells it.
  prize: "Prize: a discounted brunch at Dick & Jane's, courtesy of Blitz & Bubbles.",
  partnersWith: "in partnership with",
  // height: on a desktop; mobile: on a phone (px). Order as Scooter wrote it.
  partners: [
    { name: "Flow Music", src: "/img/partners/flow-music.png", width: 601, height: 270, desktop: 46, mobile: 38 },
    { name: "Dick & Jane's", src: "/img/partners/dick-and-janes.png", width: 578, height: 270, desktop: 42, mobile: 36 },
    { name: "Blitz & Bubbles", src: "/img/partners/blitz-and-bubbles.png", width: 782, height: 270, desktop: 30, mobile: 26 },
  ],
  // The voting page while the party is on (Scooter's copy direction, 17 Nov 2026).
  home: {
    lede: "Our first-ever Christmas party, Sunday, December 13, hosted at Dick & Jane's in partnership with Flow Music and Blitz & Bubbles. JUMP IN THE BOOTH and make a Christmas jingle. Below are the songs recorded: vote and comment on your favorites.",
    tracksTitle: "THE CHRISTMAS JINGLES:",
    // Under each song's name: who made it (Scooter, 20 Nov 2026). {names} is "Carla & Ken".
    byLine: "by {names}",
    emptyNote: "The jingles are on their way out of the booth. Come back to listen, vote, and send your favorite to your people.",
    // Before voting opens: when it opens, in Pacific time, from the window ({when}: "Sunday, December
    // 13 at 12:00 PM Pacific"; formatEndsLine). Without a time to give (a page before its first answer), the
    // party night alone.
    notOpenRefusal: "Voting opens {when}.",
    notOpenFallback: "Voting opens on the party night, Sunday, December 13.",
    notOpen: "",
    galleryLabel: "Holiday GIFs and photos from the party",
    photoAlt: "Top Barz Christmas party, photo",
    footMark: "Top Barz",
    rulesLink: "Official contest rules",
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
