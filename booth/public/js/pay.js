// The pay page: on the customer's phone (from the QR) or on the booth's iPad (?here=1). The price was locked when it opened.
import { api, applyLook, h, money, policyLinks, post, priceText, showTestLabel } from "/js/common.js";

showTestLabel();
const root = document.querySelector("[data-pay]");
const slug = decodeURIComponent(location.pathname.split("/").filter(Boolean)[1] || "").toLowerCase();
const q = new URLSearchParams(location.search);
const here = q.get("here") === "1";
// On the singer's own phone only: the shared iPad never takes anyone's email code.
const lost = () => !here && h("p", { class: "muted pay-lost tap-link" }, h("a", { href: "/lost" }, "Lost a song you recorded before?"));
const draw = (...nodes) => root.replaceChildren(...[...nodes.flat(), lost()].filter(Boolean));
const title = (venue) => [h("p", { class: "slogan" }, "JUMP IN THE BOOTH"), h("h1", { class: "shell-title" }, venue)];
const address = (id) => `/pay/${slug}?${new URLSearchParams({ checkout: id, ...(here ? { here: "1" } : {}) })}`;
let stopWatching = null;
// The booth's check-in file is behind the gate: only the booth's own iPad (?here=1, signed in) may ask for it. A customer's phone, which has only the pay pass, never does.
if (here) import("/js/heartbeat.js").catch(() => {});

// The booth's iPad is shared, so a screen there that nobody touches goes back to the door: the next guest never sees the last
// one's name, email or door code. A guest's own phone never does. Typing screens get one minute, screens after paying two.
// Somebody still reading is asked first, so they are not wiped mid-sentence.
const TYPING_SECONDS = 60, PAID_SECONDS = 120, WARN_SECONDS = 15, READING_SECONDS = 300;
const door = `/booth/${slug}`;
let idle = null, warn = null, stillThere = null, idleSeconds = TYPING_SECONDS, reading = null;
function clock(seconds) {
  clearTimeout(idle);
  clearTimeout(warn);
  // The wait stops while the Terms are open. A panel nobody touches still closes in the end, and the usual wait starts.
  if (reading) return void (idle = setTimeout(shut, READING_SECONDS * 1000));
  idle = setTimeout(leave, seconds * 1000);
  warn = setTimeout(ask, (seconds - WARN_SECONDS) * 1000);
}
function rest(seconds) {
  if (!here) return;
  idleSeconds = seconds;
  stillThere?.close(); // a new screen is not the one that was asked about
  reading?.remove();
  reading = null;
  clock(seconds);
}
function ask() {
  if (stillThere?.open) return;
  // Closed by a click, not by the touch that starts it, so that tap never lands on what is underneath. A drag sends no click.
  const keep = () => { stillThere.close(); clock(idleSeconds); };
  stillThere = h("dialog", { class: "still-there", role: "alertdialog", "aria-labelledby": "still-there", onclick: keep, onpointercancel: keep, onclose: (e) => e.target.remove() },
    h("h2", { class: "shell-title", id: "still-there" }, "Still there?"),
    h("p", { class: "door-line" }, `This screen clears in ${WARN_SECONDS} seconds.`),
    h("button", { class: "btn btn-huge", type: "button" }, "Yes, keep going"));
  document.body.append(stillThere); // beside the page, not in it: a code screen redraws itself while the line moves
  stillThere.showModal();
}
function shut() {
  if (!reading) return;
  reading.remove();
  reading = null;
  clock(idleSeconds);
}
// On the shared iPad a new tab would strand the next guest, so Terms, Refunds and Privacy open over this page.
async function read(path, name) {
  const text = h("div", { class: "policy-text" }, h("p", { class: "muted", role: "status" }, "Opening\u2026"));
  reading = h("dialog", { class: "policy-panel", "aria-label": name, onclose: shut }, text, h("button", { class: "btn btn-huge", type: "button", onclick: shut }, "Close"));
  document.body.append(reading);
  reading.showModal();
  clock(idleSeconds);
  try {
    const page = await fetch(path);
    if (!page.ok) throw new Error(String(page.status));
    const words = [...new DOMParser().parseFromString(await page.text(), "text/html").querySelectorAll("main.shell > :not(h1, .tap-link)")];
    if (!words.length) throw new Error("empty");
    for (const link of words.flatMap((el) => [...el.querySelectorAll("a")])) link.replaceWith(link.textContent); // a link would take the iPad away
    text.replaceChildren(...words);
  } catch {
    text.replaceChildren(h("p", { class: "form-error", role: "alert" }, "This did not open. Tap Close and try again."));
  }
}
function leave() {
  clearTimeout(idle);
  clearTimeout(warn);
  stillThere?.close();
  reading?.remove();
  reading = null;
  stopWatching?.();
  draw(title("Top Barz booth"), h("a", { class: "btn btn-huge", href: door }, "Back to the door")); // wiped first: with no internet the door may not load
  if (navigator.onLine) location.replace(door); // replace: going back never brings the last guest's page up again
  else addEventListener("online", () => location.replace(door), { once: true });
}
if (here) {
  addEventListener("click", (e) => {
    const link = e.target.closest("[data-policies] a");
    if (!link) return;
    e.preventDefault();
    read(link.getAttribute("href"), link.textContent);
  });
  for (const type of ["pointerdown", "keydown", "input", "change"]) addEventListener(type, () => clock(idleSeconds), { capture: true, passive: true });
  addEventListener("pageshow", (e) => e.persisted && leave()); // a page the browser kept and brought back still has what was typed
}

function stopped(message, venue) {
  rest(TYPING_SECONDS);
  draw(title(venue || "Top Barz booth"), h("p", { class: "form-error", role: "alert" }, message), h("button", { class: "btn btn-huge", type: "button", onclick: () => location.assign(`/pay/${slug}${here ? "?here=1" : ""}`) }, "Try again"),
    here && h("a", { class: "btn btn-huge btn-ghost", href: `/booth/${slug}` }, "Back to the door"));
}

function form(o) {
  applyLook(o.look, o.booth.venue_name);
  rest(TYPING_SECONDS);
  let price = o.checkout.price_cents;
  if (o.payments === "not_set_up" && price > 0) return draw(title(o.booth.venue_name), h("p", { class: "notice", role: "status" }, "Payments are not set up yet. Nothing was charged."));
  const error = h("p", { class: "form-error", role: "alert", hidden: true });
  const say = (m) => { error.textContent = m || ""; error.hidden = !m; };
  const word = () => (price === 0 ? "Get my code, free" : o.payments === "simulated" ? `Pay ${money(price)}` : `Pay ${money(price)} with Apple Pay or card`);
  const button = h("button", { class: "btn btn-huge", type: "submit" }, word());
  const priceLine = h("p", { class: "price", "data-price": "" }, priceText(price));
  const auto = (v) => (here ? "off" : v); // a shared iPad never offers the last person's details
  const name = h("input", { name: "name", autocomplete: auto("given-name"), maxlength: "40", required: true });
  const email = h("input", { name: "email", type: "email", inputmode: "email", autocomplete: auto("email"), autocapitalize: "off", maxlength: "254", required: true });
  const ticks = o.consents.map((c) => ({ kind: c.kind, box: h("input", { type: "checkbox", name: c.kind, required: c.required }), wording: c.wording }));
  const promo = h("input", { name: "promo", autocomplete: "off", autocapitalize: "characters", maxlength: "30", "aria-label": "Promo code" });
  // Going back from the simulated card sheet keeps what the person typed. A shared iPad (?here=1) never keeps it: the next person sees a clean form.
  if (!here && o.kept) {
    name.value = o.kept.name;
    email.value = o.kept.email;
    for (const t of ticks) t.box.checked = !!o.kept.ticks[t.kind];
    promo.value = o.kept.promo;
    if (o.kept.promoUsed !== undefined) promo.dataset.used = o.kept.promoUsed;
  }
  const applyPromo = async () => {
    if (!promo.value.trim()) { say("Type your promo code, then tap Apply."); promo.focus(); return false; }
    say("");
    const r = await post("/api/checkout/promo", { checkout: o.checkout.id, code: promo.value });
    if (!r.ok) { say(r.message || "That promo code did not work."); return false; }
    price = r.checkout.price_cents;
    priceLine.textContent = `${priceText(price)} with ${r.checkout.promo_code}`;
    button.textContent = word();
    promo.dataset.used = promo.value;
    return true;
  };
  const f = h("form", { class: "pay-form", novalidate: true },
    h("label", { class: "field" }, h("span", {}, "First name"), name),
    h("label", { class: "field" }, h("span", {}, "Email"), email),
    h("p", { class: "muted small" }, o.privacy),
    ticks.map((t) => h("label", { class: "tick" }, t.box, h("span", {}, t.wording))),
    o.checkout.price_source !== "brand" && h("details", { class: "promo" },h("summary", {}, "I have a promo code"), h("div", { class: "promo-row" }, promo, h("button", { class: "btn btn-small btn-ghost", type: "button", onclick: applyPromo }, "Apply"))),
    error, button, policyLinks());
  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    say("");
    button.disabled = true;
    // A code typed but not applied is applied now, so nobody pays full price by missing a button.
    if (promo.value.trim() && promo.dataset.used !== promo.value && !(await applyPromo())) { button.disabled = false; return; }
    const r = await post("/api/checkout/pay", { checkout: o.checkout.id, name: name.value, email: email.value, consents: Object.fromEntries(ticks.map((t) => [t.kind, t.box.checked])), here });
    button.disabled = false;
    if (r.paid_checkout && !r.ok) return location.replace(`${address(r.paid_checkout)}&paid=1`);
    if (!r.ok) {
      if (["booth_down", "sales_paused", "line_full", "checkout_expired", "bar_closed", "closing_soon"].includes(r.error)) return stopped(r.message, o.booth.venue_name);
      // The code ran out between applying it and paying: show the price without it before anything is charged.
      if (r.checkout) {
        price = r.checkout.price_cents;
        priceLine.textContent = priceText(price);
        button.textContent = word();
        promo.value = "";
        delete promo.dataset.used;
      }
      return say(r.message || (r.status === 0 ? "No internet. Try again." : "That did not go through. Try again."));
    }
    if (r.next === "stripe") location.assign(r.url);
    else if (r.next === "simulate") simulated(o, price, { name: name.value, email: email.value, ticks: Object.fromEntries(ticks.map((t) => [t.kind, t.box.checked])), promo: promo.value, promoUsed: promo.dataset.used });
    else watch(o.checkout.id);
  });
  const ahead = o.people_ahead;
  draw(h("div", { class: "pay-head" }, h("h1", { class: "shell-title" }, o.booth.venue_name), priceLine),
    h("p", { class: "door-line" }, `${o.total_attempts} tries at a ${o.recording_seconds}-second song. Keep your favorite.`),
    ahead > 0 && h("p", { class: "notice" }, `${ahead} ${ahead === 1 ? "person is" : "people are"} ahead of you: about ${o.wait_minutes} minutes. Your code waits for your turn.`),
    o.contest && h("div", { class: "contest" }, h("p", { class: "eyebrow" }, "Contest on now"), h("p", { class: "contest-name" }, o.contest.name), o.contest.presented_by && h("p", { class: "presented", "data-presented": true }, `Presented by ${o.contest.presented_by}`), o.contest.prompt && h("p", {}, o.contest.prompt), h("p", { class: "muted" }, `Prize: ${o.contest.prize_text}`)),
    f, here && h("a", { class: "link-btn", href: `/booth/${slug}` }, "Back to the door"));
}

function simulated(o, price, kept) {
  rest(TYPING_SECONDS);
  const error = h("p", { class: "form-error", role: "alert", hidden: true });
  const pay = h("button", { class: "btn btn-huge", type: "button", onclick: async () => {
    pay.disabled = true;
    const r = await post("/api/checkout/simulate", { checkout: o.checkout.id });
    if (r.ok) return watch(o.checkout.id);
    pay.disabled = false;
    error.textContent = r.message || "No internet. Try again.";
    error.hidden = false;
  } }, `Pay ${money(price)} (simulated)`);
  draw(h("h1", { class: "shell-title" }, "SIMULATED PAYMENT"), h("p", { class: "door-line" }, "Stripe is not connected yet. No card is asked for and nothing is charged."), h("p", { class: "price" }, money(price)), error, pay,
    h("button", { class: "link-btn", type: "button", onclick: () => form({ ...o, kept, checkout: { ...o.checkout, price_cents: price } }) }, "Go back"));
}

// The code screen. It keeps asking, because it changes when the door opens and when their turn comes.
function watch(id) {
  history.replaceState(null, "", address(id));
  stopWatching?.();
  rest(PAID_SECONDS);
  let last = "", timer, over = false;
  stopWatching = () => { over = true; clearTimeout(timer); };
  const ask = async () => {
    const s = await api(`/api/checkout/status?checkout=${encodeURIComponent(id)}`);
    if (over) return;
    if (s.ok) {
      const key = JSON.stringify([s.checkout.state, s.code, s.refunds, s.remedy, s.booth_down]);
      if (key !== last) { last = key; codeScreen(s, id); }
    } else if (s.status === 404 || s.status === 403) { stopWatching(); return stopped(s.message || "This checkout was not found."); }
    timer = setTimeout(ask, 2000);
  };
  ask();
}

// A lost turn fixes itself: the guest's own buttons (decision 18). The server decides again when one is pressed.
function fix(id, choose, label, again) {
  const error = h("p", { class: "form-error", role: "alert", hidden: true });
  const button = h("button", { class: `btn btn-huge${choose === "refund" ? " btn-ghost" : ""}`, type: "button", "data-fix": choose }, label);
  button.addEventListener("click", async () => {
    // Money back cannot be undone, so it takes two taps.
    if (again && button.textContent !== again) return (button.textContent = again);
    button.disabled = true;
    error.hidden = true;
    const r = await post("/api/checkout/remedy", { checkout: id, choose });
    if (r.ok) return;
    error.textContent = r.message || "That did not reach us. Try again.";
    error.hidden = false;
    button.disabled = false;
  });
  return [button, error];
}

function codeScreen(s, id) {
  applyLook(s.look, s.booth.venue_name);
  // No rest() here: this redraws whenever the line moves, and only a touch may restart the clock.
  // Said before it happens: the code is what they paid for, and on the iPad this screen does not stay.
  const keep = here && h("p", { class: "muted small", "data-keep-code": "" }, "Remember this code. If nobody touches this screen for 2 minutes it goes back to the door: tap I have a code there and type it in.");
  if (s.checkout.state !== "paid") return draw(title(s.booth.venue_name), h("p", { class: "door-line", role: "status" }, "Waiting for your payment to be confirmed. Keep this page open."),
    h("a", { class: "link-btn", href: `/pay/${slug}?${new URLSearchParams({ release: id, ...(here ? { here: "1" } : {}) })}` }, "Start again"));
  const c = s.code;
  const fixes = s.remedy || {};
  const refund = fixes.can_refund && fix(id, "refund", "Give me my money back instead", `Tap again for ${money(s.checkout.price_cents)} back. Your code stops.`);
  const back = (s.refunds || []).map((r) => h("p", { class: "notice", "data-refund": r.state, role: "status" }, `${money(r.amount_cents)}: ${r.message}`));
  if (c.state === "unused" && c.passed_over) {
    const [back2, error] = [h("button", { class: "btn btn-huge", type: "button", "data-im-back": "" }, "I'M BACK"), h("p", { class: "error", role: "alert", hidden: true })];
    back2.addEventListener("click", async () => {
      back2.disabled = true;
      error.hidden = true;
      const r = await post("/api/checkout/rejoin", { checkout: id });
      if (r.ok) return;
      error.textContent = r.message || "That did not reach us. Try again.";
      error.hidden = false;
      back2.disabled = false;
    });
    return draw(title(s.booth.venue_name),
      h("p", { class: "door-line", "data-passed-over": "", role: "status" }, "Your turn came and you were not there, so the next guest went ahead."),
      h("p", { class: "door-line" }, "You lose nothing: your code still works. Tap I'M BACK and you join the end of the line."),
      h("p", { class: "door-line" }, "YOUR DOOR CODE"), h("p", { class: "code", "data-code": "" }, c.value), keep, back2, error, refund, back);
  }
  if (c.state === "unused") {
    const until = c.expires_at && new Date(c.expires_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    return draw(title(s.booth.venue_name),
      h("p", { class: "door-line" }, "YOUR DOOR CODE"), h("p", { class: "code", "data-code": "" }, c.value),
      fixes.made_good && h("p", { class: "notice", "data-made-good": "", role: "status" }, "The booth broke down, so here is a new code. Any earlier code no longer works."),
      s.booth_down ? h("p", { class: "door-line", "data-booth-down": "" }, "The booth is down right now. Your turn is saved: your code's clock waits until it is back.") : h("p", { class: "door-line" }, c.busy ? `Someone is inside. ${c.people_ahead > 1 ? `${c.people_ahead} people are` : "1 person is"} ahead of you: about ${c.wait_minutes} minutes. Your code waits for your turn.` : c.people_ahead > 0 ? "The booth is free. Jump in now." : until ? `It is your turn. Use it by ${until}.` : "It is your turn."),
      here && !s.booth_down ? h("button", { class: "btn btn-huge", type: "button", onclick: () => { sessionStorage.setItem("booth.code", c.value); location.assign(`/booth/${slug}`); } }, "Enter the booth") : !here && h("p", { class: "muted" }, "Tap I HAVE A CODE on the booth and type it in. It works once."), keep, refund, back);
  }
  const say = { door_opened: "THE DOOR IS OPEN. STEP INSIDE.", active: "YOU ARE IN. HAVE FUN.", used: "THANKS FOR JUMPING IN THE BOOTH.", expired: "CODE EXPIRED. ASK THE TEAM FOR HELP.", refunded: "THIS SESSION WAS REFUNDED.", cancelled: "THIS SESSION WAS CANCELED." };
  if (fixes.can_replace) {
    const lostTurn = c.state === "expired" ? "YOUR CODE RAN OUT." : "YOUR TURN ENDED WITH NO SONG SAVED.";
    return draw(title(s.booth.venue_name), h("p", { class: "door-big" }, lostTurn), h("p", { class: "door-line" }, "You can have one new code for this order. No charge."), fix(id, "new_code", "Get my new code"), refund, back);
  }
  draw(title(s.booth.venue_name), h("p", { class: "door-big" }, say[c.state] || "ASK THE TEAM FOR HELP."), refund, back);
}

const known = q.get("checkout");
if (known) watch(known);
else {
  const o = await post("/api/checkout/open", { booth: slug, ...(q.get("release") ? { release: q.get("release") } : {}) });
  if (o.paid_checkout) location.replace(`/pay/${slug}?${new URLSearchParams({ checkout: o.paid_checkout, ...(here ? { here: "1" } : {}), paid: "1" })}`);
  else if (!o.ok) stopped(o.message || (o.status === 0 ? "No internet. Try again." : "The pay page did not open. Try again."), o.venue_name);
  else form(o);
}
