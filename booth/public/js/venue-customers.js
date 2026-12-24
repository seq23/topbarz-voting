// The bar owner's customer list: only people who ticked the offers box at this bar. Read when the page opens and when the
// live/sample switch changes; the download is its own tap, and it is written down.
import { api, h, post } from "/js/common.js";
import { csv } from "/js/admin-csv.js";

const day = (iso) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

export function startCustomers(root, { say }) {
  const list = h("ul", { class: "v-people" });
  const count = h("p", { "data-people-count": true });
  const msg = h("p", { class: "v-msg", role: "status" });
  const get = h("button", { type: "button", class: "btn btn-ghost", "data-people-csv": true, hidden: true }, "Download list (CSV)");
  root.append(count, list, get, msg);
  let shown = null;

  get.addEventListener("click", async () => {
    say(msg, "Working.");
    const r = await post("/api/venue/customers", {});
    if (!r.ok) return say(msg, r.message || "That did not download. Check the internet and try again.", true);
    const text = csv([["email", "name", "visits", "last visit"], ...r.rows.map((p) => [p.email, p.name, p.visits, p.last_at.slice(0, 10)])]);
    const url = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
    h("a", { href: url, download: "my-customers.csv" }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    say(msg, "Downloaded. Keep it safe and stop emailing anyone who asks you to.");
  });

  return {
    async update(view) {
      if (shown === view) return;
      shown = view;
      const r = await api(`/api/venue/customers?view=${view}`);
      if (shown !== view) return;
      if (!r.ok) { shown = null; count.textContent = "The list could not be loaded. Trying again."; return; }
      count.textContent = r.rows.length ? `${r.rows.length} ${r.rows.length === 1 ? "person" : "people"}.` : "Nobody has ticked the box yet.";
      list.replaceChildren(...r.rows.slice(0, 50).map((p) => h("li", {}, h("b", {}, p.name || "Customer"), h("span", {}, p.email), h("span", { class: "v-small" }, `${p.visits} ${p.visits === 1 ? "visit" : "visits"}, last ${day(p.last_at)}`))));
      if (r.rows.length > 50) list.append(h("li", { class: "v-small" }, `Showing the newest 50. The download has all ${r.rows.length}.`));
      get.hidden = view !== "live" || !r.rows.length;
    },
  };
}
