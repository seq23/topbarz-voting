// The customer walk, a real end-to-end journey: three people at a bar, one booth iPad, their phones. Every screen from the password to the
// song link on a phone, in WebKit and Chromium at phone, tablet, iPad and desktop sizes. Each screen gets the scroll check (scroll.mjs, SCROLL_JUMP),
// the audit (tap targets under 44 px, text under 12 px, sideways scroll, console errors), a filmstrip frame per step and a video, all in walk-out/.
// TEST mode only: the checkout is the simulated one and the promo is FREETEST. Nothing here has a live key to use.
import path from "node:path";
import { test, expect } from "@playwright/test";
import { GATE } from "../e2e/steps.mjs";
import { Walk, FAKE_MIC, OUT, booth, empty } from "./lib.mjs";

test.setTimeout(240_000);

test("the whole customer path, gate to song link on a phone", async ({ page, browser }, info) => {
  const walk = new Walk(info.project.name);
  let phoneCtx = null;
  let phone = null;
  try {
  walk.watch(page, "booth");
  // Each refusal the journey provokes on purpose must really happen (lib.mjs ALLOWED): otherwise the step proves nothing.
  walk.mustHaveSeen("wrong-door-code", "empty-pay-form", "bad-promo-code", "take-start-dropped");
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
  // The customer's phone is the same size as the project: at 1440 it is someone opening the link on a laptop.
  const u = info.project.use;
  phoneCtx = await browser.newContext({ viewport: u.viewport, hasTouch: !!u.hasTouch, isMobile: !!u.isMobile, deviceScaleFactor: u.deviceScaleFactor, recordVideo: { dir: path.join(OUT, "_video", info.project.name, "phone"), size: u.viewport } });
  phone = await phoneCtx.newPage();
  walk.watch(phone, "phone");
  await phone.goto(await page.locator("[data-pay-url]").getAttribute("data-pay-url"));
  await expect(phone.locator("[data-price]")).toBeVisible();
  await walk.step(phone, "phone", "pay-arrive", "price on the first screen?");
  await phone.getByRole("button", { name: /^Pay / }).click();
  await expect(phone.getByRole("alert")).toBeVisible();
  await walk.step(phone, "phone", "pay-empty-submit", "tapped Pay with nothing filled in");
  // A promo code that does not exist: the customer is told so and the price does not move.
  await phone.getByText("I have a promo code").click();
  await phone.getByLabel("Promo code").fill("NOTACODE");
  await phone.getByRole("button", { name: "Apply" }).click();
  await expect(phone.getByRole("alert")).toContainText(/promo|code/i);
  await expect(phone.locator("[data-price]")).not.toContainText("with");
  await walk.step(phone, "phone", "pay-bad-promo", "a code that does not exist");
  await phone.getByLabel("Promo code").fill("");
  await phone.getByLabel("First name").fill("Marcus");
  await phone.getByLabel("Email").fill("marcus@walk.invalid");
  await phone.getByLabel(/I agree to be recorded/).check();
  await phone.getByLabel(/21 or older/).check();
  await walk.step(phone, "phone", "pay-filled");
  await phone.getByRole("button", { name: /^Pay / }).click();
  await expect(phone.getByRole("heading", { name: "SIMULATED PAYMENT" })).toBeVisible();
  await walk.step(phone, "phone", "pay-simulated", "stand-in for the card sheet");
  // Go back returns to the form with what was typed, then pay again.
  await phone.getByRole("button", { name: "Go back" }).click();
  await expect(phone.getByLabel("First name")).toHaveValue("Marcus");
  await expect(phone.getByLabel("Email")).toHaveValue("marcus@walk.invalid");
  await expect(phone.getByLabel(/I agree to be recorded/)).toBeChecked();
  await expect(phone.getByLabel(/21 or older/)).toBeChecked();
  await phone.getByRole("button", { name: /^Pay / }).click();
  await expect(phone.getByRole("heading", { name: "SIMULATED PAYMENT" })).toBeVisible();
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
  // START keeps round ends at every width: a full-width ellipse is squashed flat (the iPad finding).
  const start = await page.locator("[data-action=start]").evaluate((el) => ({ h: el.getBoundingClientRect().height, radius: parseFloat(getComputedStyle(el).borderTopLeftRadius) }));
  expect(start.radius).toBeGreaterThanOrEqual(start.h / 2);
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
  await expect(page.locator("[data-uploads]")).toBeHidden({ timeout: 30_000 });
  await walk.step(page, "booth", "song-saved", "download, send, link; the player plays");
  // Download: the file saves (a download event) or the share sheet takes it, and the page says which.
  let saved = false;
  page.once("download", () => { saved = true; });
  await page.locator("[data-action=download]").click();
  await expect(page.getByRole("status").filter({ hasText: /Saved to this device|Shared/ })).toBeVisible({ timeout: 10_000 });
  if (await page.getByText("Saved to this device").isVisible()) await expect.poll(() => saved, { timeout: 10_000 }).toBe(true);
  // Send it to me: in test mode the answer is the team-only line; any answer must be one the page words, never silence or the failure line.
  await page.locator("[data-action=send]").click();
  await expect(page.getByRole("status").filter({ hasText: /Sent to|team only|shortly|on its way/ })).toBeVisible({ timeout: 15_000 });
  await walk.step(page, "booth", "song-sent", "after Download and Send it to me");
  const link = await page.locator("[data-song-url]").getAttribute("data-song-url");

  // 6. The link on a phone.
  // The pay page keeps asking for its status every 2 seconds, and opening the song link replaces the phone's one pass cookie, so a poll
  // already on its way is answered 403 (BOOTH_PASS_SCOPE) while the page is being left. A customer would not see it (the page is gone);
  // the walk leaves the pay page first so that a 403 here is never one it has to excuse.
  await phone.goto("about:blank");
  await phone.goto(link);
  await expect(phone.getByRole("heading", { name: "Last Call" })).toBeVisible();
  await walk.step(phone, "phone", "song-link", "the player has a length and plays");
  let phoneSaved = false;
  phone.once("download", () => { phoneSaved = true; });
  await phone.getByRole("link", { name: "Download" }).click();
  await expect.poll(() => phoneSaved, { timeout: 10_000 }).toBe(true);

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
      out.push(`fake mic: ${window.__fakeMic ?? "init script never ran"}`);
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
