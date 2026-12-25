// Promo codes: the bar makes one, sees how many have used it, and stops it.
import { h, money, post, priceText } from "/js/common.js";
import { dollarsToCents, whenIn } from "/js/venue-format.js";

export function startCodes(root, { refresh, say }) {
  const msg = h("p", { class: "v-msg", role: "status" });
  const list = h("ul", { "data-code-list": true });
  const field = (label, props) => h("label", { class: "field" }, h("span", {}, label), h("input", { autocomplete: "off", ...props }));
  const send = async (body, done) => {
    say(msg, "Saving.");
    const r = await post("/api/venue/promo", body);
    say(msg, r.ok ? done : r.message || "That did not save. Check the internet and try again.", !r.ok);
    if (r.ok) refresh();
    return r.ok;
  };
  const form = h("form", { class: "v-form", novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    const f = new FormData(form);
    const price_cents = dollarsToCents(f.get("price"));
    if (price_cents === null) return say(msg, "Type a price like 5 or 5.50.", true);
    if (await send({ code: f.get("code"), price_cents, max_uses: f.get("max_uses"), ends: f.get("ends") }, "Code saved. Tell your customers to type it on the pay page.")) form.reset();
  } }, field("Code", { name: "code", maxlength: "30", placeholder: "TUESDAY", autocapitalize: "characters" }),
    field("Price in dollars with this code", { name: "price", inputmode: "decimal" }),
    field("How many times it can be used (empty for no limit)", { name: "max_uses", inputmode: "numeric" }),
    field("Ends, in your bar's time (empty for no end)", { name: "ends", type: "datetime-local" }),
    h("button", { class: "btn btn-ghost", type: "submit" }, "Save code"));
  root.append(h("div", { class: "card" }, form, msg, list));
  return {
    update(r) {
      const key = JSON.stringify(r.promos);
      if (list.dataset.key === key) return;
      list.dataset.key = key;
      const used = (p) => (p.max_uses === null ? `Used or being paid: ${p.used}` : `Used or being paid: ${p.used} of ${p.max_uses}`);
      const ends = (p) => (!p.ends_at ? "" : p.ended ? ". Ended" : `. Ends ${whenIn(p.ends_at, r.venue.timezone, new Date())}`);
      list.replaceChildren(...(r.promos.length ? r.promos.map((p) => h("li", { class: "v-status" }, h("div", {}, h("b", {}, `${p.code}: ${priceText(p.price_cents)}`), `${used(p)}${ends(p)}`),
        h("button", { type: "button", class: "btn btn-small btn-ghost", "aria-label": `Stop code ${p.code}`, onclick: () => send({ stop: p.code }, `${p.code} is stopped.`) }, "Stop"))) : [h("li", {}, "No codes yet.")]));
    },
  };
}
