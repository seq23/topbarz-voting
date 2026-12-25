import path from "node:path";
import { test, expect } from "@playwright/test";

const GATE = "local-gate-not-a-secret"; // the dev script's own non-secret value (package.json "dev")

test("a stranger is sent to the sign-in page and sees no booth content", async ({ page }) => {
  await page.goto("/booth/sample");
  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByLabel("Booth password")).toBeVisible();
  const html = await page.content();
  expect(html).not.toContain(GATE);
  expect(html).not.toContain("Sample Bar");
});

test("a guest whose link will not open gets a plain page that says what to do, not the staff password", async ({ page }, info) => {
  test.skip(info.project.name !== "iphone", "one WebKit phone, at both phone widths and both colour schemes");
  for (const [name, address] of [["pay", "/pay/sample"], ["song", `/s/${"0".repeat(64)}`], ["vote", "/vote/nothing"]]) {
    for (const width of [320, 390]) {
      for (const colorScheme of ["light", "dark"]) {
        await page.setViewportSize({ width, height: 700 });
        await page.emulateMedia({ colorScheme });
        const res = await page.goto(address);
        expect(res.status()).toBe(401);
        await expect(page).not.toHaveURL(/\/login/);
        await expect(page.getByRole("heading")).toBeVisible();
        await expect(page.getByText(/ask the bar staff/)).toBeVisible();
        await expect(page.locator("input")).toHaveCount(0);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
        expect((await page.getByRole("link", { name: "Booth staff: sign in" }).boundingBox()).height).toBeGreaterThanOrEqual(44);
        if (process.env.BOOTH_PICTURES) await page.screenshot({ path: path.join(process.env.BOOTH_PICTURES, `guest-${name}-${width}-${colorScheme}.png`), fullPage: true });
      }
    }
  }
  await page.getByRole("link", { name: "Booth staff: sign in" }).click();
  await expect(page.getByLabel("Booth password")).toBeVisible();
});

test("a wrong password stays on the sign-in page with a plain error", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Booth password").fill("not-the-password");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.getByRole("alert")).not.toBeEmpty();
});

test("the right password opens the door screen for the sample bar, in test mode, without overflow", async ({ page }) => {
  await page.goto("/login?next=/booth/sample");
  await page.getByLabel("Booth password").fill(GATE);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/booth\/sample$/);
  await expect(page.locator("[data-booth-name]")).toHaveText(/Sample/);
  await expect(page.locator("[data-venue-name]")).toHaveText(/Sample Bar/);
  await expect(page.locator("[data-sim]")).toBeVisible();
  await expect(page.locator("[data-sim]")).toContainText("SIMULATED");
  await expect(page.locator("[data-action=code]")).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  // The gate password is never in the page, its storage or any script-readable cookie.
  const html = await page.content();
  expect(html).not.toContain(GATE);
  const stored = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage, document.cookie]));
  expect(stored).not.toContain(GATE);
});

test("an unknown booth is a plain not-found, not a blank screen", async ({ page }) => {
  await page.goto("/login?next=/booth/nope-such-booth");
  await page.getByLabel("Booth password").fill(GATE);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.locator("body")).toContainText(/not_found|not found/i);
});
