// The first screens at 320 x 640, the smallest phone still in use (walk standard: "also 320x640 for the first screen"):
// the booth password, the door with its price and QR, and what the customer's phone shows after scanning. Same checks as the full walk.
import { test, expect } from "@playwright/test";
import { GATE } from "../e2e/steps.mjs";
import { Walk, booth, empty } from "./lib.mjs";

test("the first screens at 320 px wide", async ({ page }, info) => {
  const walk = new Walk(info.project.name);
  try {
    walk.watch(page, "phone");
    await page.goto(`/booth/${booth}`);
    await walk.step(page, "phone", "arrive-gate", "first screen at 320");
    await page.getByLabel("Booth password").fill(GATE);
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.locator("[data-pay-url]")).toBeVisible({ timeout: 20_000 });
    await walk.step(page, "phone", "door-idle", "door, price and QR at 320");
    await page.goto(await page.locator("[data-pay-url]").getAttribute("data-pay-url"));
    await expect(page.locator("[data-price]")).toBeVisible();
    await walk.step(page, "phone", "pay-arrive", "price on the first screen at 320");
  } catch (e) {
    await walk.step(page, "phone", "STOPPED-HERE", String(e.message).split("\n")[0].slice(0, 200)).catch(() => {});
    throw e;
  } finally {
    walk.finish();
    await empty(page).catch(() => {});
  }
  expect(walk.findings(), "the walk found problems: see walk-out/<project>/walk.md").toEqual([]);
});
