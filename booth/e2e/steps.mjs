// Steps the journeys share.
import { expect } from "@playwright/test";

export const GATE = "local-gate-not-a-secret"; // the dev script's own non-secret value (package.json "dev")

export async function signIn(page, next) {
  await page.goto(`/login?next=${encodeURIComponent(next)}`);
  await page.getByLabel("Booth password").fill(GATE);
  await page.getByRole("button", { name: "Continue" }).click();
}

export async function noOverflow(page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
}

export async function fillPay(page, { name = "Marcus", promo = null } = {}) {
  await page.getByLabel("First name").fill(name);
  await page.getByLabel("Email").fill("marcus@example.com");
  await page.getByLabel(/I agree to be recorded/).check();
  await page.getByLabel(/21 or older/).check();
  if (promo) {
    await page.getByText("I have a promo code").click();
    await page.getByLabel("Promo code").fill(promo);
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page.locator("[data-price]")).toContainText("$0.00");
  }
}

export async function typeCode(page, code) {
  for (const n of code) await page.getByRole("button", { name: n, exact: true }).click();
}

// Whatever a stopped test left behind, the next one starts at an empty booth.
export async function emptyBooth(page, booth) {
  await page.request.post("/api/session/finish", { data: { booth } });
}
