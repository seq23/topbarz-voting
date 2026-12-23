// The door screen (P0): shows the booth the page was opened for and that it is in test mode. P1 replaces the body of start();
// the Start button stays disabled until then, so a tap can never begin a pretend session that P1 does not know about.
import { api, showTestLabel } from "/js/common.js";

showTestLabel();
const slug = decodeURIComponent(location.pathname.split("/").filter(Boolean)[1] || "");
const res = await api("/api/state");
const booth = res.ok ? (res.booths || []).find((b) => b.slug === slug) : null;
const set = (sel, text) => { const el = document.querySelector(sel); if (el) el.textContent = text; };
if (!booth) {
  set("[data-door-line]", "This booth could not be loaded.");
  const err = document.querySelector("[data-error]");
  if (err) { err.textContent = "Reload the page or ask the team."; err.hidden = false; }
} else {
  set("[data-booth-name]", booth.name);
  set("[data-venue-name]", booth.venue_name || "");
  set("[data-door-line]", "Ready. Sessions start in the next update.");
  document.querySelector("[data-sim]")?.removeAttribute("hidden");
}
