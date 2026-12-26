// The bar's dashboard. One answer every 2 seconds fills the page; the forms are built once, so typing is never wiped by an update.
import { api, h, money, poll, post, priceText, showTestLabel } from "/js/common.js";
import { startContest } from "/js/venue-contest.js";
import { ago, busiestLine, clockLabel, dollarsToCents, whenIn } from "/js/venue-format.js";
import { startCodes } from "/js/venue-codes.js";
import { startOpenHours } from "/js/venue-open.js";
import { startLook } from "/js/venue-look.js";
import { startBeats } from "/js/venue-beats.js";
import { startPayout } from "/js/venue-payout.js";
import { startCustomers } from "/js/venue-customers.js";
import { lineCard } from "/js/line-card.js";

showTestLabel();
const $ = (sel) => document.querySelector(sel);
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
let view = "live";
let seen = null; // feed lines already shown in this view, so only a new one glows
let stop = () => {};

function say(el, text, bad = false) { el.textContent = text; el.classList.toggle("is-bad", bad); }

function totalCard(title, t) {
  const row = (label, cents) => h("div", {}, h("dt", {}, label), h("dd", {}, money(cents)));
  return h("article", { class: "v-total", "data-total": title.toLowerCase().replace(/\s+/g, "-") },
    h("h3", {}, title), h("p", { class: "v-big" }, money(t.sales_cents)),
    h("dl", {}, row("Your share", t.venue_cents), row("Top Barz's share", t.platform_cents), t.venue_fee_cents ? row("Card fees", t.venue_fee_cents) : null,
      h("div", {}, h("dt", {}, "Sessions"), h("dd", { "data-sessions": true }, String(t.sessions)))));
}

function drawFeed(r) {
  const keys = r.feed.map((f) => `${f.at}|${f.text}`);
  const lines = r.feed.map((f, i) => h("li", { class: seen && !seen.has(keys[i]) ? "is-new" : null }, h("span", {}, f.text), h("time", { datetime: f.at }, ago(f.at, r.now))));
  $("[data-feed]").replaceChildren(...(lines.length ? lines : [h("li", {}, view === "sample" ? "No sample data is loaded yet." : "Nothing yet. The first sale shows up here by itself.")]));
  seen = new Set(keys);
}

function drawHours(hours) {
  $("[data-busiest]").textContent = busiestLine(hours);
  const top = Math.max(1, ...hours);
  $("[data-hours]").replaceChildren(...hours.map((n) => { const bar = h("i"); bar.style.height = `${(n / top) * 100}%`; return bar; }));
}

function drawSong(song) {
  const player = $("[data-player]");
  $("[data-song]").textContent = song ? `${song.title}, by ${song.name}${song.votes ? `. ${song.votes} ${song.votes === 1 ? "vote" : "votes"}` : ""}` : "No public songs yet. A song shows here once its singer makes it public.";
  const src = song ? `/api/venue/song?take=${encodeURIComponent(song.take)}&view=${view}` : "";
  if (!song) { player.pause(); player.hidden = true; player.removeAttribute("src"); }
  else if (player.getAttribute("src") !== src && player.paused) { player.src = src; player.hidden = false; }
}

// ── Booth status and the price: one card per booth, built once, then only its words change. ──
const cards = new Map();
function boothCard(b) {
  const words = h("span"); const pause = h("button", { type: "button", class: "btn btn-small btn-ghost" });
  // The guest line sits under the booth's own row in "Right now": it is what the bar acts on tonight.
  const queue = h("div"); let queued = "";
  const line = h("li", { "data-booth": b.slug }, h("div", { class: "v-status" }, h("div", {}, h("b", {}, b.name), words), pause), queue);
  const now = h("p", { class: "v-price-now", "data-price-now": b.slug }); const why = h("p", { class: "v-small" });
  const msg = h("p", { class: "v-msg", role: "status" }); const list = h("ul");
  const price = h("input", { name: "price", inputmode: "decimal", autocomplete: "off", required: true });
  const send = async (path, body, done) => {
    say(msg, "Saving.");
    const r = await post(path, body);
    say(msg, r.ok ? [done, r.warning].filter(Boolean).join(" ") : r.message || "That did not save. Check the internet and try again.", !r.ok);
    if (r.ok) refresh();
    return r.ok;
  };
  pause.addEventListener("click", async () => {
    pause.disabled = true;
    await send("/api/venue/pause", { booth: b.slug, paused: !card.data.paused }, card.data.paused ? "Sales are back on." : "Sales are paused. Anyone holding a code can still use it.");
    pause.disabled = false;
  });
  const cents = (text) => { const c = dollarsToCents(text); if (c === null) say(msg, "Type a price like 5 or 5.50.", true); return c; };
  const form = h("form", { class: "v-form", novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    const price_cents = cents(price.value);
    if (price_cents !== null && await send("/api/venue/price", { booth: b.slug, price_cents }, `Price set to ${priceText(price_cents)}. The booth shows it within 5 seconds.`)) price.value = "";
  } }, h("label", { class: "field" }, h("span", {}, "New price in dollars"), price), h("button", { class: "btn", type: "submit" }, "Set the price"));
  const field = (label, props) => h("label", { class: "field" }, h("span", {}, label), h("input", { required: true, ...props }));
  const happy = h("form", { class: "v-form", novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    const f = new FormData(happy);
    const price_cents = cents(f.get("price"));
    if (price_cents === null) return;
    if (await send("/api/venue/schedule", { booth: b.slug, name: f.get("name"), days: f.getAll("day"), start: f.get("start"), end: f.get("end"), price_cents }, "Happy hour saved.")) happy.reset();
  } }, field("Name", { name: "name", maxlength: "40", placeholder: "Happy hour" }),
    h("fieldset", { class: "v-days" }, h("legend", {}, "Days"), DAYS.map((d) => h("label", {}, h("input", { type: "checkbox", name: "day", value: d }), d))),
    h("div", { class: "v-two" }, field("From", { name: "start", type: "time" }), field("Until", { name: "end", type: "time" })),
    field("Price in dollars", { name: "price", inputmode: "decimal", autocomplete: "off" }), h("button", { class: "btn btn-ghost", type: "submit" }, "Save happy hour"));
  const special = h("form", { class: "v-form", novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    const f = new FormData(special);
    const price_cents = cents(f.get("price"));
    if (price_cents === null) return;
    if (await send("/api/venue/special", { booth: b.slug, name: f.get("name"), starts: f.get("starts"), ends: f.get("ends"), price_cents }, "Special saved.")) special.reset();
  } }, field("Name", { name: "name", maxlength: "40", placeholder: "New Year's Eve" }),
    field("Starts, in your bar's time", { name: "starts", type: "datetime-local" }), field("Ends, in your bar's time", { name: "ends", type: "datetime-local" }),
    field("Price in dollars", { name: "price", inputmode: "decimal", autocomplete: "off" }), h("button", { class: "btn btn-ghost", type: "submit" }, "Save special"));
  const dated = h("ul", { "data-specials": b.slug });
  const drawLine = (next) => {
    const key = JSON.stringify(next.line);
    if (key === queued) return; // the same line is not redrawn under somebody's thumb
    queued = key;
    queue.replaceChildren(...[lineCard(next.line, b.slug, async (body) => { const r = await post("/api/venue/line", body); if (r.ok) refresh(); return r; })].filter(Boolean));
  };
  const box = h("div", { class: "card" }, h("h3", {}, b.name), now, why, form, msg, list, dated,
    h("details", {}, h("summary", {}, "Schedule a happy hour"), happy), h("details", {}, h("summary", {}, "Schedule a special for set dates"), special));
  const card = { data: b, update(next, venue) {
    card.data = next;
    drawLine(next);
    words.textContent = next.status.text; words.className = next.status.state === "down" ? "is-down" : "";
    pause.textContent = next.paused ? "Restart sales" : "Pause sales";
    now.textContent = priceText(next.price_cents);
    const active = next.schedules.find((s) => s.id === next.schedule_now) || next.specials.find((s) => s.id === next.schedule_now);
    const when = (iso) => whenIn(iso, venue.timezone, new Date());
    const running = active ? `${active.name} until ${(active.end && clockLabel(active.end)) || when(active.ends_at)}. The usual price is ${priceText(next.base_cents)}.` : "The price right now.";
    const coming = next.next_change ? `Next change: ${when(next.next_change.at)}, ${priceText(next.next_change.price_cents)}.` : "No change is coming up.";
    why.textContent = `${running} ${coming} You can pick ${money(venue.min_price_cents)} to ${money(venue.max_price_cents)}.`;
    const datedKey = JSON.stringify(next.specials);
    if (dated.dataset.key !== datedKey) {
      dated.dataset.key = datedKey;
      dated.replaceChildren(...next.specials.map((s) => h("li", { class: "v-status" }, h("div", {}, h("b", {}, `${s.name}: ${priceText(s.price_cents)}`), `${when(s.starts_at)} to ${when(s.ends_at)}`),
        h("button", { type: "button", class: "btn btn-small btn-ghost", "aria-label": `Stop ${s.name}`, onclick: () => send("/api/venue/special", { stop: s.id }, "Special stopped.") }, "Stop"))));
    }
    const key = JSON.stringify(next.schedules);
    if (list.dataset.key !== key) {
      list.dataset.key = key;
      list.replaceChildren(...next.schedules.map((s) => h("li", { class: "v-status" }, h("div", {}, h("b", {}, `${s.name}: ${priceText(s.price_cents)}`), `${s.days.split(",").join(", ")}, ${clockLabel(s.start)} to ${clockLabel(s.end)}`),
        h("button", { type: "button", class: "btn btn-small btn-ghost", "aria-label": `Stop ${s.name}`, onclick: () => send("/api/venue/schedule", { stop: s.id }, "Happy hour stopped.") }, "Stop"))));
    }
  } };
  $("[data-status]").append(line); $("[data-prices]").append(box);
  return card;
}

const contest = startContest($("[data-contest]"), { refresh: () => refresh(), say });
const payout = startPayout($("[data-payout]"), { say });
const people = startCustomers($("[data-people-list]"), { say });
const codes = startCodes($("[data-codes]"), { refresh: () => refresh(), say });
const openHours = startOpenHours($("[data-open]"), { refresh: () => refresh(), say });
const look = startLook($("[data-look]"), { refresh: () => refresh(), say });
const beats = startBeats($("[data-beats]"), { say });

async function tick() {
  const asked = view;
  const r = await api(`/api/venue/live?view=${asked}`);
  if (asked !== view) return; // the switch was tapped while this was on its way
  const fresh = $("[data-fresh]");
  fresh.classList.toggle("is-stale", !r.ok);
  if (r.status === 401 || r.status === 403) { stop(); fresh.replaceChildren("You are signed out. ", h("a", { href: "/login?step=account&next=/venue" }, "Sign in again")); return; }
  if (!r.ok) { fresh.textContent = r.message || "Not connected. These numbers may be old. Trying again."; return; }
  fresh.textContent = "Updates by itself.";
  $("[data-venue]").textContent = r.venue.name;
  $("[data-totals]").replaceChildren(totalCard("Today", r.totals.today), totalCard("This week", r.totals.week), totalCard("This month", r.totals.month));
  $("[data-split]").textContent = `Your share of each new sale is ${r.venue.share_bps / 100}%.`;
  $("[data-sponsors]").replaceChildren(...r.sponsors.map((s) => h("li", {}, `${s.label}: ${money(s.amount_cents)} this month, kept apart from session sales.`)));
  drawFeed(r); drawHours(r.hours); drawSong(r.top_song);
  for (const b of r.booths) { if (!cards.has(b.slug)) cards.set(b.slug, boothCard(b)); cards.get(b.slug).update(b, r.venue); }
  contest.update(r);
  codes.update(r);
  openHours.update(r);
  look.update(r);
  beats.update();
  $("[data-look-section]").hidden = r.role !== "venue_owner";
  $("[data-paid]").hidden = r.role !== "venue_owner";
  $("[data-people]").hidden = r.role !== "venue_owner";
  if (r.role === "venue_owner") await Promise.all([payout.update(asked, () => asked === view), people.update(asked)]);
}
const refresh = () => { stop(); stop = poll(tick, 2000); };

for (const b of document.querySelectorAll("[data-view]")) b.addEventListener("click", () => {
  view = b.dataset.view; seen = null;
  for (const o of document.querySelectorAll("[data-view]")) o.setAttribute("aria-pressed", String(o === b));
  $("[data-sample-note]").hidden = view !== "sample";
  $("[data-actions]").hidden = view === "sample"; // nothing real can be changed while made-up numbers are on screen
  $("[data-status]").hidden = view === "sample";
  $("[data-player]").pause();
  refresh();
});
refresh();
