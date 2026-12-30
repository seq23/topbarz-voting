// Google Analytics on the public pages (the `analytics` part; Scooter, 14 Dec 2026: "the standard Google
// tag with measurement ID G-GKE9LGDHK5 across the public pages ... add a track_play event ... keep voter
// and signup details out of Analytics"). functions/_lib/parts.js adds this file to a public page only where
// the part is on; never to /team, /upload or the printed signs.
//
// Google's tag never runs on these pages. It runs in an empty one-pixel frame (/tag, public/js/tag.js) and
// is told only what this file posts to it: a cleaned page address, the referring site, a fixed page title,
// and, for a play, the song's public link name. Nothing typed into a form, no song code, no private share
// link, no search words: the frame has none of them to read, and this file never sends them.
// A browser sending the Global Privacy Control signal is not counted. If Google is blocked or down, the
// page works exactly as before: this file only posts messages into a frame.

// The public pages and the title each is counted under. Any other address is counted as "/other".
export const PAGES = {
  "/": "Home",
  "/holiday-party": "Vote",
  "/nye-terms": "NYE Recording Terms",
  "/holiday-rules": "Official Rules",
  "/holiday-terms": "Guest Recording Terms",
  "/privacy": "Privacy note",
  "/join": "Sign up",
  "/track": "Your song",
  "/listen": "Shared song",
  "/select": "Beats",
  "/entry": "Contest entry",
  "/rules": "Contest rules",
};

// "/listen/0a1b…?x=1#y" → "/listen". Never a query, a fragment, a code or a share id.
export function cleanPath(pathname) {
  let p = String(pathname ?? "/").replace(/\.html$/, "").replace(/\/+$/, "") || "/";
  if (p.startsWith("/listen/")) p = "/listen";
  return Object.hasOwn(PAGES, p) ? p : "/other";
}

// What the frame is told about the page: { page_location, page_referrer, page_title }.
export function pageFacts(href, referrer) {
  const url = new URL(href);
  const path = cleanPath(url.pathname);
  let ref = "";
  try {
    if (referrer) {
      const r = new URL(referrer);
      // Our own pages: the cleaned page. Another site: only which site (never its path or query).
      ref = r.origin === url.origin ? `${url.origin}${cleanPath(r.pathname)}` : (/^https?:$/.test(r.protocol) ? `${r.origin}/` : "");
    }
  } catch { ref = ""; }
  return { page_location: `${url.origin}${path}`, page_referrer: ref, page_title: `Top Barz | ${PAGES[path] ?? "Page"}` };
}

// A song's public link name, or nothing.
export const playName = (name) => (typeof name === "string" && /^[a-z0-9][a-z0-9-]{0,63}$/.test(name) ? name : null);

function start() {
  if (navigator.globalPrivacyControl === true) return;
  const facts = pageFacts(location.href, document.referrer);
  const queue = [{ event: "page_view", ...facts }];
  let frame = null;
  let ready = false;
  const flush = () => {
    if (!ready || !frame?.contentWindow) return;
    for (const m of queue.splice(0)) frame.contentWindow.postMessage({ tbz: 1, ...m }, location.origin);
  };
  window.addEventListener("message", (ev) => {
    if (ev.origin === location.origin && ev.source === frame?.contentWindow && ev.data?.tbz === 1 && ev.data.ready === true) { ready = true; flush(); }
  });
  document.addEventListener("tbz:play", (ev) => {
    const name = playName(ev.detail?.name);
    queue.push({ event: "track_play", ...facts, ...(name ? { track: name } : {}) });
    flush();
  });
  frame = document.createElement("iframe");
  frame.src = "/tag";
  frame.name = "tbz-tag";
  frame.title = "";
  frame.tabIndex = -1;
  frame.setAttribute("aria-hidden", "true");
  frame.setAttribute("referrerpolicy", "no-referrer");
  frame.className = "tag-frame";
  frame.style.cssText = "position:absolute;width:1px;height:1px;border:0;left:-9999px;top:0;visibility:hidden";
  document.body.append(frame);
}

if (typeof document !== "undefined" && typeof window !== "undefined") {
  try { start(); } catch {}
}
