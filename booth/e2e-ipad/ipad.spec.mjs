// A bar customer at the wall-mounted iPad, and the bar owner at theirs, in WebKit at four real iPad sizes.
// Test logins only: the gate password is the dev script's own non-secret value (package.json "dev", e2e/steps.mjs), the bar
// owner's is the local non-secret one e2e/venue.spec.mjs uses. Nothing here can reach a real login, card or microphone.
import path from "node:path";
import { spawnSync } from "node:child_process";
import { test, expect } from "@playwright/test";
import { emptyBooth, fillPay, GATE, signIn } from "../e2e/steps.mjs";
import { audit, reachable, withKeyboard } from "./audit.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const OWNER = { email: "venue-owner@booth.invalid", password: "local-bar-not-a-secret" };
const booth = "sample-2";
const run = (cmd, args, env = {}) => {
  const r = spawnSync(cmd, args, { cwd: ROOT, encoding: "utf8", env: { ...process.env, ...env } });
  if (r.status !== 0) throw new Error(`${args.slice(0, 3).join(" ")} failed: ${r.stderr || r.stdout}`);
};
const SIZES = { "ipad-gen7-portrait": [810, 1080], "ipad-gen7-landscape": [1080, 810], "ipad-pro11-portrait": [834, 1194], "ipad-pro11-landscape": [1194, 834] };

test("this really is an iPad in WebKit, at the size its name says (a green run on the wrong screen proves nothing)", async ({ page, browserName }, info) => {
  await page.goto("/robots.txt");
  expect(browserName).toBe("webkit");
  const [w, h] = SIZES[info.project.name];
  expect(page.viewportSize()).toEqual({ width: w, height: h });
  const facts = await page.evaluate(() => ({ ua: navigator.userAgent, touch: navigator.maxTouchPoints, w: innerWidth, h: innerHeight }));
  expect(facts.ua).toMatch(/iPad|Macintosh/); // iPadOS 13+ says Macintosh; the touch points tell it apart
  expect(facts.touch).toBeGreaterThan(0);
  expect([facts.w, facts.h]).toEqual([w, h]);
});

// ── The customer ─────────────────────────────────────────────────────────────

test("the door: the QR and the code pad fit the screen, every button is a finger's size, nothing covers anything", async ({ page }) => {
  await signIn(page, `/booth/${booth}?screen=door`);
  await emptyBooth(page, booth);
  await expect(page.locator("[data-pay-url]")).toBeVisible({ timeout: 15000 });
  await audit(page, "door");
  await page.locator("[data-action=code]").click();
  await expect(page.getByRole("button", { name: "1", exact: true })).toBeVisible();
  await audit(page, "door code pad");
});

test("pay on this iPad, enter, reload, turn the iPad, and the booth is still theirs", async ({ page }) => {
  await signIn(page, `/booth/${booth}`);
  await emptyBooth(page, booth);
  await audit(page, "door (pay here)");
  await page.locator("[data-action=pay-here]").click();
  await expect(page.getByLabel("First name")).toBeVisible();
  await audit(page, "pay form");

  // Typing with the keyboard up: the page is only what the keyboard leaves; the person scrolls to the button.
  await withKeyboard(page, async () => {
    await fillPay(page, { name: "Dee", promo: "FREETEST" });
    await reachable(page, page.getByRole("button", { name: "Get my code, free" }), "the pay button");
  });
  await audit(page, "pay form filled");
  await page.getByRole("button", { name: "Get my code, free" }).click();
  await expect(page.locator("[data-code]")).toHaveText(/^\d{4}$/);
  await audit(page, "the code");
  await page.getByRole("button", { name: "Enter the booth" }).click();
  await expect(page.getByRole("heading", { name: "WELCOME, DEE" })).toBeVisible({ timeout: 15000 });
  await audit(page, "welcome");

  // The session is the server's: a reload (Safari discarding the tab) brings the same person back, never the door.
  await page.reload();
  await expect(page).not.toHaveURL(/\/login/);
  await expect(page.getByRole("heading", { name: "WELCOME, DEE" })).toBeVisible({ timeout: 15000 });
  await expect(page.locator("[data-action=start]")).toBeVisible();
  const now = await (await page.request.get(`/api/session/current?booth=${booth}`)).json();
  expect(now.phase).not.toBe("none");

  // Someone turns the iPad on the wall.
  const full = page.viewportSize();
  await page.setViewportSize({ width: full.height, height: full.width });
  await expect(page.getByRole("heading", { name: "WELCOME, DEE" })).toBeVisible();
  await audit(page, "welcome, iPad turned");
  await page.setViewportSize(full);
  await page.locator("[data-action=leave]").click();
  await expect(page.locator("[data-action=code]")).toBeVisible({ timeout: 15000 });
});

test("the microphone is off: the help screen fits and its way out is a finger's size", async ({ page }) => {
  await page.addInitScript(() => {
    const refuse = async () => { throw new DOMException("denied", "NotAllowedError"); };
    Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia: refuse, enumerateDevices: async () => [] }, configurable: true });
  });
  await signIn(page, `/booth/${booth}`);
  await emptyBooth(page, booth);
  await page.locator("[data-action=pay-here]").click();
  await fillPay(page, { name: "Dee", promo: "FREETEST" });
  await page.getByRole("button", { name: "Get my code, free" }).click();
  await page.getByRole("button", { name: "Enter the booth" }).click();
  await page.locator("[data-action=start]").click();
  await expect(page.getByText("The microphone is off for this page.")).toBeVisible();
  await audit(page, "microphone help");
  await withKeyboard(page, () => reachable(page, page.locator("[data-action=start]"), "the try-again button"));
  await page.locator("[data-action=leave]").click();
  await emptyBooth(page, booth);
});

test("three screens of recording: pick a beat, record, keep it, name it (a stand-in microphone), nothing cut off with the keyboard up", async ({ page }) => {
  // WebKit on a CI machine has no microphone; a tone stands in so the screens after "Start" can be reached.
  await page.addInitScript(() => {
    const tone = async () => { const c = new AudioContext(); const o = c.createOscillator(); const d = c.createMediaStreamDestination(); o.connect(d); o.start(); return d.stream; };
    Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia: tone, enumerateDevices: async () => [] }, configurable: true });
  });
  await signIn(page, `/booth/${booth}`);
  await emptyBooth(page, booth);
  await page.goto(`/pay/${booth}?here=1`);
  await fillPay(page, { name: "Dee", promo: "FREETEST" });
  await page.getByRole("button", { name: "Get my code, free" }).click();
  await page.getByRole("button", { name: "Enter the booth" }).click();
  await page.locator("[data-action=start]").click();
  await expect(page.locator("[data-action=record]")).toBeDisabled();
  await audit(page, "pick a beat");
  await page.locator("[data-pick]").first().click();
  await expect(page.locator("[data-action=record]")).toBeEnabled();
  await audit(page, "beat picked");
  await withKeyboard(page, () => reachable(page, page.locator("[data-action=record]"), "the record button"));

  await page.locator("[data-action=record]").click();
  await expect(page.locator("[data-action=stop]")).toBeVisible({ timeout: 15000 });
  await audit(page, "recording");
  await expect(page.locator("[data-action=keep]")).toBeVisible({ timeout: 25000 });
  await audit(page, "keep or try again");
  await withKeyboard(page, () => reachable(page, page.locator("[data-action=keep]"), "the keep button"));
  await page.locator("[data-action=keep]").click();

  const name = page.getByLabel("Name your song");
  await expect(name).toBeVisible();
  await audit(page, "name your song");
  await withKeyboard(page, async () => {
    await name.fill("Last Call");
    await reachable(page, name, "the song-name field");
    await reachable(page, page.getByRole("button", { name: "Save my song" }), "the save button");
  });
  await page.getByRole("button", { name: "Save my song" }).click();
  await expect(page.getByRole("heading", { name: "Last Call" })).toBeVisible();
  await audit(page, "song saved");
  await page.locator("[data-action=done]").click();
  await expect(page.getByText("THANKS, DEE")).toBeVisible();
  await audit(page, "thank you");
  await expect(page.locator("[data-action=code]")).toBeVisible({ timeout: 20000 });
});

// ── The bar ──────────────────────────────────────────────────────────────────

test.describe("the bar's dashboard", () => {
  test.beforeAll(() => run("node", ["scripts/seed.mjs", "--target", "local"], { BOOTH_VENUE_OWNER_PASSWORD: OWNER.password }));

  async function openBar(page) {
    await page.goto("/login?next=/venue");
    await page.getByLabel("Booth password").fill(GATE);
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByLabel("Email").fill(OWNER.email);
    await page.getByLabel("Password", { exact: true }).fill(OWNER.password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/venue$/);
    await expect(page.locator("[data-venue]")).toHaveText("Sample Bar");
  }

  test("sign in, read the numbers, stay signed in through a reload", async ({ page }) => {
    await page.goto("/login?next=/venue");
    await audit(page, "gate sign-in");
    await openBar(page);
    await audit(page, "dashboard, live test data");
    await page.getByRole("button", { name: "Sample data" }).click();
    await expect(page.locator("[data-sample-note]")).toBeVisible();
    await audit(page, "dashboard, sample data");
    await page.getByRole("button", { name: "Live test data" }).click();
    await page.reload();
    await expect(page).toHaveURL(/\/venue$/);
    await expect(page.locator("[data-venue]")).toHaveText("Sample Bar");
    await audit(page, "dashboard after a reload");
  });

  test("set the price and start a quick contest with the keyboard up", async ({ page }) => {
    await openBar(page);
    await page.request.post("/api/venue/price", { data: { booth: "sample", price_cents: 100 } });
    const running = (await (await page.request.get("/api/venue/live")).json()).contest;
    if (running?.status === "live") await page.request.post("/api/venue/contest", { data: { end: running.id } });
    const box = page.getByLabel("New price in dollars");
    await withKeyboard(page, async () => {
      await box.fill("7.50");
      await reachable(page, box, "the price field");
      await reachable(page, page.getByRole("button", { name: "Set the price" }), "the Set the price button");
    });
    await page.getByRole("button", { name: "Set the price" }).click();
    await expect(page.locator("[data-price-now=sample]")).toHaveText("$7.50", { timeout: 5000 });
    await audit(page, "dashboard, new price");

    await expect(page.getByLabel("What should they make?")).toBeVisible({ timeout: 5000 });
    await withKeyboard(page, async () => {
      await page.locator("[data-contest]").getByLabel("Name", { exact: true }).fill("Love Song Contest");
      await page.getByLabel("What should they make?").fill("Make a love song for February");
      await page.getByLabel("Prize").fill("Dinner for two");
      await reachable(page, page.getByRole("button", { name: "Preview" }), "the Preview button");
    });
    await page.getByRole("button", { name: "Preview" }).click();
    await expect(page.locator("[data-contest-preview]")).toContainText("Demo prize, not awarded");
    await audit(page, "contest preview");
    await withKeyboard(page, () => reachable(page, page.getByRole("button", { name: "Launch" }), "the Launch button"));
    await page.getByRole("button", { name: "Launch" }).click();
    await expect(page.locator("[data-contest-live]")).toContainText("days left", { timeout: 5000 });
    await audit(page, "contest live");
    await page.getByRole("button", { name: "End contest now" }).click();
    await page.getByRole("button", { name: "Tap again to end it now" }).click();
    await expect(page.locator("[data-contest-live]")).toContainText("Last contest: Love Song Contest", { timeout: 5000 });
    await page.request.post("/api/venue/price", { data: { booth: "sample", price_cents: 100 } });
  });

  test("the test bank and a simulated payout read clearly on the iPad", async ({ page }, info) => {
    await openBar(page);
    run("npx", ["wrangler", "d1", "execute", "topbarz-booth", "--local", "--command",
      `INSERT INTO orders (id, venue_id, booth_id, customer_name, payment_kind, price_cents, price_source, venue_share_bps, share_basis, fee_payer, fee_cents, venue_cents, platform_cents, status, is_sample, created_at) VALUES ('ipad-${info.project.name}', 'venue-sample-bar', 'booth-sample-1', 'Ipad', 'simulated', 200, 'base', 5000, 'gross_sale', 'platform', 0, 100, 100, 'paid', 0, '${new Date().toISOString()}')`]);
    await page.request.post("/api/connect/onboard", { data: { result: "disconnect" } });
    await expect(page.locator("[data-connect-state]")).toHaveText("Not connected", { timeout: 5000 });
    await page.getByRole("button", { name: "Connect your bank" }).click();
    await expect(page.getByRole("heading", { name: "SIMULATED STRIPE ONBOARDING" })).toBeVisible();
    await audit(page, "simulated onboarding");
    await page.getByRole("button", { name: "Finish with the test bank" }).click();
    await expect(page.locator("[data-paid]")).toContainText("Simulated Test Bank, ending 0000");
    await audit(page, "bank connected");
    await page.getByRole("button", { name: "Pay out now" }).click();
    await expect(page.locator("[data-connect-state]")).toHaveText("Paid", { timeout: 15000 });
    await audit(page, "paid out");
  });
});
