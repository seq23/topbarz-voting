// /holiday-party: the December 13 voting page on the NYE night (Scooter, 30 Dec 2026: "Move the holiday
// party and its voting to voting.topbarz.com/holiday-party"). The same page and the same data, read only:
// voting closed on 17 Dec and the server refuses likes and comments after the close. Its own links (the
// canonical address, the link preview, the privacy note) say where it now is. Off the NYE night the
// voting page is at /, so this sends people there.
import { assetPage, votingPage } from "./index.js";
import { HOLIDAY_PATH, nyeOn } from "./_lib/party.js";
import { withParts } from "./_lib/parts.js";
import { SITE_ORIGIN } from "../public/js/site.js";

const attr = (name, value) => ({ element(el) { el.setAttribute(name, value); } });

export async function onRequest(context) {
  if (!nyeOn(context.env)) return new Response(null, { status: 302, headers: { location: "/", "cache-control": "no-store" } });
  const page = await votingPage(context, await assetPage(context, "/"));
  const moved = new HTMLRewriter()
    .on('link[rel="canonical"]', attr("href", `${SITE_ORIGIN}${HOLIDAY_PATH}`))
    .on('meta[property="og:url"]', attr("content", `${SITE_ORIGIN}${HOLIDAY_PATH}`))
    .on('a[href="/privacy"]', attr("href", "/privacy?holiday"))
    .transform(page);
  return withParts(context, moved);
}
