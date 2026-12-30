// GET / — the voting page. While the holiday party is on (HOLIDAY_EVENT, preview until Scooter says
// go live), the HTML itself carries the party's words: the title, the description and every link
// preview tag (link previews run no script), the gallery labels, the lede, the empty and not-open
// notes (with the opening time, in Eastern time), the foot mark, the end of voting in Pacific time, the
// short rules and the prize (Scooter's final official rules, 9 Dec 2026), both ends read from the team's window (/team) as /api/state reads them (the vote box's
// lighter words are public/js/gate.js's own). Not one "CultureCon" is left
// in what the server sends (tests/party.test.mjs). Off (production), the page is served untouched.
// The words come from public/js/party-copy.js, the same object the page's own script uses, with any the
// team changed on /team laid over them (functions/_lib/words.js).
import { END_SETTING_SQL, START_SETTING_SQL, votingPhase } from "./_lib/config.js";
import { holidayOn, nyeOn } from "./_lib/party.js";
import { freshPage, withParts } from "./_lib/parts.js";
import { savedWords } from "./_lib/words.js";
import { HOLIDAY, notOpenWords } from "../public/js/party-copy.js";
import { formatEndsLine, rulesEndLine } from "../public/js/logic.js";

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const text = (value) => ({ element(el) { el.setInnerContent(value); } });
const attr = (name, value) => ({ element(el) { el.setAttribute(name, value); } });
const hide = { element(el) { el.setAttribute("hidden", ""); } };
const blank = { element(el) { el.setAttribute("hidden", ""); el.setInnerContent(""); } };

export function dressVotingPage(response, { startsAt = NaN, endsAt = NaN, words = {} } = {}) {
  const H = { ...HOLIDAY.home, ...words };
  const ends = Number.isFinite(endsAt) ? formatEndsLine(endsAt, HOLIDAY.dates.closesZone) : "";
  const opens = Number.isFinite(startsAt) ? formatEndsLine(startsAt, HOLIDAY.dates.opensZone) : "";
  return new HTMLRewriter()
    .on("html", { element(el) { el.setAttribute("class", "is-holiday"); el.setAttribute("data-dressed", "server"); } })
    .on("title", text(H.pageTitle))
    .on('meta[name="description"]', attr("content", H.description))
    .on('meta[property="og:title"]', attr("content", H.shareTitle))
    .on('meta[property="og:description"]', attr("content", H.shareDescription))
    .on('meta[property="og:image:alt"]', attr("content", H.imageAlt))
    .on('meta[name="twitter:title"]', attr("content", H.shareTitle))
    .on('meta[name="twitter:description"]', attr("content", H.shareDescription))
    .on("#tbz-gallery", attr("aria-label", H.galleryLabel))
    .on("#tbz-strip", attr("aria-label", H.galleryLabel))
    .on("#tbz-lightbox", attr("aria-label", H.galleryLabel))
    .on(".intro .lede", text(H.lede))
    // The party's end, in Pacific time, before the script runs (app.js keeps it in step with
    // /api/state and runs the countdown). No end set: those lines are hidden, their CultureCon words
    // gone too (hidden is not gone).
    .on("p.window", ends ? {} : hide)
    .on("#tbz-ends", text(ends))
    .on("#tbz-countdown-row", ends ? {} : hide)
    .on("#tbz-rule-ends", ends ? text(rulesEndLine(false, ends)) : blank)
    .on("#tbz-tracks-title", text(H.tracksTitle))
    .on("#tbz-notopen-note", text(notOpenWords(opens, { listen: true })))
    .on("#tbz-empty .empty-title", H.emptyTitle ? text(H.emptyTitle) : {})
    .on("#tbz-empty p:nth-of-type(2)", text(H.emptyNote))
    .on("#tbz-closed-note", H.closedNote ? text(H.closedNote) : {})
    .on('section[aria-labelledby="tbz-prize-title"] p', text(HOLIDAY.prize))
    // The short rules are the official rules in brief (CultureCon's lines are replaced, never left
    // beside them), and the official rules and the guest terms are one tap from where people vote.
    .on('section[aria-labelledby="tbz-rules-title"] li:not(#tbz-rule-ends)', { element(el) { el.remove(); } })
    .on("#tbz-rule-ends", { element(el) { el.before(H.rules.map((r) => `<li>${esc(r)}</li>`).join(""), { html: true }); } })
    .on('section[aria-labelledby="tbz-rules-title"] ul', { element(el) { el.after(`<p class="foot-links">${HOLIDAY.papers.map((p) => `<a href="${p.href}">${esc(p.text)}</a>`).join(" ")}</p>`, { html: true }); } })
    .on(".foot-mark", text(H.footMark))
    .transform(response);
}

// On the NYE night (functions/_lib/party.js nyeOn) the front page is the NYE landing (public/nye.html),
// and the voting page is at /holiday-party (functions/holiday-party.js).
export const onRequest = async (context) => withParts(context, nyeOn(context.env) ? await landing(context) : await votingPage(context));

// The asset server's copy of another page, asked for without the browser's "304, use your copy".
export function assetPage(context, pathname) {
  const headers = new Headers(context.request.headers);
  headers.delete("if-none-match");
  headers.delete("if-modified-since");
  return context.next(new Request(new URL(pathname, context.request.url), { method: context.request.method, headers }));
}

async function landing(context) {
  const res = await assetPage(context, "/nye");
  const headers = new Headers(res.headers);
  headers.delete("etag");
  headers.set("cache-control", "no-cache");
  return new Response(res.body, { status: res.status, headers });
}

export async function votingPage(context, res = null) {
  res ??= await freshPage(context);
  if (!holidayOn(context.env) || !(res.headers.get("content-type") ?? "").includes("text/html")) return res;
  // The window as the whole site reads it (the team's saved one, else the default); a database that
  // does not answer leaves the end lines to the page's script, which reads /api/state.
  let window = {};
  try {
    const [start, end] = await context.env.DB.batch([context.env.DB.prepare(START_SETTING_SQL), context.env.DB.prepare(END_SETTING_SQL)]);
    window = votingPhase(context.env, Date.now(), start.results?.[0] ?? null, end.results?.[0] ?? null);
  } catch (err) {
    console.error("voting page: window unread", err?.message ?? String(err));
  }
  const dressed = dressVotingPage(res, { ...window, words: await savedWords(context.env, "vote") });
  const headers = new Headers(dressed.headers);
  headers.delete("content-length");
  headers.delete("etag");
  headers.set("cache-control", "no-cache");
  return new Response(dressed.body, { status: dressed.status, headers });
}
