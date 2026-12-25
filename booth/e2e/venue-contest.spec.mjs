// Runs after record.spec.mjs on purpose (file names run in order): its seed resets the short e2e takes that the recording tests rely on.
// The voter's phone: a person scans the bar's contest code, lands on the contest with no sign-in and no booth password, sees the
// contest and its (empty) song list without sideways scroll, and sees it is over once the bar ends it. Runs at 320, a phone and a tablet.
import { execFileSync } from "node:child_process";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { GATE, noOverflow } from "./steps.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const OWNER = { email: "venue-owner@booth.invalid", password: "local-bar-not-a-secret" };
test.beforeAll(() => execFileSync("node", ["scripts/seed.mjs", "--target", "local"], { cwd: ROOT, env: { ...process.env, BOOTH_VENUE_OWNER_PASSWORD: OWNER.password }, stdio: "pipe" }));

async function openBar(page) {
  await page.goto("/login?next=/venue");
  await page.getByLabel("Booth password").fill(GATE);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Email").fill(OWNER.email);
  await page.getByLabel("Password", { exact: true }).fill(OWNER.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/venue$/);
}

test("a voter scans the code: the contest opens with no sign-in, fits the screen, and says so when it is over", async ({ page, browser }, info) => {
  await openBar(page);
  const running = (await (await page.request.get("/api/venue/live")).json()).contest;
  if (running?.status === "live") await page.request.post("/api/venue/contest", { data: { end: running.id } });
  const ends = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 16);
  const made = await page.request.post("/api/venue/contest", { data: { name: "Love Song Contest", prompt: "Make a love song for February", prize: "Dinner for two", ends } });
  expect(made.status(), await made.text()).toBe(200);
  const { id } = await made.json();
  const shown = (await (await page.request.get("/api/venue/contest")).json()).contest;
  expect(shown.vote_url).toContain(`/vote/${id}?pass=`);

  // The bar adds a flyer picture and sees the frame it can drag.
  await page.reload();
  const tall = await page.evaluate(() => { const c = Object.assign(document.createElement("canvas"), { width: 600, height: 1400 }), x = c.getContext("2d"); x.fillStyle = "#1d5c63"; x.fillRect(0, 0, 600, 1400); x.fillStyle = "#f4d35e"; x.fillRect(100, 150, 400, 300); x.fillStyle = "#ee6c4d"; x.fillRect(100, 900, 400, 300); return c.toDataURL("image/png").split(",")[1]; });
  await page.getByLabel("Choose a flyer picture").setInputFiles({ name: "poster.png", mimeType: "image/png", buffer: Buffer.from(tall, "base64") });
  await expect(page.locator("canvas.v-crop")).toBeVisible();
  await noOverflow(page);
  if (process.env.BOOTH_PICTURES) await page.locator("canvas.v-crop").screenshot({ path: path.join(process.env.BOOTH_PICTURES, `${info.project.name}-flyer-crop.png`) });

  // A stranger's phone: no cookies at all.
  const phone = await browser.newContext({ viewport: page.viewportSize() ?? undefined, colorScheme: "dark" });
  const voter = await phone.newPage();
  const base = new URL(page.url()).origin;
  await voter.goto(shown.vote_url.replace(/^https?:\/\/[^/]+/, base));
  await expect(voter.getByRole("heading", { name: "Love Song Contest" })).toBeVisible();
  await expect(voter.getByText("No songs yet. Check back soon.")).toBeVisible();
  await expect(voter.locator(".prize")).toHaveText("Prize: Dinner for two (Demo prize, not awarded)");
  await noOverflow(voter);

  await page.request.post("/api/venue/contest", { data: { end: id } });
  await voter.reload();
  await expect(voter.getByText("No songs were entered.")).toBeVisible();
  await noOverflow(voter);
  await phone.close();
});
