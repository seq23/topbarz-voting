// What the walk measures on every screen a customer sees. Runs inside the page; returns plain numbers and names, never a verdict.
// Tap targets follow Apple's 44 pt minimum. A checkbox or radio is measured by its label, because the label is what a finger hits.
export const MIN_TAP = 44;
export const MIN_TEXT_PX = 12;

export function auditInPage({ minTap, minText }) {
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    const st = getComputedStyle(el);
    if (st.visibility === "hidden" || st.display === "none" || Number(st.opacity) === 0) return false;
    for (let p = el; p; p = p.parentElement) if (p.hidden) return false;
    return true;
  };
  const name = (el) => {
    const t = (el.getAttribute("aria-label") || el.textContent || el.getAttribute("name") || el.type || "").trim().replace(/\s+/g, " ").slice(0, 40);
    return `${el.tagName.toLowerCase()}${el.dataset?.action ? `[data-action=${el.dataset.action}]` : ""} "${t}"`;
  };
  const small = [];
  const seen = new Set();
  for (const el of document.querySelectorAll("button, a[href], input:not([type=hidden]), select, textarea, summary, [role=button]")) {
    if (!visible(el) && !(el.type === "checkbox" || el.type === "radio")) continue;
    const box = (el.type === "checkbox" || el.type === "radio") && el.closest("label") ? el.closest("label") : el;
    if (!visible(box)) continue;
    if (seen.has(box)) continue;
    seen.add(box);
    const r = box.getBoundingClientRect();
    if (r.width < minTap || r.height < minTap) small.push({ what: name(el), w: Math.round(r.width), h: Math.round(r.height) });
  }
  const tiny = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const done = new Set();
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = n.parentElement;
    if (!el || done.has(el) || !n.textContent.trim() || ["SCRIPT", "STYLE", "NOSCRIPT"].includes(el.tagName) || !visible(el)) continue;
    done.add(el);
    const px = parseFloat(getComputedStyle(el).fontSize);
    if (px < minText) tiny.push({ what: name(el), px });
  }
  const text = document.body.innerText.replace(/\s+/g, " ").trim().slice(0, 500);
  const sw = document.documentElement.scrollWidth, cw = document.documentElement.clientWidth;
  return { small, tiny, overflow: Math.max(0, sw - cw), text, title: document.title, heading: document.querySelector("h1")?.textContent?.trim() || "" };
}
