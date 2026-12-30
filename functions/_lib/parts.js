// The site's switchable parts (Scooter, 14 Dec 2026: separate previews, none waiting on another). Each has
// one name, and `PARTS_ON` in wrangler.toml says which are on, per environment:
//   search       the "Find a song by artist" box on the voting page
//   reactions    emoji reactions under comments (functions/api/reactions.js)
//   voter-prize  the voter prize on the voting page, the holiday rules and the privacy note
//   analytics    Google Analytics on the public pages, and its line in the privacy note
//   top-voted    an optional "Top Voted" order button on the voting page (the default stays shuffled)
// The server writes the parts that are on onto the page (<html data-parts="…">); the page's scripts read
// them there. They are never in /api/state, which is one cached answer for everyone.
//
// Off production, ?preview=<part> shows that part alone and a cookie carries the choice from page to page;
// ?preview=all, or opening the address fresh, shows everything that is on. Production ignores both.
import { HOLIDAY_PATH, holidayOn, nyeOn } from "./party.js";
import { VOTER_PRIZE } from "./voter-prize.js";

export const PARTS = ["search", "reactions", "voter-prize", "analytics", "top-voted"];
const COOKIE = "tbz_preview";

// Only an environment that says it is not production may choose: an unset APP_ENV is production.
export const canPreview = (env) => env?.APP_ENV === "preview" || env?.APP_ENV === "local";

// The one part a person asked to see alone, or null for everything.
export function previewChoice(env, request) {
  if (!canPreview(env) || !request) return null;
  const url = new URL(request.url);
  const known = (name) => (PARTS.includes(name) ? name : null);
  if (url.searchParams.has("preview")) return known(url.searchParams.get("preview"));
  // The bare address opened from an email or typed in is "everything together", whatever was looked at before.
  if (url.pathname === "/" && ["none", "cross-site"].includes(request.headers.get("sec-fetch-site"))) return null;
  return known(new RegExp(`(?:^|;\\s*)${COOKIE}=([a-z-]+)`).exec(request.headers.get("cookie") ?? "")?.[1]);
}

// → the Set of parts that are on for this request.
export function partsOf(env, request) {
  const on = String(env?.PARTS_ON ?? "").split(/\s+/).filter((p) => PARTS.includes(p));
  const only = previewChoice(env, request);
  return new Set(only ? on.filter((p) => p === only) : on);
}

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const html = { html: true };
const after = (markup) => ({ element(el) { el.after(markup, html); } });

// What the privacy note says about Google Analytics (both versions of the note, CultureCon's and the party's).
export const NYE_ANALYTICS_PRIVACY = `<li>Google Analytics counts visits and song plays. It sets a cookie, and it sees which page you opened, which site you came from, your type of device and your rough location. We do not send it your name, email, phone number, city, codes or private song links. To opt out, switch on Global Privacy Control in your browser, or use <a href="https://tools.google.com/dlpage/gaoptout" rel="noopener">Google's opt-out add-on</a>.</li>`;
export const ANALYTICS_PRIVACY = `<li>Google Analytics counts visits and song plays. It sets a cookie, and it sees which page you opened, which site you came from, your type of device and your rough location. When a song plays on the voting page, it also gets that song's public link name. We do not send it your name, email, phone number, city, codes, comments, or private song links. To opt out, switch on Global Privacy Control in your browser, or use <a href="https://tools.google.com/dlpage/gaoptout" rel="noopener">Google's opt-out add-on</a>.</li>`;

const BAR = [["all", "Everything", "/?preview=all"], ["search", "Artist search", "/?preview=search"], ["reactions", "Comment reactions", "/?preview=reactions"], ["voter-prize", "Voter prize", "/?preview=voter-prize"], ["analytics", "Analytics privacy note", "/privacy?preview=analytics"]];
const previewBar = (only, home = "/") => `<nav class="preview-bar" aria-label="Previews"><p>Preview, not the live site. Showing:</p><ul>${BAR.map(([key, label, href]) => `<li><a href="${href.replace(/^\/\?/, `${home}?`)}"${key === (only ?? "all") ? ' aria-current="true"' : ""}>${label}</a></li>`).join("")}</ul></nav>`;

const voterPrizeRules = () => `<section id="tbz-voter-prize" class="voter-prize-rules"><h2>${esc(VOTER_PRIZE.rulesTitle)}</h2>${VOTER_PRIZE.rules.map((p) => `<p>${esc(p)}</p>`).join("")}${VOTER_PRIZE.review.length ? `<ul class="for-review">${VOTER_PRIZE.review.map((r) => `<li>For review: ${esc(r)}</li>`).join("")}</ul>` : ""}</section>`;

// A public page as the asset server has it, never its "304, use your copy": the copy a browser kept may be
// from before a part was switched on, under an unchanged etag.
export function freshPage(context) {
  const headers = new Headers(context.request.headers);
  headers.delete("if-none-match");
  headers.delete("if-modified-since");
  return context.next(new Request(context.request, { headers }));
}

// Every PUBLIC page goes through here last; the staff pages (/team, /upload) and the two printed signs
// never do. With nothing on (and no preview), the page is passed through untouched.
export function withParts({ env, request }, res) {
  if (res.status !== 200 || !(res.headers.get("content-type") ?? "").includes("text/html")) return res;
  const on = partsOf(env, request);
  // On the NYE night, the preview bar and the voter prize belong to the December 13 pages alone.
  const url = new URL(request.url);
  const nye = nyeOn(env) && !url.pathname.startsWith("/holiday-") && !url.searchParams.has("holiday");
  const preview = canPreview(env) && !nye;
  if (!on.size && !preview) return res;
  const headers = new Headers(res.headers);
  headers.delete("content-length");
  headers.delete("etag");
  headers.set("cache-control", preview ? "no-store" : "no-cache");
  const page = new HTMLRewriter().on("html", { element(el) { el.setAttribute("data-parts", [...on].join(" ")); } });
  if (on.has("analytics")) {
    page.on("head", { element(el) { el.append('<script type="module" src="/js/analytics.js"></script>', html); } })
      .on("#tbz-privacy-services", { element(el) { el.append(nye ? NYE_ANALYTICS_PRIVACY : ANALYTICS_PRIVACY, html); } });
  }
  // The voter prize belongs to the holiday contest: with the party off there is nothing to add it to.
  if (on.has("voter-prize") && holidayOn(env) && !nye) {
    page.on(".intro .lede", after(`<p class="voter-prize">${esc(VOTER_PRIZE.line)}</p>`))
      .on("#tbz-prize-title", { element(el) { el.setInnerContent(VOTER_PRIZE.prizesTitle); } })
      .on('section[aria-labelledby="tbz-prize-title"] p', after(`<p>${esc(VOTER_PRIZE.line)}</p><p class="foot-links"><a href="/holiday-rules#tbz-voter-prize">${esc(VOTER_PRIZE.more)}</a></p>`))
      .on("#tbz-rules-7", { element(el) { el.before(voterPrizeRules(), html); } })
      .on("#tbz-privacy-results", { element(el) { el.setInnerContent(VOTER_PRIZE.privacy); } });
  }
  if (preview) {
    const only = previewChoice(env, request);
    page.on("body", { element(el) { el.prepend(previewBar(only, nyeOn(env) ? HOLIDAY_PATH : "/"), html); } });
    const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
    headers.append("set-cookie", `${COOKIE}=${only ?? ""}; Path=/; HttpOnly; SameSite=Lax${secure}${only ? "" : "; Max-Age=0"}`);
  }
  return page.transform(new Response(res.body, { status: res.status, headers }));
}
