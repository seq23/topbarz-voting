// Picture-only run for the hand review of PR 74. Lives on a throwaway branch, never merged.
import path from "node:path";
import { test, expect } from "@playwright/test";
import { emptyBooth, noOverflow, signIn } from "./steps.mjs";

const HQ = { email: "hq-owner@booth.invalid", password: "local-hq-not-a-secret" };
const PHONES = [{ width: 320, height: 640 }, { width: 390, height: 844 }];

test.beforeEach(({}, info) => { test.skip(info.project.name !== "iphone", "The iphone project pictures 320 and 390 itself."); });

async function shot(page, name) {
  for (const size of PHONES) for (const colorScheme of ["light", "dark"]) {
    await page.setViewportSize(size);
    await page.emulateMedia({ colorScheme });
    await noOverflow(page);
    if (process.env.BOOTH_PICTURES) await page.screenshot({ path: path.join(process.env.BOOTH_PICTURES, `p5-${size.width}-${colorScheme}-${name}.png`), fullPage: true, animations: "disabled" });
  }
}

test("pictures: the go-live page, the three policy pages", async ({ page }) => {
  test.setTimeout(150_000);
  await signIn(page, "/admin");
  await page.getByLabel("Email").fill(HQ.email);
  await page.getByLabel("Password", { exact: true }).fill(HQ.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator("[data-booths]")).toBeVisible({ timeout: 15000 });
  await page.goto("/admin#/golive");
  await expect(page.locator("[data-golive]")).toBeVisible();
  await shot(page, "golive");

  for (const name of ["terms", "refunds", "privacy"]) {
    await page.goto(`/${name}`);
    await expect(page.locator("[data-draft]")).toBeVisible();
    await shot(page, name);
  }
});

test("pictures: the booth screen and the pay page with the policy links", async ({ page, browser }) => {
  test.setTimeout(150_000);
  await signIn(page, "/booth/sample?screen=door");
  await emptyBooth(page, "sample");
  const qr = page.locator("[data-pay-url]");
  await expect(qr).toBeVisible({ timeout: 15000 });
  await shot(page, "booth");
  const phone = await (await browser.newContext({ viewport: PHONES[1] })).newPage();
  await phone.goto(await qr.getAttribute("data-pay-url"));
  await expect(phone.locator("[data-policies]")).toBeVisible();
  await shot(phone, "pay");
});
