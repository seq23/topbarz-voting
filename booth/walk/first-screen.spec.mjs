// The first screens at 320 x 640, the smallest phone still in use (walk standard: "also 320x640 for the first screen"):
// the booth password, the door with its price and QR, and what the customer's phone shows after scanning. Same checks as the full walk.
import { test, expect } from "@playwright/test";
import { GATE } from "../e2e/steps.mjs";
import { Walk, booth, empty } from "./lib.mjs";

test("the first screens at 320 px wide", async ({ page }, info) => {
  const walk = new Walk(info.project.name);
  try {
    walk.watch(page, "booth");
    await page.goto(`/booth/${booth}`);
    await walk.step(page, "booth", "arrive-gate", "first screen at 320");
    await page.getByLabel("Booth password").fill(GATE);
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.locator("[data-pay-url]")).toBeVisible({ timeout: 20_000 });
    await walk.step(page, "booth", "door-idle", "door, price and QR at 320");
    // The customer's phone is a second page: the booth page is the booth, and leaving it would tell the server the booth closed (409 booth_down).
    const phone = await page.context().newPage();
    walk.watch(phone, "phone");
    await phone.goto(await page.locator("[data-pay-url]").getAttribute("data-pay-url"));
    await expect(phone.locator("[data-price]")).toBeVisible();
    await walk.step(phone, "phone", "pay-arrive", "price on the first screen at 320");
  } catch (e) {
    await walk.step(page, "booth", "STOPPED-HERE", String(e.message).split("\n")[0].slice(0, 200)).catch(() => {});
    throw e;
  } finally {
    walk.finish();
    await empty(page).catch(() => {});
  }
  expect(walk.findings(), "the walk found problems: see walk-out/<project>/walk.md").toEqual([]);
});
