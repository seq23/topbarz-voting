// Headquarters adds a bar: the form, the closed booth screen, the first "Restart sales", and the screen open with the typed price.
// It runs in the last project only, and last in it: a bar cannot be removed, so no other journey ever sees this one.
import path from "node:path";
import { test, expect } from "@playwright/test";
import { noOverflow, signIn } from "./steps.mjs";

const HQ = { email: "hq-owner@booth.invalid", password: "local-hq-not-a-secret" };
const SLUG = "test-corner-booth";
const SIZES = [["320-light", 320, 640, "light"], ["320-dark", 320, 640, "dark"], ["390-light", 390, 844, "light"], ["390-dark", 390, 844, "dark"], ["1024", 1024, 1366, "light"]];

async function shots(page, name, target) {
  await expect(target).toBeVisible({ timeout: 15000 });
  for (const [size, width, height, colorScheme] of SIZES) {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ colorScheme });
    await noOverflow(page);
    if (process.env.BOOTH_PICTURES) await page.screenshot({ path: path.join(process.env.BOOTH_PICTURES, `add-bar-${name}-${size}.png`), fullPage: true, animations: "disabled" });
  }
}

test("headquarters adds a bar, and its booth sells nothing until headquarters opens it", async ({ page }, info) => {
  test.skip(info.project.name !== "small-320", "one bar, added once; every size is set inside");
  test.setTimeout(150_000);
  await signIn(page, "/admin");
  await page.getByLabel("Email").fill(HQ.email);
  await page.getByLabel("Password", { exact: true }).fill(HQ.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator("[data-booths]")).toBeVisible({ timeout: 15000 });

  await page.goto("/admin#/locations");
  const form = page.locator("[data-add-bar]");
  await form.locator("summary").click();
  await form.locator("[name=name]").fill("TEST Corner Room");
  await form.locator("[name=city]").fill("Austin");
  await form.locator("[name=state]").fill("TX");
  await form.locator("[name=timezone]").selectOption("America/Chicago");
  await form.locator("[name=booth_name]").fill("TEST Corner Booth");
  await form.locator("[name=recording_seconds]").fill("60");
  await form.locator("[name=share_percent]").fill("25");
  for (const day of ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]) {
    await form.getByLabel(`${day} opens`).fill("00:00");
    await form.getByLabel(`${day} closes`).fill("23:59");
  }
  // No price is filled in for anybody: without one, nothing is added and the words say why.
  await form.getByRole("button", { name: "Add this bar" }).click();
  await expect(page.getByText("Type the price of one visit, from $1 to $50.")).toBeVisible();
  // The words are under the price box, the typing is put there, and no toast repeats them.
  const priceBox = form.locator("[name=price]");
  await expect(form.locator("label:has([name=price]) + .a-field-error")).toHaveText("Type the price of one visit, from $1 to $50.");
  await expect(priceBox).toBeFocused();
  await expect(priceBox).toHaveAttribute("aria-invalid", "true");
  await expect(page.locator("[data-toast]")).toBeHidden();
  await shots(page, "price-error", form);
  await priceBox.fill("5");
  await expect(form.locator(".a-field-error")).toHaveCount(0);
  // A day with only one half filled: the words are under that day, and its empty box has the typing.
  await form.getByLabel("Saturday closes").fill("");
  await form.getByRole("button", { name: "Add this bar" }).click();
  await expect(form.locator('[data-day="6"] + .a-field-error')).toContainText("an opening and a closing time");
  await expect(form.getByLabel("Saturday closes")).toBeFocused();
  await shots(page, "hours-error", form);
  await form.getByLabel("Saturday closes").fill("23:59");
  await expect(form.locator(".a-field-error")).toHaveCount(0);
  await shots(page, "form", form);
  await form.getByRole("button", { name: "Add this bar" }).click();
  await expect(page.getByText("TEST Corner Room is added and closed")).toBeVisible();
  const card = page.locator(`[data-place="${SLUG}"]`);
  await expect(card).toBeVisible();
  await shots(page, "listed", card);


  await page.goto(`/booth/${SLUG}?screen=door`);
  const shut = page.getByText("NO NEW SESSIONS RIGHT NOW. BACK SOON.");
  await shots(page, "door-closed", shut);

  await page.goto(`/admin#/booth/${SLUG}/fix`);
  await page.getByRole("button", { name: "Restart sales" }).first().click();
  await expect(page.getByRole("button", { name: "Pause sales" }).first()).toBeVisible({ timeout: 15000 });

  await page.goto(`/booth/${SLUG}?screen=door`);
  const price = page.locator("[data-price]");
  await expect(price).toHaveText(/\$5/, { timeout: 15000 });
  await shots(page, "door-open", price);

  // Outside its hours the door says closed in place of the price, and a guest who already holds a code can still type it in.
  await page.route("**/api/door/state*", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), shut: "closed" } });
  });
  const closed = page.getByText("THE BOOTH IS CLOSED RIGHT NOW. COME BACK WHEN THE BAR IS OPEN.");
  await expect(closed).toBeVisible({ timeout: 15000 });
  await expect(price).toHaveCount(0);
  await expect(page.locator("[data-action=pay-here]")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "I have a code" })).toBeVisible();
  await shots(page, "door-outside-hours", closed);
});
