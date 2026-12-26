// The door screen. It asks the server every 2 seconds what to show and decides nothing itself.
// One iPad plays both parts (the default): after the code is accepted the same page becomes the recording screen. With two devices,
// ?screen=door is the outside one (it says OCCUPIED) and ?screen=session the inside one.
import { liveMode, api, applyLook, h, poll, post, priceText, showTestLabel } from "/js/common.js";
import { qrSvg } from "/js/qr.js";
import { onUploads, retryNow } from "/js/session/uploads.js";

showTestLabel();
const $ = (s) => document.querySelector(s);
const slug = decodeURIComponent(location.pathname.split("/").filter(Boolean)[1] || "").toLowerCase();
const only = new URLSearchParams(location.search).get("screen");
const box = $("[data-door]");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let screen = ""; // what is drawn now, so a poll that changes nothing redraws nothing
let keypad = null;
let entering = false;
let inSession = false;

function show(key, ...nodes) {
  if (screen === key) return;
  screen = key;
  box.replaceChildren(...nodes.flat().filter(Boolean));
}
const big = (text, sub) => [h("p", { class: "door-big" }, text), sub && h("p", { class: "door-line" }, sub)];

const contestCard = (c) => c && h("div", { class: "contest" }, h("p", { class: "eyebrow" }, "Contest on now"), h("p", { class: "contest-name" }, c.name), c.presented_by && h("p", { class: "presented", "data-presented": true }, `Presented by ${c.presented_by}`), c.prompt && h("p", {}, c.prompt), h("p", { class: "muted" }, `Prize: ${c.prize_text}. Most votes wins.`));

function idle(s) {
  const notSelling = s.shut === "closed" ? "THE BOOTH IS CLOSED RIGHT NOW. COME BACK WHEN THE BAR IS OPEN." : s.sales_paused || s.shut ? "NO NEW SESSIONS RIGHT NOW. BACK SOON." : "";
  const pay = `/pay/${slug}?here=1`;
  show(`idle:${s.price_cents}:${s.pay_url}:${notSelling}:${s.contest?.id}`,
    h("p", { class: "slogan" }, "JUMP IN THE BOOTH"),
    contestCard(s.contest),
    notSelling
      ? h("p", { class: "door-line", "data-not-selling": "" }, notSelling)
      : h("div", { class: "scan" },
        h("div", { class: "scan-code", "data-pay-url": s.pay_url }, qrSvg(s.pay_url, s.price_cents === 0 ? "Scan to get your free code on your phone" : "Scan to pay on your phone")),
        h("div", { class: "scan-text" }, h("p", { class: "door-big" }, "SCAN TO RECORD"), h("p", { class: "price", "data-price": "" }, priceText(s.price_cents)))),
    h("div", { class: "door-actions" },
      h("button", { class: "btn btn-huge", type: "button", "data-action": "code", onclick: openKeypad }, "I have a code"),
      !notSelling && h("a", { class: "btn btn-huge btn-ghost", href: pay, "data-action": "pay-here" }, s.price_cents === 0 ? "Get a free code on this device" : "Pay on this device")),
    h("p", { class: "muted small", "data-age": "" }, "21 and older only."));
}

// ── Keypad ──
function openKeypad() {
  keypad = { digits: "", message: "", idle: null };
  drawKeypad();
}
function closeKeypad() { clearTimeout(keypad?.idle); keypad = null; screen = ""; tick(); }
function drawKeypad() {
  clearTimeout(keypad.idle);
  keypad.idle = setTimeout(closeKeypad, 30000); // someone walked away: their numbers do not stay on the screen
  const key = (n) => h("button", { class: "key", type: "button", onclick: () => press(n), disabled: entering }, n);
  screen = "";
  show("keypad",
    h("p", { class: "door-big", id: "code-label" }, "ENTER YOUR CODE"),
    h("p", { class: "digits", role: "status", "aria-label": `${keypad.digits.length} of 4 numbers entered` }, [0, 1, 2, 3].map((i) => h("span", { class: "digit" }, keypad.digits[i] || ""))),
    h("p", { class: "key-message", role: "alert" }, keypad.message),
    h("div", { class: "keys", role: "group", "aria-labelledby": "code-label" }, ["1", "2", "3", "4", "5", "6", "7", "8", "9"].map(key),
      h("button", { class: "key key-word", type: "button", onclick: closeKeypad }, "Back"), key("0"),
      h("button", { class: "key key-word", type: "button", onclick: () => { keypad.digits = keypad.digits.slice(0, -1); drawKeypad(); } }, "Delete")));
}
function press(n) {
  if (entering || keypad.digits.length >= 4) return;
  keypad.message = "";
  keypad.digits += n;
  drawKeypad();
  if (keypad.digits.length === 4) enter(keypad.digits);
}
window.addEventListener("keydown", (e) => {
  if (!keypad || e.metaKey || e.ctrlKey) return;
  if (/^\d$/.test(e.key)) press(e.key);
  if (e.key === "Backspace") { keypad.digits = keypad.digits.slice(0, -1); drawKeypad(); }
  if (e.key === "Escape") closeKeypad();
});

async function enter(code) {
  entering = true; // holds the poll, and on a right code it stays held until the welcome is over, so nothing draws on top of it
  const r = await post("/api/door/unlock", { booth: slug, code });
  if (r.ok) {
    clearTimeout(keypad?.idle);
    keypad = null;
    inSession = only !== "door"; // hold the poll: this page is about to become the recording screen
    screen = "";
    show("open", h("div", { class: "door-anim", "aria-hidden": "true" }, h("div", { class: "door-leaf" })), ...big("WELCOME, STEP INSIDE", r.name ? r.name.toUpperCase() : null));
    await wait(2200);
    entering = false;
    if (inSession) await runSession(); else { screen = ""; tick(); }
    return;
  }
  entering = false;
  if (!keypad) keypad = { digits: "" };
  keypad.digits = "";
  keypad.message = r.error === "cooldown" ? `TOO MANY TRIES. WAIT ${r.wait_seconds} SECONDS.`
    : r.error === "expired" ? "CODE EXPIRED. ASK THE TEAM FOR HELP."
      : r.status === 0 ? "NO INTERNET. TRY AGAIN." : r.message || "TRY AGAIN";
  drawKeypad();
}

// ── The recording screen ──
async function runSession() {
  inSession = true;
  const door = $('[data-screen="door"]'), room = $('[data-screen="session"]');
  door.hidden = true;
  room.hidden = false;
  try {
    const { runSession: run } = await import("/js/session/index.js");
    await run({ slug, room });
  } finally {
    room.replaceChildren();
    room.hidden = true;
    door.hidden = false;
    inSession = false;
    show("finishing", ...big("WRAPPING UP, ONE MOMENT")); // the next poll says what is true
  }
}

async function tick() {
  if (inSession || keypad || entering) return;
  const s = await api(`/api/door/state?booth=${encodeURIComponent(slug)}`);
  if (inSession || keypad || entering) return; // a tap came first
  const err = $("[data-error]");
  err.hidden = s.ok;
  if (!s.ok) {
    if (s.status === 401) { location.reload(); return; } // signed out: the reload lands on the sign-in page
    err.textContent = s.status === 0 ? "No internet. Trying again." : "This booth could not be loaded. Trying again.";
    return;
  }
  $("[data-booth-name]").textContent = s.booth.name;
  $("[data-venue-name]").textContent = s.booth.venue_name;
  applyLook(s.look, s.booth.venue_name);
  $("[data-sim]").hidden = false;
  $("[data-sim]").textContent = liveMode() ? "SIMULATED: no real door" : s.payments === "simulated" ? "SIMULATED: no real door and no real payment" : "SIMULATED: no real door. Stripe test mode, nothing is charged";
  if (s.state === "occupied") {
    if (only !== "door") return void runSession();
    return show("occupied", ...big("OCCUPIED", s.waiting ? `${s.waiting} waiting` : null));
  }
  if (only === "session") return show("empty", ...big("READY FOR THE NEXT ARTIST", "Enter your code at the door."));
  if (s.state === "finishing") return show("finishing", ...big("WRAPPING UP, ONE MOMENT"));
  // Down stops new sales, never a code someone already paid for: the keypad stays.
  if (s.state === "down") return show("down", ...big("BOOTH IS DOWN, BACK SOON", s.health.reason), h("div", { class: "door-actions" }, h("button", { class: "btn btn-huge btn-ghost", type: "button", "data-action": "code", onclick: openKeypad }, "I have a code")));
  idle(s);
}

onUploads((n, held) => {
  const el = $("[data-uploads]"), files = (k) => `${k} recording file${k === 1 ? "" : "s"}`;
  el.hidden = !n && !held;
  el.textContent = [n ? `Saving ${files(n)}. Keep this page open.` : "", held ? `${files(held)} not sent after a day of trying. Kept on this iPad.` : ""].filter(Boolean).join(" ");
});
retryNow();

// Paid on this device: ENTER THE BOOTH on the pay page leaves the code here, once, and the same unlock runs.
const handed = sessionStorage.getItem("booth.code");
sessionStorage.removeItem("booth.code");
if (/^\d{4}$/.test(handed || "")) await enter(handed);
poll(tick, 2000);
