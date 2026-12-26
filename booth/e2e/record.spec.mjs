// Inside the booth, with a fake microphone: three takes, no fourth, in time with the beat, kept through a lost connection, and the
// private link opens on another device. Chromium only: it is the one browser here that has a microphone to fake. A real iPad is
// Scooter's walkthrough.
import fs from "node:fs";
import { test, expect } from "@playwright/test";
import { emptyBooth, fillPay, noOverflow, signIn } from "./steps.mjs";

const booth = "sample-2";
test.beforeEach(({}, info) => { test.skip(info.project.name !== "ipad", "needs a microphone"); });
test.setTimeout(120_000);

async function enter(page) {
  await signIn(page, `/booth/${booth}`);
  await emptyBooth(page, booth);
  await page.locator("[data-action=pay-here]").click({ timeout: 15000 }); // the way a customer gets there
  await fillPay(page, { promo: "FREETEST" });
  await page.getByRole("button", { name: "Get my code, free" }).click();
  await page.getByRole("button", { name: "Enter the booth" }).click();
  await page.locator("[data-action=start]").click();
  await expect(page.locator("[data-action=record]")).toBeDisabled(); // nothing picked yet
}
const pickBeat = (page, name = "Sample Beat 1") => page.locator("[data-pick]").filter({ hasText: name }).click();
async function takeOne(page, n) {
  await page.locator("[data-action=record]").click();
  await expect(page.getByText(`Attempt ${n} of 3`)).toBeVisible();
  await expect(page.locator("[data-action=stop]")).toBeVisible({ timeout: 10000 });
  await expect(page.locator("[data-action=keep]")).toBeVisible({ timeout: 20000 });
}
const wavSamples = (buf) => { // the left channel, as numbers
  const c = buf.readUInt16LE(22), n = Math.floor((buf.length - 44) / 2 / c);
  return { rate: buf.readUInt32LE(24), x: Float32Array.from({ length: n }, (_, i) => buf.readInt16LE(44 + i * 2 * c) / 32768) };
};

test("three takes, a refresh gives none back, no fourth; pick one, name it, download it, open its link elsewhere", async ({ page, browser, playwright }) => {
  await enter(page);
  await noOverflow(page);
  await page.getByRole("button", { name: "Preview Sample Beat 2" }).click();
  await page.getByRole("button", { name: "Preview Sample Beat 1" }).click();
  await expect(page.getByText("Stop", { exact: true })).toHaveCount(1); // one preview at a time
  await pickBeat(page);
  await takeOne(page, 1);

  await page.reload();
  await page.getByRole("button", { name: "Carry on" }).click();
  await expect(page.locator(".take")).toHaveCount(1);
  await page.locator("[data-action=again]").click();
  await pickBeat(page);
  await takeOne(page, 2);
  await page.locator("[data-action=again]").click();
  await takeOne(page, 3);
  await expect(page.locator(".take")).toHaveCount(3);
  await expect(page.locator("[data-none-left]")).toBeVisible();
  await expect(page.locator("[data-action=again]")).toHaveCount(0);
  const now = await (await page.request.get(`/api/session/current?booth=${booth}`)).json();
  const fourth = await page.request.post("/api/session/takes/start", { data: { session: now.session, beat_id: now.beats[0].id } });
  expect(fourth.status()).toBe(409);
  await noOverflow(page);

  await page.getByLabel("Take 2").first().check();
  await page.locator("[data-action=keep]").click();
  await page.getByLabel("Name your song").fill("Last Call");
  await page.getByRole("button", { name: "Save my song" }).click();
  await expect(page.getByRole("heading", { name: "Last Call" })).toBeVisible();
  await noOverflow(page);
  await page.evaluate(() => { Object.defineProperty(navigator, "canShare", { value: undefined, configurable: true }); });
  const saved = page.waitForEvent("download");
  await page.locator("[data-action=download]").click();
  const file = await saved;
  expect(file.suggestedFilename()).toBe("Last-Call-top-barz.wav");
  const wav = fs.readFileSync(await file.path());
  expect(wavSamples(wav).x.length / 44100).toBeCloseTo(4, 1);
  await page.locator("[data-action=send]").click();
  await expect(page.getByText("Email goes to the team only in test mode")).toBeVisible(); // never "sent" when it was not

  await expect(page.locator("[data-uploads]")).toBeHidden({ timeout: 15000 });
  const link = await page.locator("[data-song-url]").getAttribute("data-song-url");
  const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  await phone.goto(link);
  await expect(phone.getByRole("heading", { name: "Last Call" })).toBeVisible();
  await expect(phone).toHaveURL(/\/s\/[0-9a-f]{64}$/);
  await noOverflow(phone);
  const audio = await phone.request.get(`${new URL(phone.url()).pathname}/audio`);
  expect(Buffer.compare(await audio.body(), wav)).toBe(0); // the link plays the very song they kept
  // The pass runs out while the page is open: the song's details are refused (the server's real answer to a caller with no pass), and the
  // page says what to do. No song is emailed today, so it never sends anyone to an email.
  const stranger = await playwright.request.newContext();
  await phone.route("**/info", async (route) => route.fulfill({ response: await stranger.get(route.request().url()) }));
  await phone.reload();
  await expect(phone.getByRole("heading", { name: "SONG NOT FOUND" })).toBeVisible();
  await expect(phone.getByText("This song link has run out, or it is not complete. Open the full link you were given again.")).toBeVisible();
  await expect(phone.getByRole("link", { name: "Lost your song?" })).toBeVisible();
  await expect(phone.locator("body")).not.toContainText("bar staff"); // staff cannot fetch a song link, and a booth code does not open a song
  await expect(phone.locator("body")).not.toContainText("booth screen");
  await expect(phone.locator("body")).not.toContainText("in your email");
  await stranger.dispose();
  await phone.context().close();

  await page.locator("[data-action=done]").click();
  await expect(page.getByText("THANKS, MARCUS")).toBeVisible();
  await expect(page.locator("[data-action=code]")).toBeVisible({ timeout: 20000 }); // reset for the next person
  await expect(page.locator("body")).not.toContainText(/marcus|Last Call/i);
});

test("the voice sits on the beat: a microphone that hears the beat records it within 30 ms of where it was played", async ({ page }) => {
  // The fake microphone is a wire from the headphones, so what it records is the beat itself.
  await page.addInitScript(() => {
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (to, ...rest) {
      if (to === this.context.destination && this.context instanceof AudioContext) {
        this.context.wire ||= this.context.createMediaStreamDestination();
        if (this instanceof AudioBufferSourceNode) connect.call(this, this.context.wire);
        window.wire = this.context.wire;
      }
      return connect.call(this, to, ...rest);
    };
    const Real = window.AudioContext;
    window.AudioContext = class extends Real { constructor(o) { super(o); this.wire = this.createMediaStreamDestination(); window.wire = this.wire; } get outputLatency() { return 0; } get baseLatency() { return 0; } };
    navigator.mediaDevices.getUserMedia = async () => window.wire.stream;
  });
  await enter(page);
  await pickBeat(page);
  let vocal;
  page.on("request", (r) => { if (r.url().includes("part=vocal")) vocal = r.postDataBuffer(); });
  await takeOne(page, 1);
  await expect.poll(() => Boolean(vocal), { timeout: 15000 }).toBe(true);
  const now = await (await page.request.get(`/api/session/current?booth=${booth}`)).json();
  const beat = wavSamples(await (await page.request.get(`/api/session/beat?booth=${booth}&id=${now.beats[0].id}`)).body());
  const voice = wavSamples(vocal);
  const ms = 1000, step = 1; // compare the loudness curves one millisecond at a time
  const curve = ({ rate, x }) => Float32Array.from({ length: 3800 }, (_, i) => { let s = 0; const a = Math.floor((i * rate) / ms), b = Math.floor(((i + step) * rate) / ms); for (let k = a; k < b; k++) s += Math.abs(x[k] || 0); return s / Math.max(1, b - a); });
  const a = curve(beat), b = curve(voice);
  expect(Math.max(...b)).toBeGreaterThan(0.01); // it really recorded something
  let best = { lag: null, score: -1 };
  for (let lag = -240; lag <= 240; lag++) { let s = 0; for (let i = 240; i < 3500; i++) s += a[i] * (b[i + lag] || 0); if (s > best.score) best = { lag, score: s }; }
  console.log(`voice against beat: ${best.lag} ms`);
  expect(Math.abs(best.lag)).toBeLessThanOrEqual(30);
  await emptyBooth(page, booth);
});

test("the internet drops while a take is saving: it stays on the iPad, through a reload, and arrives when the internet is back", async ({ page }) => {
  await enter(page);
  let down = true;
  await page.route("**/api/session/takes/upload**", (r) => (down ? r.abort("internetdisconnected") : r.continue()));
  await pickBeat(page, "Sample Beat 3");
  await takeOne(page, 1);
  await expect(page.locator("[data-uploads]")).toContainText("Saving 2 recording files");
  await page.reload();
  await expect(page.locator("[data-uploads]")).toContainText("Saving 2 recording files");
  await page.getByRole("button", { name: "Carry on" }).click();
  await expect(page.locator(".take audio")).toHaveCount(1); // and it can still be heard
  const state = async () => (await (await page.request.get(`/api/session/current?booth=${booth}`)).json()).takes[0].state;
  expect(await state()).toBe("started");
  down = false;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.locator("[data-uploads]")).toBeHidden({ timeout: 20000 });
  expect(await state()).toBe("uploaded");
  const left = await page.evaluate(() => new Promise((ok) => { const r = indexedDB.open("topbarz-booth"); r.onsuccess = () => { const q = r.result.transaction("uploads").objectStore("uploads").count(); q.onsuccess = () => ok(q.result); }; }));
  expect(left).toBe(0); // nothing of theirs stays on the iPad
  await emptyBooth(page, booth);
});

test("the microphone is refused: plain steps, no attempt lost, and trying again works", async ({ page }) => {
  await page.addInitScript(() => {
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    let n = 0;
    navigator.mediaDevices.getUserMedia = (c) => (n++ === 0 ? Promise.reject(new DOMException("no", "NotAllowedError")) : real(c));
  });
  await signIn(page, `/booth/${booth}`);
  await emptyBooth(page, booth);
  await page.locator("[data-action=pay-here]").click({ timeout: 15000 }); // the way a customer gets there
  await fillPay(page, { promo: "FREETEST" });
  await page.getByRole("button", { name: "Get my code, free" }).click();
  await page.getByRole("button", { name: "Enter the booth" }).click();
  await page.locator("[data-action=start]").click();
  await expect(page.getByRole("alert")).toContainText("microphone is off");
  await expect(page.locator(".steps li")).toHaveCount(3);
  // The button must not look like the first screen again: it says what it will do, and the last step names it.
  await expect(page.locator("[data-action=start]")).toHaveText("Try again");
  await expect(page.locator(".steps li").nth(2)).toContainText("TRY AGAIN");
  await page.locator("[data-action=start]").click();
  await expect(page.getByText("Attempt 1 of 3")).toBeVisible();
  await emptyBooth(page, booth);
});
