// Runs inside /tag, the empty frame public/js/analytics.js puts on the public pages. It is the only place
// Google's tag ever loads. It sends only what the page posts to it, field by field, and only from the live
// site (any host in LIVE_HOSTS, public/js/site.js: voting.topbarz.com and voting.topbarz.xyz), so previews and tests never reach the property's numbers: off the live site it
// keeps what it would have sent in `window.tbzTagLog`, for the checks (scripts/check-analytics.mjs).
import { LIVE_HOSTS } from "./site.js";
const MEASUREMENT_ID = "G-GKE9LGDHK5";
const EVENTS = new Set(["page_view", "track_play"]);
const live = LIVE_HOSTS.includes(location.hostname) && window.parent !== window;
window.tbzTagLog = [];

window.dataLayer = window.dataLayer || [];
function gtag() { window.dataLayer.push(arguments); } // eslint-disable-line prefer-rest-params

const text = (v, max) => (typeof v === "string" ? v.slice(0, max) : "");
const sameSite = (v) => { try { return new URL(v).origin === location.origin; } catch { return false; } };

// The page view. Google's tag sends one by itself as it loads, from the frame's own address and title, and
// (measured 14 Dec 2026 on this property) it ignores the page's own settings while doing so: so before it
// loads, the frame takes the cleaned address and title of the page it sits on. Exactly one page view per
// page, whether Google's tag reads the settings below or not. Ads off either way (consent is honoured).
let configured = false;
function configure(first) {
  if (configured) return;
  configured = true;
  try { history.replaceState(null, "", new URL(first.page_location).pathname); } catch {}
  document.title = first.page_title;
  gtag("consent", "default", { ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied", analytics_storage: "granted" });
  gtag("set", { page_location: first.page_location, page_referrer: first.page_referrer, page_title: first.page_title, allow_google_signals: false, allow_ad_personalization_signals: false });
  gtag("js", new Date());
  gtag("config", MEASUREMENT_ID, {
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
    page_location: first.page_location,
    page_referrer: first.page_referrer,
    page_title: first.page_title,
  });
  const s = document.createElement("script");
  s.async = true;
  s.src = `https://www.googletagmanager.com/gtag/js?id=${MEASUREMENT_ID}`;
  document.head.append(s);
}

window.addEventListener("message", (ev) => {
  if (ev.source !== window.parent || ev.origin !== location.origin) return;
  const m = ev.data;
  if (m?.tbz !== 1 || !EVENTS.has(m.event)) return;
  const page_location = text(m.page_location, 200);
  if (!sameSite(page_location)) return;
  const params = { page_location, page_referrer: text(m.page_referrer, 200), page_title: text(m.page_title, 80) };
  if (m.event === "track_play" && typeof m.track === "string" && /^[a-z0-9][a-z0-9-]{0,63}$/.test(m.track)) params.track = m.track;
  window.tbzTagLog.push({ event: m.event, ...params });
  if (!live) return;
  configure(params);
  if (m.event !== "page_view") gtag("event", m.event, params); // the page view is the tag's own (above)
});

window.parent.postMessage({ tbz: 1, ready: true }, location.origin);
