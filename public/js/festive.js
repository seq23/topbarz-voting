// The party look (Scooter, 17 Nov 2026, with his preview notes): string lights across the top (gold and
// white on the NYE night, 30 Dec 2026) and the
// Top Barz logo at its usual size, on the guest pages, only while the party is switched on
// (GET /api/party). On the voting page it also swaps the CultureCon words for the party's
// (party-copy.js). Off, every page is exactly as it was. The lights are drawn in CSS and stand still for
// anyone who turns motion off. No partner logos (30 Dec 2026).
import { h } from "./dom.js";
import { HOLIDAY } from "./party-copy.js";

// → false (no party), "holiday" or "nye" (the NYE night: same party, no contest).
export async function partyOn() {
  try {
    const res = await fetch("/api/party", { headers: { accept: "application/json" }, credentials: "same-origin" });
    if (!res.ok) return false;
    const data = await res.json();
    return data?.on === true ? (data.night === "nye" ? "nye" : "holiday") : false;
  } catch {
    return false;
  }
}

// The voting page's words while the party is on: no CultureCon anywhere.
function dressHome() {
  const set = (id, text) => { const el = document.getElementById(id); if (el) el.textContent = text; };
  const lede = document.querySelector(".intro .lede");
  if (!lede || !document.getElementById("tbz-tracks-title")) return;
  // The server already wrote the party's words into the page (functions/index.js).
  if (document.documentElement.dataset.dressed === "server") return;
  const H = HOLIDAY.home;
  document.title = H.pageTitle;
  lede.textContent = H.lede;
  set("tbz-tracks-title", H.tracksTitle);
  set("tbz-notopen-note", H.notOpen);
  const empty = document.querySelector("#tbz-empty p:not(.empty-title)");
  if (empty) empty.textContent = H.emptyNote;
  for (const id of ["tbz-gallery", "tbz-strip", "tbz-lightbox"]) document.getElementById(id)?.setAttribute("aria-label", H.galleryLabel);
  // The prize (HOLIDAY.prize; Sequoia, 9 Dec 2026). The end lines are
  // app.js's, from /api/state.
  const prize = document.querySelector('section[aria-labelledby="tbz-prize-title"] p');
  if (prize) prize.textContent = HOLIDAY.prize;

  for (const el of document.querySelectorAll(".foot-mark")) el.textContent = H.footMark;
}

// The night's papers, one tap from every guest page's footer while the party is on (Scooter's final
// rules and terms, 9 Dec 2026). A page that already links them (/join, the voting page) is left as it is.
export function footLinks(doc = document, night = "holiday") {
  const links = doc.querySelector(".foot .foot-links");
  const papers = night === "nye" ? [{ href: "/nye-terms", text: "Recording terms" }] : HOLIDAY.papers;
  if (!links || doc.querySelector(`.foot a[href="${papers[0].href}"]`)) return;
  links.append(...papers.map((p) => h("a", { href: p.href, text: p.text })));
}

export function dressUp(night = "holiday") {
  // /holiday-party keeps December 13's lights and papers, also on the NYE night.
  const here = location.pathname.startsWith("/holiday-") ? "holiday" : night;
  document.documentElement.classList.add("is-holiday");
  if (here === "nye") document.documentElement.dataset.night = "nye";
  const top = document.querySelector(".top");
  if (!top || top.querySelector(".lights")) return;
  const bulbs = Array.from({ length: 24 }, (_, i) => h("span", { class: `bulb bulb-${i % 4}` }));
  top.prepend(h("div", { class: "lights", "aria-hidden": "true" }, bulbs));
  footLinks(document, here);
  dressHome();
}

// Ask once; dress the page up if the party is on. → whether it is.
export async function festive() {
  const night = await partyOn();
  if (night) dressUp(night);
  return night;
}
