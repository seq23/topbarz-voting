// WHERE THE SITE LIVES. THE ONE PLACE the site's addresses and contact address are written (domain move,
// 18 Dec 2026: topbarz.xyz expired at GoDaddy on 13 Dec 2026 and is parked; Scooter bought topbarz.com).
// Both voting hosts serve the same site with the same behaviour: the one in SITE_HOST is the canonical one
// (link previews, the printed QR codes, the copy, the contact address); every host in LIVE_HOSTS is served and
// counted as the live site (analytics sends from any of them, never from a preview). To move back to .xyz when
// it is recovered, change SITE_HOST, MAIN_HOST and CONTACT_INBOX below and run `npm run sync-origin`;
// `npm test` fails if a static page still names a different address.
// Read by the browser (public/js/*.js), the Pages Functions (via functions/_lib/config.js) and the scripts.
export const SITE_HOST = "voting.topbarz.com";
export const SITE_ORIGIN = `https://${SITE_HOST}`;
export const LIVE_HOSTS = ["voting.topbarz.com", "voting.topbarz.xyz"];
// Hosts that send every visit to the same page on SITE_ORIGIN (Sequoia, 20 Dec 2026: "redirect everything to
// .com so there is no break in usage and flow and experience ... while leaving the possibility for .xyz to be
// re turned on in the future"). A temporary redirect (302/307), never a permanent one, so a browser never
// remembers it: to turn .xyz back on as a working twin, empty this list; nothing else changes.
export const REDIRECT_HOSTS = ["voting.topbarz.xyz"];
export const MAIN_HOST = "www.topbarz.com"; // the main site; it serves on both .com and .xyz
export const MAIN_SITE = `https://${MAIN_HOST}/`;
export const CONTACT_INBOX = "info@topbarz.com";
