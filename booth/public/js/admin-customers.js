// The Customers page (#/customers): one line per email that has a visit. Search stays in this browser (an address never goes into
// a web address). Owners and support can delete someone's details; only an owner can download the offers list.
import { h, post } from "/js/common.js";
import { act, ask, csv, dollars, download, load, toast, when } from "/js/admin-ui.js";

export async function customersPage(box, { query }) {
  const sample = query().get("view") === "sample";
  const search = h("input", { class: "a-select", type: "search", "aria-label": "Search by name or email", placeholder: "Search name or email", autocomplete: "off" });
  const list = h("ul", { class: "a-team" });
  const count = h("p", { class: "a-soft", "data-count": true });
  const unfinished = h("div", { "data-unfinished": true });
  const get = h("button", { class: "btn btn-small btn-ghost", type: "button", hidden: true, "data-export": true }, "Download offers list (CSV)");
  const about = h("p", { class: "a-soft" }, "One line for each email with a visit. The download holds only people who ticked the offers box.");
  const asks = h("section", { class: "a-stack", "data-asks": true });
  let rows = [], role = "hq_viewer";

  async function erase(email, asked = false) {
    const reason = await ask({
      title: `Delete ${email}?`,
      text: `${asked ? "Anyone can type any address on the website, so write to them first and check it is them. " : ""}Their recordings, song pages, contest entries and the votes on them, name and email are deleted. Payment records stay with no name on them. This cannot be undone.`,
      yes: "Delete", input: "Why, for the record",
    });
    if (!reason) return;
    await act("/api/admin/customers", { action: "erase", email, reason });
    await read();
  }

  async function close(a) {
    const reason = await ask({
      title: "Close this request?",
      text: "Nothing is deleted. The address comes off this list. Tell the person first if they are expecting an answer.",
      yes: "Close it", input: "Why, for the record",
    });
    if (!reason) return;
    await act("/api/admin/customers", { action: "close_ask", id: a.id, reason });
    await read();
  }

  const askRow = (a) => h("li", { class: "a-team-row", "data-ask": true },
    h("div", {}, h("b", { class: "a-wrap" }, a.email || "Address hidden"), Date.parse(a.due) < Date.now() ? h("span", { class: "a-tag", "data-overdue": true }, "OVERDUE") : "",
      h("p", { class: "a-soft" }, `Asked ${when(a.at)}. Delete by ${when(a.due)}.`),
      h("p", { class: "a-soft" }, a.stored ? "We still hold details under this email." : "Nothing is stored under this email.")),
    role !== "hq_viewer" ? h("div", { class: "a-row" },
      a.stored ? h("button", { class: "btn btn-small", type: "button", onclick: () => erase(a.email, true) }, "Delete their details") : "",
      h("button", { class: "btn btn-small btn-ghost", type: "button", onclick: () => close(a) }, "Close without deleting")) : "");

  function drawAsks(list) {
    asks.replaceChildren(...(list.length ? [
      h("h3", {}, `Asked to be deleted (${list.length})`),
      h("p", { class: "a-soft" }, "Asked on the website while we could not email a code. Check it is really them before you delete."),
      h("ul", { class: "a-team" }, list.map(askRow)),
    ] : []));
  }

  const row = (p) => h("li", { class: "a-team-row", "data-person": true },
    h("div", {}, h("b", {}, p.name || "Customer"), " ", p.offers ? h("span", { class: "a-tag" }, "WANTS OFFERS") : "",
      p.email ? h("p", { class: "a-soft a-wrap" }, p.email) : "",
      h("p", { class: "a-soft" }, `${p.visits} ${p.visits === 1 ? "visit" : "visits"} · ${dollars(p.cents)} paid · last ${when(p.last_at)}`)),
    !sample && role !== "hq_viewer" ? h("button", { class: "btn btn-small btn-ghost", type: "button", onclick: () => erase(p.email) }, "Delete details") : "");

  function draw() {
    const q = search.value.trim().toLowerCase();
    const found = q ? rows.filter((p) => `${p.name || ""} ${p.email || ""}`.toLowerCase().includes(q)) : rows;
    count.textContent = `${found.length} ${found.length === 1 ? "person" : "people"}${found.length > 100 ? ", showing the newest 100. Search to find the rest." : "."}`;
    list.replaceChildren(...(found.length ? found.slice(0, 100).map(row) : [h("li", { class: "a-soft" }, rows.length ? "Nobody matches." : "No customers yet.")]));
  }

  async function read() {
    const r = await load(`/api/admin/customers?${query()}`);
    if (!r) return;
    rows = r.rows; role = r.role;
    if (role === "hq_viewer") {
      search.placeholder = "Search name"; search.setAttribute("aria-label", "Search by name");
      about.textContent = "One line for each customer. Your account can look, and does not show email addresses.";
    }
    get.hidden = sample || role !== "hq_owner";
    drawAsks(r.asks);
    unfinished.replaceChildren(...r.unfinished.map((j) => h("p", { class: "a-soft a-wrap" }, `Delete not finished yet${j.email ? `: ${j.email}` : ""}, asked ${when(j.at)}. It is tried again every 5 minutes. `,
      role !== "hq_viewer" ? h("button", { class: "btn btn-small", type: "button", onclick: () => erase(j.email) }, "Try now") : "")));
    draw();
  }

  search.addEventListener("input", draw);
  get.addEventListener("click", async () => {
    const r = await post("/api/admin/customers", { action: "export" });
    if (!r.ok) return toast(r.message || "That did not download. Try again.", true);
    download("booth-offers-list.csv", csv([["email", "name", "visits", "last visit"], ...r.rows.map((p) => [p.email, p.name, p.visits, p.last_at.slice(0, 10)])]));
    toast("Downloaded. Only people who asked for offers are in it.");
  });
  box.replaceChildren(h("div", { class: "a-stack" }, h("h2", {}, "Customers"), about,
    asks, unfinished, h("div", { class: "a-row" }, search, get), count, list));
  await read();
}
