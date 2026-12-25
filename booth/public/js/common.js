// Shared by every screen: the TEST MODE label (every screen but a live one), the sign-in error words, a safe fetch and a poll that never stacks.
export const ERRORS = {
  wrong: "That did not work. Check it and try again.",
  locked: "Too many tries. Wait a few minutes.",
  bad: "Something was missing. Try again.",
  gate: "Enter the booth password first.",
  expired: "That sign-in took too long. Start again.",
  unconfigured: "The booth is not set up yet.",
  unavailable: "The booth cannot check that right now. Try again in a minute.",
};

export const liveMode = (doc = document) => doc.documentElement?.dataset?.mode === "live";

export function showTestLabel(doc = document) {
  if (liveMode(doc)) {
    for (const el of doc.querySelectorAll("[data-live-text]")) el.textContent = el.dataset.liveText;
    return;
  }
  if (doc.querySelector(".test-label")) return;
  const el = doc.createElement("div");
  el.className = "test-label";
  el.setAttribute("role", "status");
  el.textContent = "TEST MODE: nothing here is real money";
  doc.body.prepend(el);
}

export async function api(path, options = {}) {
  let res;
  try {
    res = await fetch(path, { credentials: "same-origin", ...options, headers: { accept: "application/json", ...(options.headers || {}) } });
  } catch {
    return { ok: false, status: 0, error: "offline" };
  }
  let body = null;
  try { body = await res.json(); } catch { /* not JSON */ }
  return { ok: res.ok && body && body.ok !== false, status: res.status, ...(body || {}) };
}

export const post = (path, body) => api(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

export const money = (cents) => `$${(cents / 100).toFixed(2)}`;
// A price a person reads: nothing to pay says so. Totals, fees and refunds keep money().
export const priceText = (cents) => (cents === 0 ? "Free" : money(cents));

// h("button", { class: "btn", onclick: fn }, "Go"): text is always text, never markup.
// Terms, refunds and privacy, by the pay button and on the song page. A new tab, so nothing typed is lost.
export function policyLinks() {
  const to = (path, word) => h("a", { href: path, target: "_blank", rel: "noopener" }, word);
  return h("p", { class: "muted small tap-link", "data-policies": "" }, to("/terms", "Terms"), " \u00b7 ", to("/refunds", "Refunds"), " \u00b7 ", to("/privacy", "Privacy"));
}

export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k in el && typeof v !== "string") el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

// One request at a time: a slow answer never lets the next tick pile up behind it.
// The bar's look on a guest screen: its accent colour (the server already dropped one too dark to read) and its logo above the page.
export function applyLook(look, name, doc = document) {
  const body = doc.body;
  if (look?.accent) { body.style.setProperty("--venue-accent", look.accent); body.dataset.accent = ""; }
  else { body.style.removeProperty("--venue-accent"); delete body.dataset.accent; }
  let logo = doc.querySelector("[data-venue-logo]");
  if (!look?.logo) return logo?.remove();
  if (!logo) {
    logo = doc.createElement("img");
    logo.className = "venue-logo";
    logo.dataset.venueLogo = "";
    logo.onerror = () => logo.remove();
    doc.querySelector("main").before(logo);
  }
  logo.alt = name || "";
  if (logo.getAttribute("src") !== look.logo) logo.setAttribute("src", look.logo);
}

export function poll(fn, everyMs) {
  let stopped = false;
  let timer = null;
  const tick = async () => {
    if (stopped) return;
    try { await fn(); } catch { /* the next tick tries again */ }
    if (!stopped) timer = setTimeout(tick, everyMs);
  };
  tick();
  return () => { stopped = true; clearTimeout(timer); };
}

export function boot() {
  showTestLabel();
  const q = new URLSearchParams(location.search);
  const err = document.querySelector("[data-error]");
  const code = q.get("e");
  if (err && code) { err.textContent = ERRORS[code] || ERRORS.wrong; err.hidden = false; }
  for (const input of document.querySelectorAll('input[name="next"]')) input.value = q.get("next") || "/";
  if (q.get("step") === "account") {
    document.querySelector("[data-step=gate]")?.setAttribute("hidden", "");
    document.querySelector("[data-step=account]")?.removeAttribute("hidden");
  }
}
