// The test controls. The server refuses every one of them outside test mode; this page only asks.
import { h, post, showTestLabel } from "/js/common.js";
import { qrSvg } from "/js/qr.js";
import { $, act, ask, load, toast } from "/js/admin-ui.js";

showTestLabel();
const box = $("[data-page]");
const run = (body) => act("/api/demo", body).then(draw);
const button = (text, onclick, ghost = true) => h("button", { class: `btn btn-small${ghost ? " btn-ghost" : ""}`, type: "button", onclick }, text);

async function reset() {
  const first = await post("/api/demo", { action: "reset" });
  if (first.error !== "confirm_first") return toast(first.message || "That did not work.", true);
  if (!(await ask({ title: "Reset the demo?", text: first.message, yes: "Delete the test data" }))) return;
  const r = await post("/api/demo", { action: "reset", confirm: "RESET" });
  toast(r.message || "That did not work. Try again.", !r.ok);
  draw();
}
async function draw() {
  const d = await load("/api/demo");
  if (!d) return;
  box.replaceChildren(h("div", { class: "a-stack" },
    ...d.booths.map((b) => h("section", { class: "a-demo", "data-demo": b.slug }, h("h2", {}, b.name),
      h("div", { class: "a-scan" }, h("div", { class: "a-qr" }, qrSvg(b.pay_url, `Pay at ${b.name}`)), h("ul", { class: "a-list" }, h("li", {}, h("b", {}, "iPhone: "), "scan this code. It works for 2 hours."), h("li", {}, h("b", {}, "iPad: "), h("a", { href: b.booth_url }, b.booth_url)))),
      h("h3", {}, "Simulate a problem"), h("div", { class: "a-row" }, button("Door opened", () => run({ action: "simulate", booth: b.slug, kind: "door_opened" })), Object.entries(d.sims).map(([kind, label]) => { const on = b.sims.includes(kind); return h("button", { class: `btn btn-small${on ? "" : " btn-ghost"}`, type: "button", "aria-pressed": String(on), onclick: () => run({ action: "simulate", booth: b.slug, kind, on: !on }) }, on ? `${label}: on` : label); })),
      h("h3", {}, "Contest"), h("p", {}, b.contest ? `On now: ${b.contest}` : "No contest is on."), h("div", { class: "a-row" }, button(b.contest ? "Turn the contest off" : "Turn a test contest on", () => run({ action: "contest", booth: b.slug, on: !b.contest })), button("Add 5 test votes", () => run({ action: "votes", booth: b.slug }))))),
    h("section", {}, h("h2", {}, "Brand challenge"), d.challenges.length ? h("ul", { class: "a-list" }, d.challenges.map((c) => h("li", {}, `${c.name}: ${c.status} `, c.status !== "draft" && button(c.status === "live" ? "Turn off" : "Turn on", () => run({ action: "challenge", id: c.id, on: c.status !== "live" }))))) : h("p", {}, "None has been set up yet. ", h("a", { href: "/admin/brand" }, "Set one up"))),
    h("section", {}, h("h2", {}, "Sample data"), h("p", { "data-sample-count": "" }, `${d.counts.sample_orders} sample visits loaded. They show only when Sample data is chosen.`), h("div", { class: "a-row" }, button("Load sample data", () => run({ action: "sample_load" })), button("Clear sample data", () => run({ action: "sample_clear" })))),
    h("section", {}, h("h2", {}, "Other screens"), h("ul", { class: "a-list" },
      // /venue answers only a bar's own sign-in: a link here would give everyone on this page "Not allowed".
      h("li", { "data-bar-screen": "" }, "The bar's dashboard opens only with a bar's own sign-in. Invite a bar owner on the Team screen to see it."),
      h("li", {}, h("a", { href: d.links.admin }, "Headquarters")))),
    d.me.role === "hq_owner" && h("section", {}, h("h2", {}, "Start over"), h("p", {}, `${d.counts.live_orders} test visits so far.`), button("Reset the demo", reset, false))));
}
await draw();
