// The bar's dashboard in a real browser: a sale lands by itself within 5 seconds, the price changes, a contest launches in under a
// minute, and a simulated payout goes from available to paid out.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { test, expect } from "@playwright/test";

const ROOT = path.resolve(import.meta.dirname, "..");
const GATE = "local-gate-not-a-secret"; // the dev script's own non-secret value (package.json "dev")
const OWNER = { email: "venue-owner@booth.invalid", password: "local-bar-not-a-secret" };
const run = (cmd, args, env = {}) => {
  const r = spawnSync(cmd, args, { cwd: ROOT, encoding: "utf8", env: { ...process.env, ...env } });
  if (r.status !== 0) throw new Error(`${args.slice(0, 3).join(" ")} failed: ${r.stderr || r.stdout}`);
};
// A paid order, written the way fulfil() writes one.
const sale = (name, cents, share) => run("npx", ["wrangler", "d1", "execute", "topbarz-booth", "--local", "--command",
  `INSERT INTO orders (id, venue_id, booth_id, customer_name, payment_kind, price_cents, price_source, venue_share_bps, share_basis, fee_payer, fee_cents, venue_cents, platform_cents, status, is_sample, created_at) VALUES ('e2e-${name}', 'venue-sample-bar', 'booth-sample-1', '${name}', 'simulated', ${cents}, 'base', 5000, 'gross_sale', 'platform', 0, ${share}, ${cents - share}, 'paid', 0, '${new Date().toISOString()}')`]);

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
const noOverflow = async (page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
const post = (page, url, data) => page.request.post(url, { data });

test("a sale lands within 5 seconds with no reload, and sample data stays apart", async ({ page }, info) => {
  await openBar(page);
  await expect(page.locator(".test-label")).toBeVisible();
  const sessions = page.locator("[data-total=today] [data-sessions]");
  const before = Number(await sessions.textContent());
  await page.evaluate(() => { window.sameLoad = true; });
  const name = `Marcus${info.project.name.replace(/\W/g, "")}`;
  sale(name, 100, 50);
  await expect(page.locator("[data-feed]")).toContainText(`${name} paid $1.00`, { timeout: 5000 });
  await expect(sessions).toHaveText(String(before + 1), { timeout: 1000 });
  expect(await page.evaluate(() => window.sameLoad)).toBe(true);
  await noOverflow(page);
  // Not luck: the page keeps asking, and never leaves 5 seconds between two answers.
  const asked = () => page.waitForResponse((r) => r.url().includes("/api/venue/live"), { timeout: 5000 });
  for (let i = 0; i < 3; i += 1) await asked();

  await page.getByRole("button", { name: "Sample data" }).click();
  await expect(page.locator("[data-sample-note]")).toBeVisible();
  await expect(page.locator("[data-feed]")).not.toContainText(name);
  await expect(page.locator("[data-actions]")).toBeHidden();
  await page.getByRole("button", { name: "Live test data" }).click();
  await expect(page.locator("[data-feed]")).toContainText(name);
});

test("change the price: typing is not wiped by an update, a bad price is explained, a good one shows within 5 seconds", async ({ page }) => {
  await openBar(page);
  await post(page, "/api/venue/price", { booth: "sample", price_cents: 100 });
  const now = page.locator("[data-price-now=sample]");
  await expect(now).toHaveText("$1.00", { timeout: 5000 });
  const box = page.getByLabel("New price in dollars");
  await box.fill("99");
  await page.waitForResponse((r) => r.url().includes("/api/venue/live"));
  await page.waitForResponse((r) => r.url().includes("/api/venue/live"));
  await expect(box).toHaveValue("99");
  await page.getByRole("button", { name: "Set the price" }).click();
  await expect(page.getByText("Pick a price from $0.00 to $10.00.")).toBeVisible();
  await box.fill("7.50");
  await page.getByRole("button", { name: "Set the price" }).click();
  await expect(now).toHaveText("$7.50", { timeout: 5000 });
  await post(page, "/api/venue/price", { booth: "sample", price_cents: 100 });
});

// The door screen arrives with P1; until then there is no door to look at.
const NO_DOOR = !fs.existsSync(path.join(ROOT, "functions/api/door/state.js"));
test("the bar changes the price and the door's screen shows it within 5 seconds, with no reload", async ({ page, context }) => {
  test.skip(NO_DOOR, "the door (P1) is not in this tree yet");
  await openBar(page);
  await post(page, "/api/session/finish", { booth: "sample" }); // whatever an earlier journey left behind
  await post(page, "/api/venue/price", { booth: "sample", price_cents: 100 });
  const door = await context.newPage();
  await door.goto("/booth/sample");
  const price = door.locator("[data-price]");
  await expect(price).toHaveText("$1.00", { timeout: 15_000 });
  await page.getByLabel("New price in dollars").fill("7.50");
  await page.getByRole("button", { name: "Set the price" }).click();
  await expect(page.getByText("Price set to $7.50.")).toBeVisible();
  await expect(price).toHaveText("$7.50", { timeout: 5000 });
  await post(page, "/api/venue/price", { booth: "sample", price_cents: 100 });
});

test("a quick contest: typed, previewed, launched in under a minute, then ended", async ({ page }) => {
  await openBar(page);
  const running = (await (await page.request.get("/api/venue/live")).json()).contest;
  if (running?.status === "live") await post(page, "/api/venue/contest", { end: running.id });
  await expect(page.getByLabel("What should they make?")).toBeVisible({ timeout: 5000 });
  const started = Date.now();
  await page.locator("[data-contest]").getByLabel("Name", { exact: true }).fill("Love Song Contest");
  await page.getByLabel("What should they make?").fill("Make a love song for February");
  await page.getByLabel("Prize").fill("Dinner for two");
  await page.getByRole("button", { name: "Preview" }).click();
  await expect(page.locator("[data-contest-preview]")).toContainText("Demo prize, not awarded");
  await page.getByRole("button", { name: "Launch" }).click();
  const card = page.locator("[data-contest-live]");
  await expect(card).toContainText("days left", { timeout: 5000 });
  expect(Date.now() - started).toBeLessThan(60_000);
  await expect(card).toContainText("Love Song Contest");
  await noOverflow(page);
  await page.getByRole("button", { name: "End contest now" }).click();
  await page.getByRole("button", { name: "Tap again to end it now" }).click();
  await expect(card).toContainText("Last contest: Love Song Contest", { timeout: 5000 });
});

test("connect the test bank and run a simulated payout, labelled as simulated all the way", async ({ page }, info) => {
  await openBar(page);
  sale(`Payout${info.project.name.replace(/\W/g, "")}`, 200, 100);
  await post(page, "/api/connect/onboard", { result: "disconnect" });
  const state = page.locator("[data-connect-state]");
  await expect(state).toHaveText("Not connected", { timeout: 5000 });
  await page.getByRole("button", { name: "Connect your bank" }).click();
  await expect(page.getByRole("heading", { name: "SIMULATED STRIPE ONBOARDING" })).toBeVisible();
  await page.getByRole("button", { name: "Finish with the test bank" }).click();
  await expect(page.locator("[data-paid]")).toContainText("Simulated Test Bank, ending 0000");
  await expect(page.locator("[data-paid]")).toContainText("no real money");
  await page.getByRole("button", { name: "Pay out now" }).click();
  await expect(page.locator("[data-money=on-the-way]")).not.toHaveText("$0.00");
  await expect(page.locator("[data-money=available]")).toHaveText("$0.00");
  await expect(state).toHaveText("Paid", { timeout: 15_000 });
  await expect(page.locator("[data-money=on-the-way]")).toHaveText("$0.00");
  await expect(page.locator("[data-money=paid-out]")).not.toHaveText("$0.00");
});
