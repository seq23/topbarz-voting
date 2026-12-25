// Headquarters. The address after # is the screen, so Back works and a screen can be bookmarked. The front page and an open booth
// refresh every 3 seconds; a screen someone is typing on never redraws under them.
import { h, poll, showTestLabel } from "/js/common.js";
import { beatsPage } from "/js/admin-beats.js";
import { $, act, ago, change, clockLine, csv, dollars, download, load, pill } from "/js/admin-ui.js";
import { boothPage } from "/js/admin-booth.js";
import { locationsPage, songsPage } from "/js/admin-lists.js";
import { teamPage } from "/js/admin-team.js";
import { goLivePage } from "/js/admin-golive.js";
import { auditPage } from "/js/admin-audit.js";
import { customersPage } from "/js/admin-customers.js";

showTestLabel();
const box = $("[data-page]");
const view = { sort: "revenue", health: "", city: "", venue: "", search: "" };
let data = null;

export const query = () => {
  const q = new URLSearchParams({ range: $("[data-range]").value, view: $("[data-view]").value });
  if (q.get("range") === "custom") { q.set("from", $("[data-from]").value); q.set("to", $("[data-to]").value); }
  return q;
};
const route = () => location.hash.replace(/^#\/?/, "").split("/").filter(Boolean).map(decodeURIComponent);
const RANK = { down: 0, watch: 1, off: 2, good: 3 };
const SORTS = {
  revenue: ["Revenue", (a, b) => b.revenue_cents - a.revenue_cents], sessions: ["Sessions", (a, b) => b.sessions - a.sessions], health: ["Health", (a, b) => RANK[a.health.state] - RANK[b.health.state]],
  last: ["Last session", (a, b) => String(b.last_session_at || "").localeCompare(String(a.last_session_at || ""))], name: ["Name", (a, b) => a.name.localeCompare(b.name)],
};
const shown = () => data.booths.filter((b) => (!view.health || b.health.state === view.health) && (!view.city || b.city === view.city) && (!view.venue || b.venue === view.venue) && `${b.name} ${b.venue}`.toLowerCase().includes(view.search.toLowerCase())).sort(SORTS[view.sort][1]);

const FIX = { reload: "Reload the iPad", retry_uploads: "Retry uploads", mic_test: "Test the mic", resume_sales: "Restart sales" };
const number = (label, value, note, extra = {}) => h("div", { class: "a-num", ...extra }, h("dt", {}, label), h("dd", {}, value, note && h("small", {}, note)));

function top() {
  const t = data.totals, p = data.before, o = data.online;
  return h("dl", { class: "a-nums", "data-hero": "" },
    number("Revenue made", h("b", { "data-revenue": "" }, dollars(t.revenue_cents)), change(t.revenue_cents, p?.revenue_cents)),
    number("Top Barz keeps", h("b", { "data-keeps": "" }, dollars(t.keeps_cents)), `Before about ${dollars(t.fee_cents)} in card fees`),
    number("Top-grossing booth", data.top_booth ? h("a", { href: `#/booth/${data.top_booth.slug}`, "data-top": "" }, data.top_booth.name) : h("b", { "data-top": "" }, "No sales yet"), data.top_booth ? `${data.top_booth.city}, ${dollars(data.top_booth.revenue_cents)}` : "", { "data-wide": "" }),
    number("Sessions", h("b", { "data-sessions": "" }, String(t.sessions)), change(t.sessions, p?.sessions)),
    number("Booths online", h("b", { "data-online": "", class: o.down ? "is-down" : "" }, `${o.up} of ${o.of}`), o.down ? `${o.down} down` : ""));
}
function attention() {
  const list = data.attention;
  const waiting = data.beats_waiting > 0 ? h("p", { "data-beats-waiting": "" }, `${data.beats_waiting} ${data.beats_waiting === 1 ? "beat is" : "beats are"} waiting for a yes or no. `, h("a", { href: "#/beats" }, "Listen and decide")) : "";
  const asks = data.delete_asks > 0 ? h("p", { "data-delete-asks": "" }, `${data.delete_asks} ${data.delete_asks === 1 ? "person has" : "people have"} asked for their details to be deleted. `, h("a", { href: "#/customers" }, "Open the list")) : "";
  return h("section", { "aria-labelledby": "attn" }, h("h2", { id: "attn" }, "Needs attention"), waiting, asks,
    list.length ? h("ul", { class: "a-attn", "data-attention": "" }, list.map((a) => h("li", {}, pill(a.level, a.level === "down" ? "Down" : "Watch"), h("div", {}, h("b", {}, a.booth_name), h("p", {}, a.what), a.customers && h("p", { class: "a-soft" }, `${a.customers} ${a.first}`)),
      FIX[a.fix] ? h("button", { class: "btn btn-small", type: "button", onclick: () => act("/api/admin/command", { booth: a.booth, type: a.fix }).then(tick) }, FIX[a.fix]) : h("a", { class: "btn btn-small", href: a.fix === "songs" ? `#/booth/${a.booth}/songs` : `#/booth/${a.booth}` }, "Open")))) : h("p", { "data-attention": "" }, "All booths are good."));
}
function rows() {
  const now = Date.parse(data.now);
  const list = shown();
  if (!list.length) return h("p", {}, "No booth matches.");
  return h("ol", { class: "a-booths", "data-booths": "" }, list.map((b) => h("li", { "data-booth": b.slug },
    h("a", { href: `#/booth/${b.slug}` }, b.name), b.made_up && h("span", { class: "a-tag" }, "SAMPLE"),
    h("p", { class: "a-soft" }, `${b.venue}, ${b.city}`), h("p", { class: "a-health" }, pill(b.health.state, b.health.word), " ", b.health.reason),
    h("dl", {}, [["Revenue", dollars(b.revenue_cents), change(b.revenue_cents, b.prev_revenue_cents)], ["Sessions", String(b.sessions)], ["Last session", ago(b.last_session_at, now)], ["Last check-in", b.made_up ? "Sample" : ago(b.last_checkin_at, now)], ["Live now", b.live_now || "Nothing"]]
      .map(([k, v, note]) => h("div", {}, h("dt", {}, k), h("dd", { "data-cell": k }, v, note && h("small", {}, note))))))));
}
function exportCsv() {
  download(`top-barz-booths-${data.view}-${data.now.slice(0, 10)}.csv`, csv([["Booth", "Venue", "City", "Data", "Health", "Reason", "Revenue", "Sessions", "Last session (UTC)", "Last check-in (UTC)", "Live now"],
    ...shown().map((b) => [b.name, b.venue, b.city, b.made_up || data.view === "sample" ? "SAMPLE" : "Live test", b.health.word, b.health.reason, (b.revenue_cents / 100).toFixed(2), b.sessions, b.last_session_at, b.last_checkin_at, b.live_now])]));
}
function filters() {
  const pick = (label, key, options) => h("label", { class: "a-pick" }, h("span", {}, label), h("select", { "aria-label": label, onchange: (e) => { view[key] = e.target.value; drawRows(); } }, options.map(([v, t]) => h("option", { value: v, selected: view[key] === v }, t))));
  const uniq = (k) => [["", "All"], ...[...new Set(data.booths.map((b) => b[k]))].sort().map((v) => [v, v])];
  return h("div", { class: "a-controls" }, pick("Sort by", "sort", Object.entries(SORTS).map(([k, [t]]) => [k, t])), pick("Health", "health", [["", "All"], ["good", "Good"], ["watch", "Watch"], ["down", "Down"], ["off", "Off"]]), pick("City", "city", uniq("city")), pick("Venue", "venue", uniq("venue")),
    h("label", { class: "a-pick" }, h("span", {}, "Search"), h("input", { type: "search", value: view.search, oninput: (e) => { view.search = e.target.value; drawRows(); } })), h("button", { class: "btn btn-small btn-ghost", type: "button", onclick: exportCsv }, "Export CSV"));
}
let slots = null;
const drawRows = () => slots.rows.replaceChildren(rows());
function drawHome() {
  if (!slots || !slots.root.isConnected) {
    slots = { top: h("div"), attn: h("div"), clock: h("div"), filters: h("div"), rows: h("div") };
    slots.root = h("div", { class: "a-stack" }, slots.top, slots.sponsor = h("p", { class: "a-soft", "data-sponsor": "" }), slots.attn, slots.clock, h("h2", {}, "All booths"), slots.filters, slots.rows);
    box.replaceChildren(slots.root);
  }
  slots.sponsor.textContent = `Sponsorship money: ${dollars(data.sponsorship_cents)}. It is not part of session sales.`;
  // Someone typing or choosing is never interrupted; a focused button or link keeps its focus through the redraw.
  const put = (el, make) => {
    const at = el.contains(document.activeElement) ? document.activeElement : null;
    if (at && /INPUT|SELECT/.test(at.tagName)) return;
    const i = at ? [...el.querySelectorAll("a,button")].indexOf(at) : -1;
    el.replaceChildren(make());
    if (i >= 0) el.querySelectorAll("a,button")[i]?.focus({ preventScroll: true });
  };
  put(slots.top, top);
  put(slots.attn, attention);
  put(slots.clock, () => clockLine(data.clock));
  put(slots.filters, filters);
  put(slots.rows, rows);
}

let current = null; // { key, refresh? }
// The owner-only links follow the signed-in role. A page opened or reloaded away from the home screen asks for it too.
let linksSet = false;
function setLinks(me) {
  $("[data-team-link]").hidden = $("[data-golive-link]").hidden = me?.role !== "hq_owner";
  $("[data-audit-link]").hidden = me?.role === "hq_viewer";
  linksSet = true;
}

async function tick() {
  const [page = "", a, b] = route();
  $("[data-custom]").hidden = $("[data-range]").value !== "custom";
  $("[data-sample]").hidden = $("[data-view]").value !== "sample";
  if ($("[data-range]").value === "custom" && !($("[data-from]").value && $("[data-to]").value)) return;
  const key = `${location.hash}|${query()}`;
  if (page === "") {
    const r = await load(`/api/admin/overview?${query()}`);
    if (r && key === `${location.hash}|${query()}`) { data = r; current = null; setLinks(r.me); drawHome(); slots.root.dataset.shown = query().get("range"); }
    return;
  }
  if (!linksSet) load(`/api/admin/overview?${query()}`).then((r) => r && setLinks(r.me));
  if (current?.key === key) return void (await current.refresh?.());
  const make = { golive: () => goLivePage(box), beats: () => beatsPage(box), booth: () => boothPage(box, { slug: a, tab: b || "overview", query }), songs: () => songsPage(box, { query }), locations: () => locationsPage(box, { query, open: a }), team: () => teamPage(box), activity: () => auditPage(box), customers: () => customersPage(box, { query }) }[page];
  if (!make) { location.hash = "#/"; return; }
  current = { key };
  const refresh = await make();
  if (current?.key === key) current.refresh = refresh;
}
for (const s of ["[data-range]", "[data-view]", "[data-from]", "[data-to]"]) $(s).addEventListener("change", tick);
window.addEventListener("hashchange", () => { window.scrollTo(0, 0); tick(); });
poll(tick, 3000);
