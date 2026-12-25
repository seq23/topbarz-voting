// The sponsor's report: counts, standings and its spend. No person's name, email or phone is ever on it; the server never sends one.
import { api, h, money, poll, showTestLabel } from "/js/common.js";

showTestLabel();
const root = document.querySelector("[data-report]");
const token = location.pathname.split("/").filter(Boolean)[1] || "";
const draw = (...nodes) => root.replaceChildren(...nodes.flat().filter(Boolean));
const stat = (label, value) => h("div", { class: "total" }, h("dt", {}, label), h("dd", {}, String(value)));
const when = (iso) => (iso ? new Date(iso).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "");

function render(r) {
  const t = r.totals;
  draw(
    h("p", { class: "presented" }, r.brand_name),
    h("h1", { class: "shell-title" }, r.name),
    h("p", { class: "shell-sub" }, r.prompt),
    r.must_include ? h("p", { class: "muted" }, `Every singer is asked to say: ${r.must_include}`) : null,
    h("p", { class: "kind", role: "status" }, r.data_kind === "sample" ? "SAMPLE DATA: made up, for the demo only." : "TEST traffic: real taps on test booths, no real money."),
    h("p", { class: "muted" }, `${r.status === "live" ? "Running" : "Ended"}. ${r.starts_at ? `Started ${when(r.starts_at)}.` : ""} ${r.ends_at ? `${r.status === "live" ? "Ends" : "Ended"} ${when(r.ends_at)}.` : ""}`),
    h("dl", { class: "totals" }, stat("Songs made", t.sessions), stat("Songs entered", t.entries), stat("Votes", t.votes), stat("People who voted", t.voters), stat("Ad use ok'd", t.ad_use_entries), stat("Your spend", money(t.brand_spend_cents))),
    r.prize ? h("p", { "data-prize-line": true }, `Prize: ${r.prize.text}. ${r.prize.handed_over_at ? `Handed over ${when(r.prize.handed_over_at)} by ${r.prize.by}.` : "Not marked as handed over."} Test mode: no real prize changes hands.`) : null,
    h("h2", {}, "Top songs"),
    r.top_songs.length
      ? h("table", {}, h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "Song"), h("th", { scope: "col" }, "By"), h("th", { scope: "col", class: "num" }, "Votes"))),
        h("tbody", {}, r.top_songs.map((s) => h("tr", {}, h("td", {}, s.title), h("td", {}, s.name), h("td", { class: "num" }, String(s.votes))))))
      : h("p", { class: "muted" }, "No songs are in yet."),
    h("h2", {}, "Booths"),
    r.booths.length
      ? h("table", {}, h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "Booth"), h("th", { scope: "col" }, "Bar"), h("th", { scope: "col", class: "num" }, "Songs"))),
        h("tbody", {}, r.booths.map((b) => h("tr", {}, h("td", {}, b.booth), h("td", {}, b.venue), h("td", { class: "num" }, String(b.sessions))))))
      : h("p", { class: "muted" }, "No booths."),
    h("p", { class: "v-small muted" }, "Songs from people who did not tick the ad-use box are never counted as ad use. This report holds counts only."));
}

let shown = false;
poll(async () => {
  const r = await api(`/api/report/${encodeURIComponent(token)}`);
  if (r.ok) { render(r); shown = true; return; }
  if (r.status === 0 && shown) return;
  draw(h("h1", { class: "shell-title" }, "REPORT NOT FOUND"), h("p", { class: "door-line" }, r.status === 0 ? "No internet. Trying again." : "This address is not right or has been replaced. Ask for the new one."));
}, 15000);
