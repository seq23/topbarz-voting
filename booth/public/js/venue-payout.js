// Get paid. With a Stripe test key the button opens Stripe's own setup page (test mode); with no key a labelled stand-in asks for
// nothing. Payouts are simulated either way.
import { api, h, money, post } from "/js/common.js";

const LABEL = { not_connected: "Not connected", more_info_needed: "More information needed", ready: "Ready", paid: "Paid", failed: "Failed" };
const ROW = { pending: "On the way", paid: "Paid out", failed: "Failed" };

export function startPayout(root, { say }) {
  const body = h("div", { class: "card" });
  const msg = h("p", { class: "v-msg", role: "status" });
  root.append(body, msg);
  let shown = null;
  let onboarding = false;
  let busy = false;

  const act = async (path, data, done) => {
    if (busy) return;
    busy = true; say(msg, "Working.");
    const r = await post(path, data);
    busy = false;
    say(msg, r.ok ? done : r.message || "That did not go through. Check the internet and try again.", !r.ok);
    if (r.ok) { onboarding = false; draw(r); }
  };
  const btn = (text, onclick, ghost) => h("button", { type: "button", class: ghost ? "btn btn-ghost" : "btn", onclick }, text);
  const row = (label, text, name) => h("div", {}, h("dt", {}, label), h("dd", { "data-money": name }, text));

  // Stripe's own page: the link is made on the press, works once, and is never shown or sent anywhere else.
  async function toStripe() {
    if (busy) return;
    busy = true; say(msg, "Opening Stripe's test setup page.");
    const r = await post("/api/connect/onboard", { result: "start" });
    busy = false;
    if (r.ok && r.url) location.assign(r.url);
    else say(msg, r.message || "That did not go through. Check the internet and try again.", true);
  }

  function onboard() {
    onboarding = true; shown = null;
    const title = h("h3", { tabindex: "-1" }, "SIMULATED STRIPE ONBOARDING");
    body.classList.add("v-sim");
    body.replaceChildren(title, h("p", {}, "On the real product, Stripe's own page opens here and asks for your bank. This stand-in asks for nothing and saves no bank details."),
      btn("Finish with the test bank", () => act("/api/connect/onboard", { result: "finished" }, "Your test bank is connected.")),
      btn("Leave with something missing", () => act("/api/connect/onboard", { result: "left_early" }, "Setup is not finished."), true),
      btn("Cancel", async () => { onboarding = false; await update("live", () => true); }, true));
    title.focus();
  }

  function draw(r) {
    const key = JSON.stringify({ ...r, status: 0 });
    if (key === shown) return; // nothing changed: leave the buttons alone
    shown = key;
    const live = r.view === "live";
    const stripe = r.mode === "stripe_test";
    body.classList.remove("v-sim");
    body.replaceChildren(
      h("p", {}, h("b", { "data-connect-state": r.state }, LABEL[r.state]), `. ${r.message}`),
      h("dl", { class: "v-money" }, row("Available", money(r.available_cents), "available"), row("On the way", money(r.on_the_way_cents), "on-the-way"), row("Paid out", money(r.paid_out_cents), "paid-out")),
      ...(r.bank ? [h("p", { class: "v-small" }, `${r.bank.name}, ending ${r.bank.last4}. Next payout date: ${r.next_payout} (simulated), or pay out now.`)] : []),
      ...(stripe && r.connected ? [h("p", { class: "v-small" }, `Stripe test account. Next payout date: ${r.next_payout} (simulated), or pay out now.`)] : []),
      ...(live && !r.connected ? [btn(r.state === "more_info_needed" ? "Finish connecting your bank" : stripe ? "Connect your bank (Stripe test)" : "Connect your bank", stripe ? toStripe : onboard)] : []),
      ...(live && r.connected ? [
        h("button", { type: "button", class: "btn", disabled: r.available_cents === 0, onclick: () => act("/api/connect/payout", {}, "Payout sent. It lands in a few seconds.") }, "Pay out now"),
        h("details", {}, h("summary", {}, "Test controls"), btn("Try a payout that fails", () => act("/api/connect/payout", { fail: true }, "Sent. This one will come back."), true),
          btn(stripe ? "Disconnect the test account" : "Disconnect the test bank", () => act("/api/connect/onboard", { result: "disconnect" }, "Disconnected."), true))] : []),
      h("ul", { class: "v-small" }, r.payouts.map((p) => h("li", {}, `${ROW[p.state]}: ${money(p.amount_cents)}${p.failure_reason ? `. ${p.failure_reason}` : ""}`))));
  }

  async function update(view, current) {
    if (view !== "live") onboarding = false;
    if (onboarding || busy) return;
    const r = await api(`/api/connect?view=${view}`);
    if (!current() || onboarding || busy) return;
    if (r.ok) draw(r);
    else { shown = null; body.replaceChildren(h("p", {}, "Payouts could not be loaded. Trying again.")); }
  }
  return { update };
}
