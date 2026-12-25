// Picture-only run for the hand review of PR 73. Lives on a throwaway branch, never merged.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { SHORT_TAKES } from "./short-takes.mjs";
import { noOverflow, signIn, GATE } from "./steps.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const OWNER = { email: "venue-owner@booth.invalid", password: "local-bar-not-a-secret" };
const HQ = { email: "hq-owner@booth.invalid", password: "local-hq-not-a-secret" };
const booth = "sample";
const PHONES = [{ width: 320, height: 640 }, { width: 390, height: 844 }];

const run = (...args) => {
  const r = spawnSync(args[0], args.slice(1), { cwd: ROOT, encoding: "utf8", env: { ...process.env, BOOTH_HQ_OWNER_PASSWORD: HQ.password, BOOTH_VENUE_OWNER_PASSWORD: OWNER.password } });
  if (r.status !== 0) throw new Error(`setup failed: ${args.join(" ")}\n${r.stderr}`);
};
test.beforeAll(() => { run("node", "scripts/seed.mjs", "--target", "local"); run("npx", ...SHORT_TAKES); });
test.beforeEach(({}, info) => { test.skip(info.project.name === "small-320", "The iphone project pictures 320 px itself."); });

async function shot(page, info, name) {
  const keep = async (file) => {
    if (process.env.BOOTH_PICTURES) await page.screenshot({ path: path.join(process.env.BOOTH_PICTURES, `${file}.png`), fullPage: true, animations: "disabled" });
  };
  if (info.project.name !== "iphone") {
    await noOverflow(page);
    return keep(`page-tablet-${name}`);
  }
  const was = page.viewportSize();
  for (const size of PHONES) for (const colorScheme of ["light", "dark"]) {
    await page.setViewportSize(size);
    await page.emulateMedia({ colorScheme });
    await noOverflow(page);
    await keep(`page-phone-${size.width}-${colorScheme}-${name}`);
  }
  await page.setViewportSize(was);
  await page.emulateMedia({ colorScheme: null });
}

const call = async (api, method, url, options) => {
  const res = await api[method](url, options);
  expect(res.ok(), `${url} ${res.status()} ${await res.text()}`).toBe(true);
  return res.json();
};
const post = (api, url, data) => call(api, "post", url, { data });
const mp3 = (frames = 8) => {
  const out = Buffer.alloc(frames * 417);
  for (let i = 0; i < frames; i++) out.set([0xff, 0xfb, 0x90, 0x00], i * 417);
  return out;
};

test("pictures: the whole venue page, HQ beats, a pay page with the bar's look, a used-up code", async ({ page, browser }, info) => {
  test.setTimeout(150_000);
  await page.goto("/login?next=/venue");
  await page.getByLabel("Booth password").fill(GATE);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Email").fill(OWNER.email);
  await page.getByLabel("Password", { exact: true }).fill(OWNER.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/venue$/);
  const ipad = await page.context().newPage();
  await Promise.all([ipad.waitForResponse((r) => r.url().endsWith("/api/device/heartbeat") && r.ok()), ipad.goto(`/booth/${booth}?screen=door`)]);

  const art = await page.context().newPage();
  await art.setContent("<div style='width:240px;height:80px;background:#4cc9f0;color:#000;font:700 28px sans-serif;display:flex;align-items:center;justify-content:center'>TEST LOGO</div>");
  const logo = await art.locator("div").screenshot();
  await art.close();
  await call(page.request, "post", "/api/venue/logo", { data: logo, headers: { "content-type": "image/png" } });
  await post(page.request, "/api/venue/look", { name: "Sample Bar", accent: "#4cc9f0" });

  const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
  await page.reload();
  const price = (await call(page.request, "get", "/api/venue/live")).venue.min_price_cents;
  const card = page.locator("[data-prices] .card").filter({ has: page.locator(`[data-price-now="${booth}"]`) });
  await card.getByText("Schedule a special for set dates").click();
  const special = card.locator("details", { hasText: "Schedule a special for set dates" });
  const label = `Tonight ${info.project.name}`;
  await special.getByLabel("Name").fill(label);
  await special.getByLabel("Starts, in your bar's time").fill(`${day(-1)}T00:00`);
  await special.getByLabel("Ends, in your bar's time").fill(`${day(2)}T23:00`);
  await special.getByLabel("Price in dollars").fill((price / 100).toFixed(2));
  await special.getByRole("button", { name: "Save special" }).click();
  await expect(card.locator(`[data-specials="${booth}"]`)).toContainText(label);

  const code = `TEST-ONCE-${info.project.name.toUpperCase()}`;
  const codes = page.locator("[data-codes]");
  await codes.getByLabel("Code", { exact: true }).fill(code);
  await codes.getByLabel("Price in dollars with this code").fill((price / 100).toFixed(2));
  await codes.getByLabel("How many times it can be used (empty for no limit)").fill("1");
  await codes.getByRole("button", { name: "Save code" }).click();
  await expect(codes.locator("[data-code-list]")).toContainText(code);

  const beats = page.locator("[data-beats]");
  const name = `TEST beat ${info.project.name}`;
  await beats.getByLabel("Name of the beat").fill(name);
  await beats.getByLabel("The MP3 file (under 15 MB)").setInputFiles({ name: "test.mp3", mimeType: "audio/mpeg", buffer: mp3() });
  await beats.locator('input[name="agreed"]').check();
  await beats.getByRole("button", { name: "Send to Top Barz" }).click();
  await expect(beats.locator("[data-beat]", { hasText: name })).toHaveAttribute("data-status", "waiting");

  await post(page.request, "/api/venue/hours", { hours: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, open: "00:00", close: "23:59" })) });
  await page.reload();
  await expect(page.locator("[data-beats] [data-beat]").first()).toBeVisible();
  await expect(page.locator("[data-code-list]")).toContainText(code);
  await shot(page, info, "venue-whole");
  await post(page.request, "/api/venue/hours", { hours: [] });

  const hq = await browser.newContext({ viewport: page.viewportSize() });
  const hqPage = await hq.newPage();
  await signIn(hqPage, "/admin");
  await hqPage.getByLabel("Email").fill(HQ.email);
  await hqPage.getByLabel("Password", { exact: true }).fill(HQ.password);
  await hqPage.getByRole("button", { name: "Sign in" }).click();
  await expect(hqPage.locator("[data-booths]")).toBeVisible({ timeout: 15000 });
  await hqPage.goto("/admin#/beats");
  await expect(hqPage.locator("[data-beat]", { hasText: name })).toHaveAttribute("data-status", "waiting");
  await shot(hqPage, info, "hq-beats");
  await hq.close();

  await post(page.request, "/api/session/finish", { booth });
  await page.goto(`/pay/${booth}`);
  await expect(page.locator("[data-venue-logo]")).toBeVisible();
  await expect(page.getByLabel("First name")).toBeVisible();
  await shot(page, info, "pay-bar-look");

  // Use the code's one use, then meet the same code again.
  const { checkout } = await post(page.request, "/api/checkout/open", { booth });
  await post(page.request, "/api/checkout/promo", { checkout: checkout.id, code });
  await post(page.request, "/api/checkout/pay", { checkout: checkout.id, name: "Test Once", email: "test-once@booth.invalid", consents: { recording_terms: true, age_21: true, marketing: false } });
  await page.context().clearCookies({ name: /checkout/i });
  await page.goto(`/pay/${booth}`);
  await page.getByText("I have a promo code").click();
  await page.getByRole("textbox", { name: "Promo code" }).fill(code);
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByText("That code has been used up.")).toBeVisible();
  await shot(page, info, "pay-code-used-up");
});
