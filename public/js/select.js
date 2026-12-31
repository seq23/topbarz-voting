// The select page (/select): hear the beats, pick one, done. The list, the player and the pick are
// beat-list.js (the NYE sign-up shows the same list); this adds the page's own words and credits.
import { createBeatList } from "./beat-list.js";
import { $, h } from "./dom.js";
import { cleanLinks, introParts } from "./pick.js";
import { COPY } from "./select-copy.js";

const els = {
  headline: $("tbz-select-headline"),
  intro: $("tbz-select-intro"),
  links: $("tbz-links"),
  linksTitle: $("tbz-links-title"),
  linksList: $("tbz-links-list"),
};

// ── The words (select-copy.js)
document.title = `${COPY.headline} | Top Barz`;
els.headline.textContent = COPY.headline;
els.intro.replaceChildren(...introParts(COPY.intro).map((p) => (p.url ? h("a", { href: p.url, rel: "noopener", text: p.text }) : p.text)));
const links = cleanLinks(COPY.links);
els.linksTitle.textContent = COPY.linksTitle;
els.linksList.replaceChildren(...links.map((l) => h("li", {},
  l.role ? h("span", { class: "credit-role", text: `${l.role}: ` }) : null,
  l.url ? h("a", { href: l.url, rel: "noopener", text: l.label }) : h("span", { text: l.label }))));
els.links.hidden = links.length === 0;

// NYE: the way into the booth line, before and after a pick (functions/select.js marks the page).
// A guest already in line lands on their place there.
$("tbz-get-in-line").hidden = document.documentElement.dataset.night !== "nye";

createBeatList().start();
