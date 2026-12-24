// What the finish round added, seen by a person: the sponsor's words and starter ideas at the booth, one visit's timeline and the
// clock line in headquarters. Set BOOTH_PICTURES to a folder to keep a picture of each screen.
import path from "node:path";
import { spawnSync } from "node:child_process";
import { test, expect } from "@playwright/test";
import { SHORT_TAKES } from "./short-takes.mjs";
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
  if (process.env.BOOTH_PICTURES) await page.screenshot({ path: path.join(process.env.BOOTH_PICTURES, `${info.project.name}-${name}.png`), fullPage: true });
};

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

  endContest();
  const made = await hqPage.request.post("/api/brand", { data: { brand_name: "Test Sponsor", name: NAME, prompt: "A summer song", prize: "Demo prize", hours: 24, session_paid_by: "brand", brand_pays_cents: 300, venue_share_bps: 5000, booths: [booth], must_include: "Summer starts here", starter_ideas: ["Shout out your block."] } });
  expect(made.status(), await made.text()).toBe(200);

  // The words to say show after the microphone opens. Only one browser here can fake a microphone, so all of them get a silent one.
  await page.addInitScript(() => { navigator.mediaDevices.getUserMedia = async () => new AudioContext().createMediaStreamDestination().stream; });
  await signIn(page, `/booth/${booth}`);
  await emptyBooth(page, booth);
  await page.locator("[data-action=pay-here]").click();
  await fillPay(page, { name: "Dee" }); // the sponsor pays for this session: there is no code to type
  await page.getByRole("button", { name: "Get my code, free" }).click();
  await expect(page.locator("[data-code]")).toHaveText(/^\d{4}$/);
  await page.getByRole("button", { name: "Enter the booth" }).click();
  await page.locator("[data-action=start]").click();
  await expect(page.getByText("Summer starts here")).toBeVisible({ timeout: 15000 });
  await page.getByRole("button", { name: "Shout out your block." }).click();
  await expect(page.locator("[data-idea]")).toHaveText("Shout out your block.");
  await noOverflow(page);
  await picture(page, info, "challenge");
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
  await hqPage.context().close();
});
