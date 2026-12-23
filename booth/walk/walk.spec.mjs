// The customer walk: three people at a bar, one booth iPad, their phones. Every screen from the password to the song link on a phone,
// in WebKit (the engine under every iPad and iPhone browser), at three sizes. It records a screenshot, the words on screen, the time each step took and
// the audit (tap targets under 44 px, text under 12 px, sideways scroll, console errors) into walk-out/, which CI keeps as an artifact.
// TEST mode only: the checkout is the simulated one and the promo is FREETEST. Nothing here has a live key to use.
import fs from "node:fs";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { auditInPage, MIN_TAP, MIN_TEXT_PX } from "./audit.mjs";
import { GATE } from "../e2e/steps.mjs";

const OUT = path.join(import.meta.dirname, "..", "walk-out");
const booth = "sample";
test.setTimeout(240_000);

// The microphone is a quiet tone from a second audio context: WebKit on a build machine has no real one, and a tone is all the booth needs to hear.
const FAKE_MIC = () => {
  navigator.mediaDevices.getUserMedia = async () => {
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    gain.gain.value = 0.05;
    const dest = ctx.createMediaStreamDestination();
    osc.connect(gain).connect(dest);
    osc.start();
    return dest.stream;
  };
};

class Walk {
  constructor(project) {
    this.project = project;
    this.dir = path.join(OUT, project);
    fs.rmSync(this.dir, { recursive: true, force: true });
    fs.mkdirSync(this.dir, { recursive: true });
    this.steps = [];
    this.problems = [];
    this.t0 = Date.now();
    this.last = this.t0;
  }
  watch(page, who) {
    page.on("console", (m) => { if (m.type() === "error") this.problems.push({ who, kind: "console", text: m.text().slice(0, 200) }); });
    page.on("pageerror", (e) => this.problems.push({ who, kind: "pageerror", text: String(e.message).slice(0, 200) }));
  }
  async step(page, who, id, note = "") {
    const n = String(this.steps.length + 1).padStart(2, "0");
    const now = Date.now();
    const a = await page.evaluate(auditInPage, { minTap: MIN_TAP, minText: MIN_TEXT_PX });
    const file = `${n}-${who}-${id}.png`;
    await page.screenshot({ path: path.join(this.dir, file) });
    this.steps.push({ n, who, id, note, shot: file, ms: now - this.last, ...a, viewport: page.viewportSize() });
    this.last = Date.now();
  }
  finish() {
    fs.writeFileSync(path.join(this.dir, "steps.json"), JSON.stringify({ steps: this.steps, problems: this.problems }, null, 1));
    const lines = [`# Walk: ${this.project}`, ""];
    for (const s of this.steps) {
      lines.push(`## ${s.n} ${s.who}: ${s.id} (${(s.ms / 1000).toFixed(1)} s)`, `![](${s.shot})`, `Heading: ${s.heading || "-"}`, `Says: ${s.text}`);
      if (s.note) lines.push(`Note: ${s.note}`);
      if (s.small.length) lines.push(`Tap targets under ${MIN_TAP}px: ${s.small.map((x) => `${x.what} ${x.w}x${x.h}`).join("; ")}`);
      if (s.tiny.length) lines.push(`Text under ${MIN_TEXT_PX}px: ${s.tiny.map((x) => `${x.what} ${x.px}px`).join("; ")}`);
      if (s.overflow) lines.push(`Sideways scroll: ${s.overflow}px`);
      lines.push("");
    }
    if (this.problems.length) lines.push("## Console and page errors", ...this.problems.map((p) => `- ${p.who} ${p.kind}: ${p.text}`));
    fs.writeFileSync(path.join(this.dir, "walk.md"), lines.join("\n"));
  }
  // What the walk found, as one list. The walk fails on any entry: a new screen that is cramped or tiny goes red here.
  findings() {
    const out = [];
    for (const s of this.steps) {
      for (const x of s.small) out.push(`${s.n} ${s.id}: tap target ${x.what} is ${x.w}x${x.h}`);
      for (const x of s.tiny) out.push(`${s.n} ${s.id}: text ${x.what} is ${x.px}px`);
      if (s.overflow) out.push(`${s.n} ${s.id}: scrolls sideways by ${s.overflow}px`);
    }
    for (const p of this.problems) out.push(`${p.who} ${p.kind}: ${p.text}`);
    return out;
  }
}

async function empty(page) { await page.request.post("/api/session/finish", { data: { booth } }); }

test("the whole customer path, gate to song link on a phone", async ({ page, browser }, info) => {
  const walk = new Walk(info.project.name);
  let phoneCtx = null;
  let phone = null;
  try {
  walk.watch(page, "booth");
  await page.addInitScript(FAKE_MIC);

  // 1. Arrival at the booth address with no password.
  await page.goto(`/booth/${booth}`);
  await walk.step(page, "booth", "arrive-gate", "first screen a person sees");
  await page.getByLabel("Booth password").fill("not-the-password");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await walk.step(page, "booth", "wrong-password");
  await page.getByLabel("Booth password").fill(GATE);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.locator("[data-pay-url]")).toBeVisible({ timeout: 20_000 });
  await empty(page);
  await page.reload();
  await expect(page.locator("[data-pay-url]")).toBeVisible({ timeout: 20_000 });
  await walk.step(page, "booth", "door-idle", "QR, price, and the two ways in");

  // 2. The phone scans the QR.
  phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  phone = await phoneCtx.newPage();
  walk.watch(phone, "phone");
  await phone.goto(await page.locator("[data-pay-url]").getAttribute("data-pay-url"));
  await expect(phone.locator("[data-price]")).toBeVisible();
  await walk.step(phone, "phone", "pay-arrive", "price on the first screen?");
  await phone.getByRole("button", { name: /^Pay / }).click();
  await expect(phone.getByRole("alert")).toBeVisible();
  await walk.step(phone, "phone", "pay-empty-submit", "tapped Pay with nothing filled in");
  await phone.getByLabel("First name").fill("Marcus");
  await phone.getByLabel("Email").fill("marcus@walk.invalid");
  await phone.getByLabel(/I agree to be recorded/).check();
  await phone.getByLabel(/21 or older/).check();
  await walk.step(phone, "phone", "pay-filled");
  await phone.getByRole("button", { name: /^Pay / }).click();
  await expect(phone.getByRole("heading", { name: "SIMULATED PAYMENT" })).toBeVisible();
  await walk.step(phone, "phone", "pay-simulated", "stand-in for the card sheet");
  await phone.getByRole("button", { name: /simulated/ }).click();
  await expect(phone.locator("[data-code]")).toHaveText(/^\d{4}$/);
  const code = (await phone.locator("[data-code]").textContent()).trim();
  await walk.step(phone, "phone", "code-shown", "what they get after paying");

  // 3. The door.
  await page.locator("[data-action=code]").click();
  await walk.step(page, "booth", "keypad");
  const wrong = code === "0000" ? "1111" : "0000";
  for (const n of wrong) await page.getByRole("button", { name: n, exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "INVALID CODE" })).toBeVisible();
  await walk.step(page, "booth", "keypad-wrong-code");
  for (const n of code) await page.getByRole("button", { name: n, exact: true }).click();
  await expect(page.getByText("WELCOME, STEP INSIDE")).toBeVisible();
  await walk.step(page, "booth", "door-open");
  await expect(phone.getByText("THE DOOR IS OPEN")).toBeVisible({ timeout: 15_000 });
  await walk.step(phone, "phone", "door-open-on-phone");

  // 4. Inside: microphone, beat, three takes.
  await expect(page.locator("[data-action=start]")).toBeVisible({ timeout: 20_000 });
  await walk.step(page, "booth", "welcome-mic");
  await page.locator("[data-action=start]").click();
  await expect(page.locator("[data-pick]").first()).toBeVisible({ timeout: 20_000 });
  await walk.step(page, "booth", "choose-beat");
  await page.locator("[data-pick]").first().click();
  await walk.step(page, "booth", "beat-picked");

  // A take that fails to register is walked once: the booth says so and the attempt is not used.
  let refuseOnce = true;
  await page.route("**/api/session/takes/start", (route) => { if (refuseOnce) { refuseOnce = false; return route.abort("failed"); } return route.continue(); });
  await page.locator("[data-action=record]").click();
  await expect(page.getByText(/did not count/)).toBeVisible({ timeout: 30_000 });
  await walk.step(page, "booth", "take-failed", "network dropped as the take began");
  await expect(page.getByText("Attempt 1 of 3")).toBeVisible();
  await page.locator("[data-pick]").first().click();

  for (const k of [1, 2, 3]) {
    await page.locator("[data-action=record]").click();
    await expect(page.getByText(`Attempt ${k} of 3`)).toBeVisible();
    if (k === 1) await walk.step(page, "booth", "get-ready");
    await expect(page.locator("[data-action=stop]")).toBeVisible({ timeout: 20_000 });
    if (k === 1) await walk.step(page, "booth", "recording");
    await expect(page.locator("[data-action=keep]")).toBeVisible({ timeout: 30_000 });
    if (k === 1) await walk.step(page, "booth", "take-1-done");
    if (k < 3) { await page.locator("[data-action=again]").click(); if (k === 1) await expect(page.locator("[data-pick]").first()).toBeVisible(); if (k === 1) await page.locator("[data-pick]").first().click(); }
  }
  await expect(page.locator("[data-none-left]")).toBeVisible();
  await walk.step(page, "booth", "three-takes-pick-one", "no fourth attempt offered");

  // 5. Keep one, name it, download, link.
  await page.getByLabel("Take 2").first().check();
  await page.locator("[data-action=keep]").click();
  await walk.step(page, "booth", "name-song");
  await page.getByLabel("Name your song").fill("Last Call");
  await page.getByRole("button", { name: "Save my song" }).click();
  await expect(page.getByRole("heading", { name: "Last Call" })).toBeVisible({ timeout: 20_000 });
  await walk.step(page, "booth", "song-saved", "download, send, link");
  await expect(page.locator("[data-uploads]")).toBeHidden({ timeout: 30_000 });
  const link = await page.locator("[data-song-url]").getAttribute("data-song-url");

  // 6. The link on a phone.
  await phone.goto(link);
  await expect(phone.getByRole("heading", { name: "Last Call" })).toBeVisible();
  await walk.step(phone, "phone", "song-link");

  await page.locator("[data-action=done]").click();
  await expect(page.getByText("THANKS, MARCUS")).toBeVisible();
  await walk.step(page, "booth", "thanks");
  await expect(page.locator("[data-action=code]")).toBeVisible({ timeout: 25_000 });
  await walk.step(page, "booth", "reset-for-next-person");
  } catch (e) {
    // Whatever stopped the walk is itself a finding: keep what the screen showed at that moment.
    // What this browser can do with sound, so a stop at the microphone says which part is missing.
    const probe = await page.evaluate(async () => {
      const out = [];
      const tryIt = async (name, fn) => { try { await fn(); out.push(`${name}: ok`); } catch (err) { out.push(`${name}: ${err?.name} ${err?.message}`); } };
      let ctx;
      await tryIt("AudioContext", () => { ctx = new AudioContext(); });
      await tryIt("resume", () => ctx.resume());
      let stream;
      await tryIt("getUserMedia", async () => { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); });
      await tryIt("addModule", () => ctx.audioWorklet.addModule("/js/session/audio/recorder-worklet.js"));
      await tryIt("MediaStreamSource", () => ctx.createMediaStreamSource(stream));
      return out.join("; ");
    }).catch((err) => `probe failed: ${err.message}`);
    await walk.step(page, "booth", "STOPPED-HERE", `${String(e.message).split("\n")[0].slice(0, 200)} | ${probe}`).catch(() => {});
    if (phone) await walk.step(phone, "phone", "STOPPED-HERE-phone").catch(() => {});
    throw e;
  } finally {
    walk.finish();
    await empty(page).catch(() => {});
    await phoneCtx?.close().catch(() => {});
  }
  expect(walk.findings(), "the walk found problems: see walk-out/<project>/walk.md").toEqual([]);
});
