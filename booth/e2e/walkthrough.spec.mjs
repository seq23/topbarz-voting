// Scooter's walkthrough, the headquarters part, in real browsers: a phone or laptop on /admin and an iPad on the booth page, side by
// side. Contests, voting and the brand challenge join this file when their pages land.
import path from "node:path";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { test, expect } from "@playwright/test";
import { GATE, emptyBooth, fillPay, noOverflow, signIn } from "./steps.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const HQ = { email: "hq-owner@booth.invalid", password: "local-hq-not-a-secret" }, BAR = { email: "venue-owner@booth.invalid", password: "local-bar-not-a-secret" };
test.describe.configure({ mode: "serial" });
test.beforeAll(() => {
  const r = spawnSync("node", ["scripts/seed.mjs", "--target", "local"], { cwd: ROOT, encoding: "utf8", env: { ...process.env, BOOTH_HQ_OWNER_PASSWORD: HQ.password, BOOTH_VENUE_OWNER_PASSWORD: BAR.password } });
  if (r.status !== 0) throw new Error(`seed failed: ${r.stderr || r.stdout}`);
});

async function account(page, who, next) {
  await page.goto(`/login?next=${encodeURIComponent(next)}`);
  await page.getByLabel("Booth password").fill(GATE);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Email").fill(who.email);
  await page.getByLabel("Password", { exact: true }).fill(who.password);
  await page.getByRole("button", { name: "Sign in" }).click();
}
const hq = async (page, hash = "") => { await account(page, HQ, "/admin"); await expect(page.locator("[data-booths]")).toBeVisible({ timeout: 15000 }); if (hash) await page.goto(`/admin${hash}`); };
const control = (page, body) => page.request.post("/api/demo", { data: body });
const row = (page, slug) => page.locator(`[data-booth="${slug}"]`);

test("the five numbers show without scrolling on a phone; week and month change the totals and the ranking", async ({ page }) => {
  await hq(page);
  expect((await control(page, { action: "sample_load" })).ok()).toBe(true);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator("[data-view]").selectOption("sample");
  await expect(page.locator("[data-sample]")).toBeVisible();
  await expect(page.locator("[data-booths] > li")).toHaveCount(6);
  await page.evaluate(() => scrollTo(0, 0));
  for (const n of ["revenue", "keeps", "top", "sessions", "online"]) await expect(page.locator(`[data-${n}]`)).toBeInViewport({ ratio: 1 });
  await noOverflow(page);
  const read = async () => ({ money: await page.locator("[data-revenue]").textContent(), cells: await page.locator("[data-booths] [data-cell=Revenue]").allTextContents() });
  const pick = async (range) => { await page.locator("[data-range]").selectOption(range); await expect(page.locator(`[data-shown="${range}"]`)).toBeVisible({ timeout: 10000 }); return read(); }; // the page says which dates it is showing
  const month = await pick("month");
  expect(month.money).not.toBe("$0.00");
  const today = await pick("today");
  expect(today.money).not.toBe(month.money);
  expect(today.cells).not.toEqual(month.cells);
  await page.locator("[data-range]").selectOption("all");
  await expect.poll(async () => { const n = (await page.locator("[data-booths] [data-cell=Revenue]").allTextContents()).map((t) => Number(t.match(/\$([\d,.]+)/)[1].replace(/,/g, ""))); return n[0] > 0 && n.every((v, i) => i === 0 || n[i - 1] >= v); }).toBe(true);
  await page.goto("/admin#/booth/sample/fix");
  await expect(page.locator("[data-visits] > li").first()).toBeVisible();
  await expect(page.locator("[data-visits] button")).toHaveCount(0); // a made-up visit has nobody to help
});

test("the export holds what is on screen, and a made-up row says SAMPLE", async ({ page }) => {
  await hq(page);
  await page.locator("[data-view]").selectOption("sample");
  await expect(page.locator("[data-booths] > li")).toHaveCount(6);
  await page.getByLabel("Health", { exact: true }).selectOption("down");
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export CSV" }).click()]);
  const text = fs.readFileSync(await file.path(), "utf8").split("\r\n");
  expect(text).toHaveLength(1 + (await page.locator("[data-booths] > li").count()));
  expect(text.slice(1).every((l) => l.includes('"SAMPLE"'))).toBe(true);
});

test("a location's after-hours contact is two taps away", async ({ page }) => {
  await hq(page);
  await page.locator("[data-view]").selectOption("sample");
  await page.getByRole("link", { name: "Locations" }).click();
  await page.locator("[data-place]").filter({ hasText: "Sample North" }).locator("> summary").click();
  await expect(page.locator('[data-contact="After hours"]').getByRole("link", { name: /^Call \+1555/ }).first()).toBeVisible();
  await noOverflow(page);
});

test("the bar's own login cannot open headquarters", async ({ page }) => {
  await account(page, BAR, "/admin");
  await expect(page.getByRole("heading", { name: "Not allowed" })).toBeVisible();
  expect((await page.request.get("/api/admin/overview")).status()).toBe(403);
});

// Ages every check-in of one booth, as if the iPad had last spoken that many minutes earlier.
const older = (slug, minutes) => {
  const r = spawnSync("npx", ["wrangler", "d1", "execute", "topbarz-booth", "--local", "--command", `UPDATE device_checkins SET created_at = strftime('%Y-%m-%dT%H:%M:%fZ', created_at, '-${minutes} minutes') WHERE booth_id IN (SELECT id FROM booths WHERE slug = '${slug}')`], { cwd: ROOT, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`could not age the check-ins: ${r.stderr || r.stdout}`);
};
// One picture per phone width and colour, from the iPhone run only.
const phones = async (page, info, name) => {
  if (!process.env.BOOTH_PICTURES || info.project.name !== "iphone") return;
  const was = page.viewportSize();
  for (const width of [320, 390]) for (const colorScheme of ["light", "dark"]) {
    await page.setViewportSize({ width, height: 800 });
    await page.emulateMedia({ colorScheme });
    await noOverflow(page);
    await page.screenshot({ path: path.join(process.env.BOOTH_PICTURES, `quiet-${name}-${width}-${colorScheme}.png`), fullPage: true, animations: "disabled" });
  }
  await page.setViewportSize(was);
  await page.emulateMedia({ colorScheme: "light" });
};

test("the iPad page reloads or dozes without stopping sales; left closed or silent it goes red with a next step", async ({ page, browser }, info) => {
  test.skip(info.project.name === "small-320", "same engine as the iPad run");
  test.slow();
  const pad = await (await browser.newContext()).newPage();
  await signIn(pad, "/booth/sample-2");
  await emptyBooth(pad, "sample-2");
  await hq(page);
  await expect(row(page, "sample-2")).toContainText("Good", { timeout: 25000 });
  // What a guest sees: the down words, or the button that takes their money.
  const down = pad.getByText("BOOTH IS DOWN, BACK SOON");
  const selling = pad.locator("[data-action='pay-here']");

  // A reload: the old page's goodbye is in, the new page has not said hello yet.
  const token = await pad.evaluate(() => localStorage.getItem("booth.device.sample-2"));
  await pad.route("**/api/device/heartbeat", (r) => r.abort());
  expect((await pad.request.post("/api/device/heartbeat", { headers: { authorization: `Bearer ${token}` }, data: { kind: "closing" } })).status()).toBe(200);
  await pad.reload();
  await expect(pad.locator("[data-booth-name]")).not.toBeEmpty();
  await pad.waitForTimeout(5000); // several looks at the door's state
  await expect(selling).toBeVisible();
  await expect(down).toBeHidden();
  await phones(pad, info, "door-after-reload");

  // Left for another address: still selling at first, red once it has stayed gone.
  await pad.goto("/robots.txt");
  await page.reload();
  await expect(row(page, "sample-2")).toContainText("Good", { timeout: 15000 });
  older("sample-2", 3);
  await expect(row(page, "sample-2")).toContainText("Down", { timeout: 10000 });
  await expect(row(page, "sample-2")).toContainText("page was closed");
  await expect(page.locator("[data-attention]")).toContainText("Open the booth page on the iPad again");
  await pad.unroute("**/api/device/heartbeat");
  await pad.goto("/booth/sample-2");
  await expect(row(page, "sample-2")).toContainText("Good", { timeout: 15000 });

  // Asleep: nothing is heard, and no goodbye either.
  await pad.route("**/api/device/heartbeat", (r) => r.abort());
  await pad.waitForTimeout(1000);
  older("sample-2", 10);
  await expect(row(page, "sample-2")).toContainText("Watch", { timeout: 10000 });
  await expect(page.locator("[data-attention]")).toContainText("Customers can still pay");
  await expect(page.locator("[data-attention]")).not.toContainText("Reload the iPad");
  await pad.waitForTimeout(5000);
  await expect(selling).toBeVisible();
  await expect(down).toBeHidden();
  await phones(page, info, "hq-asleep-10-minutes");
  older("sample-2", 6);
  await expect(row(page, "sample-2")).toContainText("Down", { timeout: 10000 });
  await expect(row(page, "sample-2")).toContainText("stopped checking in");
  await expect(down).toBeVisible({ timeout: 10000 });
  await expect(selling).toBeHidden();
  await phones(pad, info, "door-silent-16-minutes");

  // It wakes.
  await pad.unroute("**/api/device/heartbeat");
  await expect(row(page, "sample-2")).toContainText("Good", { timeout: 25000 });
  await expect(selling).toBeVisible({ timeout: 10000 });
  await expect(down).toBeHidden();
  await page.goto("/admin#/booth/sample-2/fix");
  await page.getByRole("button", { name: "Run full check" }).click();
  await expect(page.locator("[data-toast]")).toContainText("No problems found", { timeout: 10000 });
  await expect(page.locator("[data-run] [data-check='Door lock']")).toContainText("Simulated");
  await expect(page.locator("[data-run] [data-check='iPad battery and charging']")).toContainText("Not available");
  await noOverflow(page);
  await pad.context().close();
});

test("a session on the second booth updates its row; a stuck upload is found, retried and delivered; then the demo is reset", async ({ page, browser }, info) => {
  test.skip(info.project.name !== "ipad", "needs a microphone");
  test.setTimeout(150_000);
  await hq(page);
  const before = Number(await row(page, "sample-2").locator("[data-cell=Sessions]").textContent());
  const pad = await (await browser.newContext({ viewport: { width: 1024, height: 1366 }, permissions: ["microphone"] })).newPage();
  await signIn(pad, "/booth/sample-2");
  await emptyBooth(pad, "sample-2");
  await pad.locator("[data-action=pay-here]").click({ timeout: 15000 });
  await fillPay(pad, { name: "Nia", promo: "FREETEST" });
  await pad.getByRole("button", { name: "Get my code, free" }).click();
  await pad.getByRole("button", { name: "Enter the booth" }).click();
  await expect(row(page, "sample-2").locator("[data-cell=Sessions]")).toHaveText(String(before + 1), { timeout: 10000 });

  await control(page, { action: "simulate", booth: "sample-2", kind: "upload_stuck" });
  await pad.locator("[data-action=start]").click();
  await pad.locator("[data-pick]").filter({ hasText: "Sample Beat 1" }).click();
  await pad.locator("[data-action=record]").click();
  await pad.locator("[data-action=keep]").click({ timeout: 30000 });
  await pad.getByLabel("Name your song").fill("Stuck Song");
  await pad.getByRole("button", { name: "Save my song" }).click();
  await pad.locator("[data-action=send]").click();
  await expect(pad.locator("[data-uploads]")).toContainText("Saving");

  await expect(page.locator("[data-attention]")).toContainText("SIMULATED: songs are not uploading", { timeout: 10000 });
  await page.getByRole("link", { name: "Songs" }).click();
  await page.getByLabel("Status", { exact: true }).selectOption("upload");
  const song = page.locator("[data-song]").filter({ hasText: "Stuck Song" }).first();
  await expect(song.locator("[data-delivery]")).toContainText("UPLOAD NOT FINISHED");
  await song.getByRole("button", { name: "Retry upload" }).click();
  await expect(pad.locator("[data-uploads]")).toBeHidden({ timeout: 45000 });
  await page.getByLabel("Status", { exact: true }).selectOption("");
  await expect(song.locator("[data-delivery]")).toContainText("Uploaded. Email: Not sent (test mode, team only)"); // honest: this address is not on the team's list
  await page.goto("/admin#/booth/sample-2/fix");
  await expect(page.locator("[data-command=retry_uploads]").first()).toContainText("Finished", { timeout: 30000 });

  // Play it: private, so it asks why first.
  await page.goto("/admin#/songs");
  await song.getByRole("button", { name: "Play" }).click();
  await page.getByLabel("Why").selectOption("Customer asked for help");
  await page.getByRole("button", { name: "Play it" }).click();
  await expect(song.locator("audio")).toHaveCount(1);

  await emptyBooth(pad, "sample-2");
  await page.goto("/admin/demo");
  await expect(page.locator("[data-demo]")).toHaveCount(2);
  await noOverflow(page);
  await page.getByRole("button", { name: "Reset the demo" }).click();
  await page.getByRole("button", { name: "Delete the test data" }).click();
  await expect(page.locator("[data-toast]")).toContainText("Reset.", { timeout: 15000 });
  await page.goto("/admin");
  await page.locator("[data-range]").selectOption("all");
  await expect(row(page, "sample-2").locator("[data-cell=Sessions]")).toHaveText("0", { timeout: 15000 });
  await pad.context().close();
});
