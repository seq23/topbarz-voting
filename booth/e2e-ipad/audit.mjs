// What a person standing at the iPad would call broken, measured in the real page: sideways scroll, a button too small for a
// finger, something cut off or covered, and (keyboard up) a primary button that cannot be reached.
// `audit` returns one string per problem, so a red run says exactly which thing on which screen.
import { expect } from "@playwright/test";

export const MIN_TAP = 44; // Apple's minimum tap target, in points (CSS pixels)

// Runs inside the page. Pure measurement, no booth knowledge.
function measure({ minTap }) {
  const problems = [];
  const vw = window.innerWidth, vh = window.innerHeight;
  const rectOf = (el) => el.getBoundingClientRect();
  const shown = (el) => {
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) === 0 || el.closest("[hidden]")) return false;
    // content inside a shut <details> is not on the screen (only its <summary> is)
    for (let d = el.closest("details"); d; d = d.parentElement ? d.parentElement.closest("details") : null) {
      const sum = el.closest("summary");
      if (!d.open && !(sum && sum.parentElement === d)) return false;
    }
    const r = rectOf(el);
    return r.width > 0 && r.height > 0;
  };
  const name = (el) => {
    const data = [...el.attributes].find((a) => a.name.startsWith("data-"));
    const cls = typeof el.className === "string" ? el.className.trim().split(/\s+/)[0] : "";
    const text = (el.getAttribute("aria-label") || el.textContent || el.value || "").trim().replace(/\s+/g, " ").slice(0, 24);
    return `${el.tagName.toLowerCase()}${data ? `[${data.name}]` : cls ? `.${cls}` : ""}${text ? ` "${text}"` : ""}`;
  };
  const fixed = (el) => { for (let n = el; n && n !== document.documentElement; n = n.parentElement) if (getComputedStyle(n).position === "fixed") return true; return false; };

  // 1. Sideways scroll.
  const wide = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - document.documentElement.clientWidth;
  if (wide > 0) problems.push(`sideways scroll: the page is ${wide}px wider than the screen`);

  // 2. The things a finger presses. A checkbox is pressed through its label.
  const interactive = [...document.querySelectorAll("button, a[href], input:not([type=hidden]), select, textarea, summary, [role=button]")];
  const targets = [];
  for (const el of interactive) {
    let target = el;
    if (el.matches("input[type=checkbox], input[type=radio]")) {
      const label = el.closest("label") || (el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`));
      if (label && (!shown(el) || rectOf(label).width * rectOf(label).height > rectOf(el).width * rectOf(el).height)) target = label;
    }
    if (!shown(target)) continue;
    if (el.tagName === "A" && getComputedStyle(el).display === "inline") continue; // a link inside a sentence is exempt
    targets.push({ el, target });
  }
  for (const { el, target } of targets) {
    const r = rectOf(target);
    if (Math.round(r.width) < minTap || Math.round(r.height) < minTap) problems.push(`tap target too small: ${name(el)} is ${Math.round(r.width)}x${Math.round(r.height)}, needs ${minTap}x${minTap}`);
  }

  // 3. Cut off: outside the screen sideways, above the top, below the bottom with no way to scroll there, or clipped by a parent.
  window.scrollTo(0, 0);
  const seen = [...document.body.querySelectorAll("button, a[href], input:not([type=hidden]), select, textarea, summary, [role=button], h1, h2, h3, p, li, label, img, canvas, progress, svg")].filter((el) => !el.closest("svg:not(:scope)") && shown(el));
  const atTop = new Map(seen.map((el) => [el, rectOf(el)]));
  window.scrollTo(0, 1e7);
  const atBottom = new Map(seen.map((el) => [el, rectOf(el)]));
  window.scrollTo(0, 0);
  for (const el of seen) {
    const top = atTop.get(el), bottom = atBottom.get(el);
    const isFixed = fixed(el);
    if (top.left < -1 || top.right > vw + 1) problems.push(`cut off sideways: ${name(el)} runs from ${Math.round(top.left)} to ${Math.round(top.right)} on a ${vw}px screen`);
    else if (!isFixed && top.top < -1) problems.push(`cut off at the top: ${name(el)}`);
    else if (!isFixed && bottom.bottom > vh + 1) problems.push(`cut off at the bottom, cannot scroll to it: ${name(el)}`);
    else if (isFixed && (top.bottom > vh + 1 || top.top < -1)) problems.push(`cut off (fixed): ${name(el)}`);
    for (let p = el.parentElement; p && p !== document.documentElement; p = p.parentElement) {
      const cs = getComputedStyle(p);
      if (!/(hidden|clip)/.test(cs.overflowX + cs.overflowY)) continue;
      const pr = rectOf(p);
      if (top.left < pr.left - 1 || top.right > pr.right + 1 || (/(hidden|clip)/.test(cs.overflowY) && (top.top < pr.top - 1 || top.bottom > pr.bottom + 1))) { problems.push(`clipped by its parent: ${name(el)} inside ${name(p)}`); break; }
    }
  }
  for (const el of document.body.querySelectorAll("*")) {
    if (!shown(el) || el.closest("svg")) continue;
    const cs = getComputedStyle(el);
    if (el.clientWidth <= 2 || el.clientHeight <= 2) continue;
    if (/(hidden|clip)/.test(cs.overflowX) && el.scrollWidth > el.clientWidth + 1 && el.children.length === 0) problems.push(`text cut off: ${name(el)}`);
    if (/(hidden|clip)/.test(cs.overflowY) && el.scrollHeight > el.clientHeight + 1 && !el.matches("html, body")) problems.push(`content cut off: ${name(el)}`);
  }

  // 4. Overlap: something sits on top of a button, or two buttons sit on each other.
  for (const { el, target } of targets) {
    target.scrollIntoView({ block: "center", inline: "center" });
    const r = rectOf(target);
    if (r.top < 0 || r.bottom > vh) continue; // taller than the screen: reported above
    const pts = [[0.5, 0.5], [0.15, 0.3], [0.85, 0.3], [0.15, 0.7], [0.85, 0.7]];
    const covered = pts.some(([fx, fy]) => {
      const hit = document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy);
      return !(hit && (hit === el || el.contains(hit) || target.contains(hit) || (!(fx === 0.5 && fy === 0.5) && hit.contains(el))));
    });
    if (covered) problems.push(`covered: something sits on top of ${name(el)}`);
  }
  window.scrollTo(0, 0);
  for (let i = 0; i < targets.length; i += 1) for (let j = i + 1; j < targets.length; j += 1) {
    const a = targets[i].target, b = targets[j].target;
    if (a === b || a.contains(b) || b.contains(a)) continue;
    const ra = rectOf(a), rb = rectOf(b);
    const w = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left), h = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
    if (w > 4 && h > 4) problems.push(`overlap: ${name(targets[i].el)} and ${name(targets[j].el)} share ${Math.round(w)}x${Math.round(h)}px`);
  }
  return [...new Set(problems)];
}

// Known real faults (found by these tests, listed in the PR for the brand builder). A line matches when it starts with an entry's
// text; every other problem still fails the run. Empty means no known faults.
export const KNOWN = [];

export async function audit(page, screen) {
  const found = await page.evaluate(measure, { minTap: MIN_TAP });
  const real = found.filter((p) => !KNOWN.some((k) => p.startsWith(k)));
  expect(real, `${screen}: ${page.viewportSize().width}x${page.viewportSize().height}`).toEqual([]);
  return found;
}

// The on-screen keyboard takes about a third of a portrait iPad and half of a landscape one; the page is left what remains.
export const KEYBOARD_LEFT = { portrait: 0.62, landscape: 0.48 };
export async function withKeyboard(page, body) {
  const full = page.viewportSize();
  const left = full.width > full.height ? KEYBOARD_LEFT.landscape : KEYBOARD_LEFT.portrait;
  await page.setViewportSize({ width: full.width, height: Math.round(full.height * left) });
  try { await body(); } finally { await page.setViewportSize(full); }
}

// With the keyboard up, the person scrolls (the iPad scrolls a focused field into view). The button must then sit wholly on the
// screen with nothing over it; if the page cannot scroll to it, it is cut off.
export async function reachable(page, locator, what) {
  const result = await locator.evaluate((el) => {
    el.scrollIntoView({ block: "center" });
    const r = el.getBoundingClientRect(), vh = window.innerHeight, vw = window.innerWidth;
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    // scrollIntoView works even where a finger cannot scroll (overflow hidden), so name every box it had to scroll
    // and check a person can scroll that box too.
    const locked = [];
    const stuck = (cs) => cs.overflowY === "hidden" || cs.overflowY === "clip";
    for (let a = el.parentElement; a; a = a.parentElement) {
      if (a === document.body || a === document.documentElement) continue;
      if (a.scrollTop > 0 && stuck(getComputedStyle(a))) locked.push(a.tagName.toLowerCase() + (a.className ? "." + String(a.className).split(" ")[0] : ""));
    }
    if ((document.scrollingElement?.scrollTop || 0) > 0) {
      const html = getComputedStyle(document.documentElement), body = getComputedStyle(document.body);
      // the page's own scroll follows html's overflow, or body's when html leaves it alone
      if (stuck(html.overflowY === "visible" ? body : html)) locked.push("the page");
    }
    return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, vh, vw, locked, covered: !(hit && (hit === el || el.contains(hit))) };
  });
  expect(result.locked, `${what}: only a script can scroll to it, a finger cannot (overflow hidden on ${result.locked.join(", ")})`).toEqual([]);
  expect(result.top, `${what} is above the screen`).toBeGreaterThanOrEqual(-1);
  expect(result.bottom, `${what} is below the screen (screen is ${result.vh}px tall with the keyboard up)`).toBeLessThanOrEqual(result.vh + 1);
  expect(result.left, `${what} is cut off on the left`).toBeGreaterThanOrEqual(-1);
  expect(result.right, `${what} is cut off on the right`).toBeLessThanOrEqual(result.vw + 1);
  expect(result.covered, `${what} has something over it`).toBe(false);
}
