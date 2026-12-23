// The scroll check every walk runs on every screen (standard: ~/Work/tasks/walk-scroll-standard.md, named stop SCROLL_JUMP).
// It scrolls the screen top to bottom the way a person does (about 70% of the screen a step, a 250 ms pause) and back to the top once,
// saves one screenshot per step (the filmstrip), and returns what went wrong as plain sentences. An empty list means the screen held still.
//
//  - layout shift: the browser's own layout-shift total above 0.1 (Chromium only: WebKit does not report it), and in every browser an
//    anchor check: each ordinary element must move by exactly what the page scrolled, within 24 px.
//  - jump: the scroll position lands within 24 px of where it was sent (unless at the bottom), and the page height holds within 24 px.
//  - covered: a fixed or sticky element sits over a button, input or link at any step, or changes height by more than 8 px.
//  - footer: at the bottom the footer links are whole on screen, and 44 px tall on a phone or tablet.
//  - cut off: a screen that cannot scroll but has a button or input below the bottom edge.
import path from "node:path";

export const SCROLL_STOP = "SCROLL_JUMP";
export const STEP_FRACTION = 0.7;
export const PAUSE_MS = 250;
export const TOLERANCE_PX = 24;
export const FIXED_HEIGHT_PX = 8;
export const CLS_FAIL = 0.1;
export const CLS_WARN = 0.05;
export const MIN_FOOTER_TAP = 44;

// Runs in the page. `mode` picks what to read; plain data out.
export function probeInPage({ mode, minFooterTap }) {
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    const st = getComputedStyle(el);
    if (st.visibility === "hidden" || st.display === "none" || Number(st.opacity) === 0) return false;
    for (let p = el; p; p = p.parentElement) if (p.hidden) return false;
    return true;
  };
  const label = (el) => `${el.tagName.toLowerCase()} "${(el.getAttribute("aria-label") || el.textContent || el.getAttribute("name") || "").trim().replace(/\s+/g, " ").slice(0, 30)}"`;
  const pinned = (el) => { for (let p = el; p && p !== document.body; p = p.parentElement) { const pos = getComputedStyle(p).position; if (pos === "fixed" || pos === "sticky") return p; } return null; };
  const root = document.documentElement;
  if (mode === "start") {
    window.__cls = 0;
    try { new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__cls += e.value; }).observe({ type: "layout-shift", buffered: false }); window.__clsSupported = true; } catch { window.__clsSupported = false; }
    return null;
  }
  if (mode === "state") {
    const anchors = [];
    for (const el of document.querySelectorAll("h1, h2, p, button, a[href], input, select, textarea, li, img, canvas")) {
      if (!visible(el) || pinned(el)) continue;
      const r = el.getBoundingClientRect();
      anchors.push({ k: anchors.length, top: r.top, what: label(el) });
      if (anchors.length >= 40) break;
    }
    const fixedHeights = [];
    for (const el of document.querySelectorAll("body *")) {
      const pos = getComputedStyle(el).position;
      if ((pos === "fixed" || pos === "sticky") && visible(el)) fixedHeights.push({ what: label(el), h: el.getBoundingClientRect().height });
    }
    const covered = [];
    for (const el of document.querySelectorAll("button, a[href], input:not([type=hidden]), select, textarea, summary, [role=button]")) {
      if (!visible(el) || pinned(el)) continue;
      const r = el.getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue;
      const top = document.elementFromPoint(x, y);
      if (!top || top === el || el.contains(top) || top.contains(el) || top.closest?.("label")?.contains(el)) continue;
      const over = pinned(top);
      if (over) covered.push({ what: label(el), by: label(over) });
    }
    return { y: scrollY, max: Math.max(0, root.scrollHeight - innerHeight), height: root.scrollHeight, vh: innerHeight, anchors, fixedHeights, covered };
  }
  if (mode === "cutoff") {
    const out = [];
    if (root.scrollHeight - innerHeight > 2) return out;
    for (const el of document.querySelectorAll("button, a[href], input:not([type=hidden]), select, textarea")) {
      if (!visible(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.bottom > innerHeight + 2) out.push(`${label(el)} ends ${Math.round(r.bottom - innerHeight)} px below the screen and the screen cannot scroll`);
    }
    return out;
  }
  if (mode === "footer") {
    const out = [];
    const foot = document.querySelector("footer, [role=contentinfo]");
    if (!foot || !visible(foot)) return out;
    const small = innerWidth < 1100;
    for (const a of foot.querySelectorAll("a[href], button")) {
      if (!visible(a)) continue;
      const r = a.getBoundingClientRect();
      if (r.top < -1 || r.bottom > innerHeight + 1 || r.left < -1 || r.right > innerWidth + 1) out.push(`footer link ${label(a)} is cut off at the bottom of the page`);
      else if (small && r.height < minFooterTap) out.push(`footer link ${label(a)} is ${Math.round(r.height)} px tall, under ${minFooterTap}`);
      const top = document.elementFromPoint(Math.min(innerWidth - 1, Math.max(0, r.left + r.width / 2)), Math.min(innerHeight - 1, Math.max(0, r.top + r.height / 2)));
      if (top && top !== a && !a.contains(top) && !top.contains(a)) out.push(`footer link ${label(a)} is covered by ${label(top)}`);
    }
    return out;
  }
  if (mode === "cls") return { cls: window.__cls || 0, supported: !!window.__clsSupported };
  return null;
}

const pause = (page, ms) => page.waitForTimeout(ms);

// Walks one screen. `shot(k)` names the k-th filmstrip frame. Returns { frames, problems, warnings, scrolled }.
export async function scrollCheck(page, { dir, base }) {
  const problems = [];
  const warnings = [];
  const frames = [];
  const frame = async (k) => { const file = `${base}-${k}.png`; await page.screenshot({ path: path.join(dir, file), caret: "initial" }); frames.push(file); };

  await page.evaluate(probeInPage, { mode: "start", minFooterTap: MIN_FOOTER_TAP });
  await page.evaluate(() => window.scrollTo(0, 0));
  let cur = await page.evaluate(probeInPage, { mode: "state", minFooterTap: MIN_FOOTER_TAP });
  await frame(0);
  const flag = (sentence) => problems.push(`${SCROLL_STOP}: ${sentence}`);
  const seenCovered = new Set();
  const noteCovered = (st, where) => { for (const c of st.covered) { const k = `${c.what}|${c.by}`; if (!seenCovered.has(k)) { seenCovered.add(k); flag(`${c.what} is covered by ${c.by} ${where}`); } } };
  noteCovered(cur, "at the top");

  for (const c of await page.evaluate(probeInPage, { mode: "cutoff", minFooterTap: MIN_FOOTER_TAP })) flag(c);

  const stepPx = Math.round(cur.vh * STEP_FRACTION);
  let k = 0;
  let guard = 0;
  while (cur.y < cur.max - 1 && guard++ < 40) {
    const before = cur;
    const target = Math.min(before.max, before.y + stepPx);
    await page.evaluate((t) => window.scrollTo({ top: t, behavior: "instant" }), target);
    await pause(page, PAUSE_MS);
    cur = await page.evaluate(probeInPage, { mode: "state", minFooterTap: MIN_FOOTER_TAP });
    k += 1;
    await frame(k);
    const atBottom = target >= before.max - 1;
    if (!atBottom && Math.abs(cur.y - target) > TOLERANCE_PX) flag(`scroll step ${k} went to ${Math.round(cur.y)} px, not ${target} px`);
    if (Math.abs(cur.height - before.height) > TOLERANCE_PX) flag(`page height changed ${Math.round(before.height)} to ${Math.round(cur.height)} px while scrolling (step ${k})`);
    const moved = cur.y - before.y;
    const byKey = new Map(before.anchors.map((a) => [a.what + a.k, a]));
    let worst = 0, worstWhat = "";
    for (const a of cur.anchors) {
      const was = byKey.get(a.what + a.k);
      if (!was) continue;
      const slip = Math.abs((a.top - was.top) + moved);
      if (slip > worst) { worst = slip; worstWhat = a.what; }
    }
    if (worst > TOLERANCE_PX) flag(`${worstWhat} jumped ${Math.round(worst)} px more than the page scrolled (step ${k})`);
    for (const f of cur.fixedHeights) {
      const was = before.fixedHeights.find((x) => x.what === f.what);
      if (was && Math.abs(was.h - f.h) > FIXED_HEIGHT_PX) flag(`${f.what} (fixed) changed height ${Math.round(was.h)} to ${Math.round(f.h)} px (step ${k})`);
    }
    noteCovered(cur, `at scroll step ${k}`);
  }
  if (k > 0) {
    for (const f of await page.evaluate(probeInPage, { mode: "footer", minFooterTap: MIN_FOOTER_TAP })) flag(f);
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await pause(page, PAUSE_MS);
    await frame(k + 1);
    const top = await page.evaluate(probeInPage, { mode: "state", minFooterTap: MIN_FOOTER_TAP });
    if (top.y > TOLERANCE_PX) flag(`scrolling back up stopped at ${Math.round(top.y)} px, not the top`);
  } else {
    for (const f of await page.evaluate(probeInPage, { mode: "footer", minFooterTap: MIN_FOOTER_TAP })) flag(f);
  }
  const { cls, supported } = await page.evaluate(probeInPage, { mode: "cls", minFooterTap: MIN_FOOTER_TAP });
  if (supported && cls > CLS_FAIL) flag(`layout shift ${cls.toFixed(3)} during the scroll, over ${CLS_FAIL}`);
  else if (supported && cls > CLS_WARN) warnings.push(`layout shift ${cls.toFixed(3)} during the scroll (warn from ${CLS_WARN})`);
  return { frames, problems, warnings, scrolled: k > 0, cls: supported ? Number(cls.toFixed(3)) : null };
}
