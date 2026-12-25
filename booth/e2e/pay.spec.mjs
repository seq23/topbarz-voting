// The customer's first two minutes: scan, pay, get a code, open the door. Phone and booth are two separate browsers.
import path from "node:path";
import { test, expect } from "@playwright/test";
import { emptyBooth, fillPay, noOverflow, signIn, typeCode } from "./steps.mjs";

const booth = "sample";

test("scan the QR with a phone, pay (simulated), open the door with the code, and the code never works again", async ({ page, browser }) => {
  await signIn(page, `/booth/${booth}?screen=door`);
  await emptyBooth(page, booth);
  const qr = page.locator("[data-pay-url]");
  await expect(qr).toBeVisible({ timeout: 15000 });
  await noOverflow(page);

  // The phone has no password: only what the QR holds.
  const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  await phone.goto(await qr.getAttribute("data-pay-url"));
  await expect(phone).toHaveURL(new RegExp(`/pay/${booth}$`)); // the pass left the address
  await expect(phone.locator("[data-price]")).toHaveText("$1.00");
  await expect(phone.locator(".test-label")).toContainText("TEST MODE");
  await noOverflow(phone);
  await phone.getByRole("button", { name: "Pay $1.00" }).click();
  await expect(phone.getByRole("alert")).toContainText("first name");
  await fillPay(phone);
  await phone.getByRole("button", { name: "Pay $1.00" }).click();
  await expect(phone.getByRole("heading", { name: "SIMULATED PAYMENT" })).toBeVisible();
  await phone.getByRole("button", { name: /simulated/ }).click();
  const code = (await phone.locator("[data-code]").textContent()).trim();
  expect(code).toMatch(/^\d{4}$/);
  await noOverflow(phone);
  await phone.reload(); // a locked phone comes back to the same code
  await expect(phone.locator("[data-code]")).toHaveText(code);

  await page.locator("[data-action=code]").click();
  await noOverflow(page);
  await typeCode(page, code === "0000" ? "1111" : "0000");
  await expect(page.getByRole("alert").filter({ hasText: "INVALID CODE, TRY AGAIN" })).toBeVisible();
  await page.emulateMedia({ reducedMotion: "reduce" }); // someone who asked for less motion gets an open door, not a swinging one
  await expect(page.locator(".tag-test")).toHaveText("Test booth");
  await typeCode(page, code);
  await expect(page.getByText("WELCOME, STEP INSIDE")).toBeVisible();
  await expect(page.locator(".door-leaf")).toHaveCSS("animation-name", "none");
  await expect(page.getByText("OCCUPIED")).toBeVisible({ timeout: 10000 });
  await expect(phone.getByText("THE DOOR IS OPEN")).toBeVisible({ timeout: 10000 });
  const again = await page.request.post("/api/door/unlock", { data: { booth, code } });
  expect(again.status()).toBe(403);
  expect((await again.json()).message).toBe("INVALID CODE, TRY AGAIN");
  // The phone's pass never reaches the booth itself.
  expect((await phone.request.get(`/api/session/current?booth=${booth}`)).status()).toBe(401);
  await emptyBooth(page, booth);
  await phone.context().close();
});

test("one iPad alone: pay on this device with FREETEST, enter the booth, and leave", async ({ page }, info) => {
  await signIn(page, `/booth/${booth}`);
  await emptyBooth(page, booth);
  await page.locator("[data-action=pay-here]").click();
  // An empty box asks for a code, and an empty tick is drawn once: ours, without the iPhone's own under it.
  const age = page.getByLabel(/21 or older/);
  await expect(age).toHaveCSS("appearance", "none");
  await page.getByText("I have a promo code").click();
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByRole("alert")).toHaveText("Type your promo code, then tap Apply.");
  await expect(page.getByLabel("Promo code")).toBeFocused();
  await noOverflow(page);
  if (process.env.BOOTH_PICTURES && info.project.name === "iphone") {
    for (const width of [320, 390]) {
      for (const colorScheme of ["light", "dark"]) {
        await page.setViewportSize({ width, height: 700 });
        await page.emulateMedia({ colorScheme });
        await page.screenshot({ path: path.join(process.env.BOOTH_PICTURES, `empty-promo-${width}-${colorScheme}.png`), fullPage: true });
      }
    }
  }
  await page.getByText("I have a promo code").click(); // closed again, as fillPay expects
  await fillPay(page, { name: "Dee", promo: "FREETEST" });
  await expect(age).not.toHaveCSS("appearance", "none"); // ticked, it shows its tick
  await page.getByRole("button", { name: "Get my code, free" }).click();
  await expect(page.locator("[data-code]")).toHaveText(/^\d{4}$/);
  await page.getByRole("button", { name: "Enter the booth" }).click();
  await expect(page.getByRole("heading", { name: "WELCOME, DEE" })).toBeVisible({ timeout: 15000 });
  await noOverflow(page);
  expect(await page.evaluate(() => sessionStorage.length)).toBe(0); // the code did not stay behind
  await page.locator("[data-action=leave]").click();
  await expect(page.locator("[data-action=code]")).toBeVisible({ timeout: 15000 });
});
