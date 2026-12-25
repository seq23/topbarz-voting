// Go live (#/golive), owners only: whether real money is on, every line that has to be green first, and the owner's own step.
import { h } from "/js/common.js";
import { act, ago, load, pill } from "/js/admin-ui.js";

const HEADLINE = {
  off: "Real money is OFF",
  ready: "READY: every line is green. Real money is still off",
  on: "ON: guests are charged real money",
  stopped: "STOPPED: guests are not charged",
  unknown: "Couldn't check the switch. Nobody is charged while it can't be read",
};

const field = (label, input) => h("label", { class: "a-field" }, h("span", {}, label), input);
const submit = (text, ghost = false) => h("button", { class: `btn btn-small${ghost ? " btn-ghost" : ""}`, type: "submit" }, text);
const form = (onsend, ...kids) => h("form", { class: "a-form", onsubmit: (e) => { e.preventDefault(); onsend(Object.fromEntries(new FormData(e.target))); } }, ...kids);

function taxForm(v, send) {
  const answer = h("select", { name: "answer", required: true }, [["", "Choose"], ["rate", "Sales tax applies"], ["not_taxable", "Not taxable"]].map(([value, label]) => h("option", { value, selected: (v.answer || "") === value }, label)));
  return h("section", { class: "a-demo", "data-tax": v.id }, h("h3", {}, `Tax at ${v.name}`),
    h("p", { class: "a-soft" }, "Ask an accountant. The price a guest sees includes the tax."),
    form((body) => send({ action: "tax", venue_id: v.id, ...body }),
      h("div", { class: "a-row" },
        field("Answer", answer),
        field("Rate (%)", h("input", { name: "rate_percent", inputmode: "decimal", value: v.rate_bps ? String(v.rate_bps / 100) : "" })),
        field("Who confirmed it", h("input", { name: "adviser", required: true, maxlength: "120", value: v.adviser || "" })),
        field("Date confirmed", h("input", { type: "date", name: "confirmed_on", required: true, value: v.confirmed_on || "" })),
        submit("Save tax answer", true))));
}

function mailLine(mail) {
  if (!mail) return "Couldn't check today's email count.";
  const rule = mail.live
    ? "Songs always have at least 60. Turn and code emails together stop at 20, staff alerts at 10. You get an alert at 70%."
    : "Test mode sends only to team addresses.";
  return `${mail.total} of ${mail.cap} used today. ${rule} The count starts again at midnight UTC, early evening in the US.`;
}

export async function goLivePage(box) {
  const draw = async () => {
    const r = await load("/api/admin/golive");
    if (!r) return;
    const send = (body) => act("/api/admin/golive", body).then((done) => done.ok && draw());
    box.replaceChildren(h("div", { class: "a-stack" },
      h("section", { "data-golive": r.state }, h("h2", {}, HEADLINE[r.state]), r.reason && h("p", {}, r.reason), r.at && r.state !== "off" && h("p", { class: "a-soft" }, `Changed ${ago(r.at)}.`),
        r.state === "on" && h("button", { class: "btn", type: "button", onclick: () => send({ action: "turn_off" }) }, "Stop sales now")),
      h("section", {}, h("h2", {}, "Checklist"), h("p", { class: "a-action" }, h("button", { class: "btn btn-small btn-ghost", type: "button", "data-check": "", onclick: () => send({ action: "health" }) }, "Run the payment check")), h("ul", { class: "a-list", "data-checklist": "" }, r.rows.map((row) => h("li", { "data-row": row.key }, pill(row.ok ? "good" : "down", row.ok ? "Yes" : "No"), " ", h("b", {}, row.label), h("p", { class: "a-soft" }, row.note))))),
      h("section", { "data-mail": "" }, h("h2", {}, "Email today"), h("p", {}, mailLine(r.mail))),
      r.state !== "on" && h("section", { class: "a-demo" }, h("h2", {}, "Turn real money on"),
        h("p", {}, r.green ? "Type your password and the bar's name. Guests are charged from that moment." : "The button works when every line above says Yes."),
        form((body) => send({ action: "turn_on", ...body }),
          h("div", { class: "a-row" },
            field("Your password", h("input", { type: "password", name: "password", autocomplete: "current-password", required: true })),
            field("The bar's name", h("input", { name: "venue_name", required: true, maxlength: "120", autocomplete: "off" })),
            h("button", { class: "btn btn-small", type: "submit", disabled: !r.green, "data-turn-on": "" }, "Turn on real money")))),
      ...r.venues.map((v) => taxForm(v, send)),
      h("section", { class: "a-demo", "data-public-contact": "" }, h("h2", {}, "Public contact"),
        h("p", { class: "a-soft" }, "The email guests see on the terms, refunds and privacy pages."),
        form((body) => send({ action: "contact", ...body }), h("div", { class: "a-row" }, field("Email", h("input", { type: "email", name: "email", required: true, maxlength: "120", value: r.contact || "" })), submit("Save contact", true)))),
      h("section", { class: "a-demo" }, h("h2", {}, "Top Barz's Stripe account"),
        h("p", { class: "a-soft" }, "The account ID from the Stripe dashboard, starting acct_. Sales are refused if the key belongs to another account."),
        form((body) => send({ action: "account", ...body }), h("div", { class: "a-row" }, field("Account ID", h("input", { name: "account_id", required: true, value: r.account_id || "", autocomplete: "off" })), submit("Save account ID", true))))));
  };
  await draw();
}
