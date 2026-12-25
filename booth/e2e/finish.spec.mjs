// What the finish round added, seen by a person: the sponsor's words and starter ideas at the booth, one visit's timeline and the
// clock line in headquarters. Set BOOTH_PICTURES to a folder to keep a picture of each screen.
import path from "node:path";
import { spawnSync } from "node:child_process";
import { test, expect } from "@playwright/test";
import { SHORT_TAKES } from "./short-takes.mjs";
import { FAKE_MIC } from "../walk/lib.mjs";
import { emptyBooth, fillPay, noOverflow, signIn } from "./steps.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const HQ = { email: "hq-owner@booth.invalid", password: "local-hq-not-a-secret" };
const booth = "sample", NAME = "Walk Jam";
const run = (...args) => { const r = spawnSync(args[0], args.slice(1), { cwd: ROOT, encoding: "utf8", env: { ...process.env, BOOTH_HQ_OWNER_PASSWORD: HQ.password } }); if (r.status !== 0) throw new Error(`setup failed: ${r.stderr || r.stdout}`); };
// A contest left running would change what the other journeys see.
const endContest = () => run("npx", "wrangler", "d1", "execute", "topbarz-booth", "--local", "--command",
  `UPDATE contests SET status = 'ended' WHERE campaign_id IN (SELECT id FROM campaigns WHERE name = '${NAME}'); UPDATE campaigns SET status = 'ended' WHERE name = '${NAME}'`);

// The seed makes the headquarters account; it also puts the real timings back, which the recording journey must not inherit.
test.beforeAll(() => { run("node", "scripts/seed.mjs", "--target", "local"); run("npx", ...SHORT_TAKES); });
test.afterAll(endContest);
// A failure halfway must not leave someone inside the booth for the journeys that run after this one.
test.afterEach(async ({ page }) => { await emptyBooth(page, booth).catch(() => {}); });

const picture = async (page, info, name) => {
  if (process.env.BOOTH_PICTURES) await page.screenshot({ path: path.join(process.env.BOOTH_PICTURES, `${info.project.name}-${name}.png`), fullPage: true, animations: "disabled" });
};

test("headquarters can sign out: the page closes until the next sign-in", async ({ page }) => {
  await signIn(page, "/admin");
  await page.getByLabel("Email").fill(HQ.email);
  await page.getByLabel("Password", { exact: true }).fill(HQ.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator("[data-booths]")).toBeVisible({ timeout: 15000 });
  await noOverflow(page);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByLabel("Email")).toBeVisible();
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/login\?.*step=account/);
  await expect(page.getByLabel("Email")).toBeVisible();
});

test("the sponsor's words and ideas reach the booth, and headquarters can open that one visit", async ({ page, browser }, info) => {
  const hqPage = await (await browser.newContext()).newPage();
  await hqPage.setViewportSize(page.viewportSize());
  await signIn(hqPage, "/admin");
  await hqPage.getByLabel("Email").fill(HQ.email);
  await hqPage.getByLabel("Password", { exact: true }).fill(HQ.password);
  await hqPage.getByRole("button", { name: "Sign in" }).click();
  await expect(hqPage.locator("[data-booths]")).toBeVisible({ timeout: 15000 });
  await expect(hqPage.locator("[data-clock]")).toContainText("clock");
  await noOverflow(hqPage);
  await picture(hqPage, info, "admin-home");
  // On a light-mode phone the dropdowns must be drawn light too (dark words on a dark box otherwise, seen in WebKit).
  await hqPage.emulateMedia({ colorScheme: "light" });
  expect(await hqPage.locator("[data-view]").evaluate((e) => getComputedStyle(e).colorScheme)).toBe("light");
  await picture(hqPage, info, "admin-home-light");
  await hqPage.emulateMedia({ colorScheme: null });

  endContest();
  // Launched from the page itself, by its own menu link: asked behind the screen, a payment box that was never read went unseen (25 Dec 2026).
  await hqPage.getByRole("link", { name: "Sponsors" }).click();
  const launch = hqPage.locator("[data-launch]");
  await expect(launch).toBeVisible({ timeout: 15000 });
  await expect(hqPage.locator("[data-brand]")).not.toContainText("null");
  for (const [box, words] of [["brand_name", "Test Sponsor"], ["name", NAME], ["prompt", "A summer song"], ["must_include", "Summer starts here"], ["idea1", "Shout out your block."], ["prize", "Demo prize"], ["hours", "24"], ["pays", "3"], ["share", "50"]]) await launch.locator(`[name=${box}]`).fill(words);
  await launch.locator(`input[name=booth][value="${booth}"]`).check();
  await launch.getByRole("button", { name: "Launch challenge" }).click();
  await expect(hqPage.locator("[data-report-link]")).toContainText("/brand/", { timeout: 15000 });
  // The address is shown once: it must be on the screen, not above it, and "Launching." must not stay after it worked.
  await expect(hqPage.locator("[data-report-link]")).toBeInViewport({ ratio: 1 });
  await expect(hqPage.locator("[data-brand]")).not.toContainText("Launching.");
  await expect(hqPage.locator("[data-challenge]").filter({ hasText: NAME }).first()).toContainText("Running");
  await noOverflow(hqPage);
  await picture(hqPage, info, "admin-sponsors");

  // The words to say show after the microphone opens. Only one browser here can fake a microphone, so all of them get a silent one.
  await page.addInitScript(FAKE_MIC);
  await signIn(page, `/booth/${booth}`);
  await emptyBooth(page, booth);
  await page.locator("[data-action=pay-here]").click();
  await fillPay(page, { name: "Dee" }); // the sponsor pays for this session: there is no code to type
  await expect(page.locator("details.promo")).toHaveCount(0); // and no box for one
  await picture(page, info, "brand-pay");
  await page.getByRole("button", { name: "Get my code, free" }).click();
  await expect(page.locator("[data-code]")).toHaveText(/^\d{4}$/);
  await page.getByRole("button", { name: "Enter the booth" }).click();
  await page.locator("[data-action=start]").click();
  await expect(page.getByText("Summer starts here")).toBeVisible({ timeout: 15000 });
  await page.getByRole("button", { name: "Shout out your block." }).click();
  await expect(page.getByRole("button", { name: "Shout out your block." })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("[data-idea]")).toHaveCount(0); // shown once, in the button
  await expect(page.locator("[data-action=record]")).toHaveText("Pick a beat to start");
  // No wide button is a stretched oval: the pill radius is at least half the height, never a 50% ellipse.
  expect(await page.locator(".btn:visible:not(.btn-small)").evaluateAll((els) => els.filter((e) => getComputedStyle(e).borderTopLeftRadius.endsWith("%")).length)).toBe(0);
  // A small ellipse hugs its word: Preview never stretches across its beat card, on the narrowest phone either.
  expect(await page.locator(".beat > .btn").evaluateAll((els) => els.length > 0 && els.every((e) => e.offsetWidth < e.parentElement.offsetWidth * 0.6))).toBe(true);
  await noOverflow(page);
  await picture(page, info, "challenge");
  // With a beat picked the button is the bright one, readable at 4.5:1 or better.
  await page.locator("[data-pick]").first().click();
  const go = page.locator("[data-action=record]");
  await expect(go).toHaveText("Start recording");
  await expect(go).toBeEnabled();
  await go.evaluate((e) => Promise.all(e.getAnimations().map((a) => a.finished))); // measure the finished colours, not the 0.1s fade
  expect(await go.evaluate((e) => {
    const light = (colour) => { const [r, g, b] = colour.match(/[\d.]+/g).slice(0, 3).map((n) => { const c = n / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const s = getComputedStyle(e), [hi, lo] = [light(s.color), light(s.backgroundColor)].sort((a, b) => b - a);
    return (hi + 0.05) / (lo + 0.05);
  })).toBeGreaterThanOrEqual(4.5);
  await picture(page, info, "beat-picked");
  await page.locator("[data-action=leave]").click();
  await expect(page.locator("[data-action=code]")).toBeVisible({ timeout: 15000 });

  await hqPage.goto(`/admin#/booth/${booth}/fix`);
  await hqPage.reload();
  const visit = hqPage.locator("[data-visits] li").filter({ hasText: "Dee" }).first();
  await expect(visit).toBeVisible({ timeout: 15000 });
  await noOverflow(hqPage);
  await picture(hqPage, info, "admin-booth");
  await visit.getByRole("button", { name: "What happened" }).click();
  await expect(hqPage.getByText("One visit only.")).toBeVisible({ timeout: 15000 });
  await noOverflow(hqPage);
  await picture(hqPage, info, "admin-visit");
  await hqPage.getByRole("button", { name: "Close this visit" }).click();
  await expect(hqPage.getByText("One visit only.")).toBeHidden();

  // Opening hours, set and cleared by hand on the booth's own page.
  await hqPage.goto(`/admin#/booth/${booth}/location`);
  const hours = hqPage.locator("[data-hours]");
  const saveHours = async (opens, closes, said) => {
    await expect(hours).toBeVisible({ timeout: 15000 });
    if ((await hours.getAttribute("open")) === null) await hours.locator("summary").click();
    await hours.getByLabel("Monday opens").fill(opens);
    await hours.getByLabel("Monday closes").fill(closes);
    const [res] = await Promise.all([hqPage.waitForResponse("**/api/admin/location"), hours.getByRole("button", { name: "Save hours" }).click()]);
    expect(res.request().postDataJSON().hours[1]).toEqual({ weekday: 1, open: opens, close: closes }); // Monday, as typed
    await expect(hqPage.getByText(said)).toBeVisible({ timeout: 15000 });
  };
  await saveHours("17:00", "02:00", "Saved. Sales stop at closing, and down alerts wait for opening hours.");
  await expect(hqPage.getByText("Mon 5:00 PM to 2:00 AM")).toBeVisible({ timeout: 15000 });
  await hours.locator("summary").click();
  await expect(hours.getByLabel("Monday opens")).toHaveValue("17:00");
  await noOverflow(hqPage);
  await picture(hqPage, info, "opening-hours");
  // No headquarters button is a stretched oval either (Save hours was one).
  expect(await hqPage.locator(".btn:visible").evaluateAll((els) => els.length > 0 && els.every((e) => !getComputedStyle(e).borderTopLeftRadius.endsWith("%")))).toBe(true);
  await hours.locator("summary").click();
  await saveHours("", "", "Saved. No opening hours are set, so sales never stop for the time.");
  await expect(hqPage.getByText("Mon 5:00 PM to 2:00 AM")).toHaveCount(0);
  await hqPage.context().close();
});
