// Picture-only run for the hand review of PR 74. Lives on a throwaway branch, never merged.
// The iphone project (WebKit) does all of it, at phone and iPad sizes, light and dark.
import path from "node:path";
import { spawnSync } from "node:child_process";
import { test, expect } from "@playwright/test";
import { SHORT_TAKES } from "./short-takes.mjs";
import { GATE, emptyBooth, noOverflow, signIn } from "./steps.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const HQ = { email: "hq-owner@booth.invalid", password: "local-hq-not-a-secret" };
const OWNER = { email: "venue-owner@booth.invalid", password: "local-bar-not-a-secret" };
const SIZES = [{ width: 320, height: 640 }, { width: 390, height: 844 }, { width: 820, height: 1180 }, { width: 1180, height: 820 }];

const run = (...args) => {
  const r = spawnSync(args[0], args.slice(1), { cwd: ROOT, encoding: "utf8", env: { ...process.env, BOOTH_HQ_OWNER_PASSWORD: HQ.password, BOOTH_VENUE_OWNER_PASSWORD: OWNER.password } });
  if (r.status !== 0) throw new Error(`setup failed: ${r.stderr || r.stdout}`);
};

test.beforeEach(({}, info) => { test.skip(info.project.name !== "pictures", "The iphone project pictures every size itself."); });
test.beforeAll(({}, info) => {
  if (info.project.name !== "pictures") return;
  run("node", "scripts/seed.mjs", "--target", "local");
  run("npx", ...SHORT_TAKES);
});

async function shot(page, name) {
  for (const size of SIZES) for (const colorScheme of ["light", "dark"]) {
    await page.setViewportSize(size);
    await page.emulateMedia({ colorScheme });
    await noOverflow(page);
    if (process.env.BOOTH_PICTURES) await page.screenshot({ path: path.join(process.env.BOOTH_PICTURES, `p5-${name}-${size.width}-${colorScheme}.png`), fullPage: true, animations: "disabled" });
  }
}

async function hqSignIn(page) {
  await signIn(page, "/admin");
  await page.getByLabel("Email").fill(HQ.email);
  await page.getByLabel("Password", { exact: true }).fill(HQ.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator("[data-booths]")).toBeVisible({ timeout: 15000 });
}

test("pictures: the go-live page red and with stand-in greens, the three policy pages", async ({ page }) => {
  test.setTimeout(240_000);
  await hqSignIn(page);
  await page.goto("/admin#/golive");
  await expect(page.locator("[data-checklist] li").first()).toBeVisible();
  await shot(page, "golive-red");

  // Stand-in answers: what the page looks like when every line is green. Nothing on the server changes.
  await page.route("**/api/admin/golive", async (route) => {
    if (route.request().method() !== "GET") return route.abort();
    const real = await route.fetch();
    const body = await real.json();
    await route.fulfill({ response: real, json: { ...body, state: "ready", reason: null, green: true, contact: "team@booth.invalid", account_id: "acct_standin", mail: { total: 12, cap: 90, live: true }, rows: body.rows.map((r) => ({ ...r, ok: true, note: "Stand-in answer for this picture." })) } });
  });
  await page.reload();
  await expect(page.locator("[data-golive=ready]")).toBeVisible({ timeout: 15000 });
  await shot(page, "golive-standin");
  await page.unroute("**/api/admin/golive");

  for (const name of ["terms", "refunds", "privacy"]) {
    await page.goto(`/${name}`);
    await expect(page.locator("[data-draft]")).toBeVisible();
    await shot(page, name);
  }
});

test("pictures: door and pay in the bar's look, then while a brand challenge is live", async ({ page, browser }) => {
  test.setTimeout(240_000);
  const fresh = async () => (await browser.newContext({ viewport: SIZES[1] })).newPage();

  const bar = await fresh();
  await bar.goto("/login?next=/venue");
  await bar.getByLabel("Booth password").fill(GATE);
  await bar.getByRole("button", { name: "Continue" }).click();
  await bar.getByLabel("Email").fill(OWNER.email);
  await bar.getByLabel("Password", { exact: true }).fill(OWNER.password);
  await bar.getByRole("button", { name: "Sign in" }).click();
  await expect(bar).toHaveURL(/\/venue$/);
  const ok = async (made) => expect(made.status(), await made.text()).toBe(200);
  const running = (await (await bar.request.get("/api/venue/live")).json()).contest;
  if (running?.status === "live") await ok(await bar.request.post("/api/venue/contest", { data: { end: running.id } }));
  await ok(await bar.request.post("/api/venue/hours", { data: { hours: [] } }));
  await ok(await bar.request.post("/api/venue/look", { data: { name: "The Sample Bar", accent: "#33CCFF" } }));
  const png = await bar.evaluate(() => { const c = Object.assign(document.createElement("canvas"), { width: 480, height: 160 }), x = c.getContext("2d"); x.fillStyle = "#33ccff"; x.fillRect(0, 0, 480, 160); x.fillStyle = "#111111"; x.font = "bold 64px sans-serif"; x.fillText("BAR LOGO", 60, 105); return c.toDataURL("image/png").split(",")[1]; });
  await ok(await bar.request.post("/api/venue/logo", { headers: { "content-type": "image/png" }, data: Buffer.from(png, "base64") }));

  await signIn(page, "/booth/sample?screen=door");
  await emptyBooth(page, "sample");
  const pictureBoth = async (suffix) => {
    await page.goto("/booth/sample?screen=door");
    const qr = page.locator("[data-pay-url]");
    await expect(qr).toBeVisible({ timeout: 15000 });
    await shot(page, `door-${suffix}`);
    const phone = await fresh();
    await phone.goto(await qr.getAttribute("data-pay-url"));
    await expect(phone.locator("[data-policies]")).toBeVisible({ timeout: 15000 });
    await shot(phone, `pay-${suffix}`);
    await phone.context().close();
  };
  await pictureBoth("bar-look");

  const hq = await fresh();
  await hqSignIn(hq);
  await ok(await hq.request.post("/api/brand", { data: { brand_name: "Test Sponsor", name: "Picture Jam", prompt: "A summer song", prize: "Demo prize", hours: 24, session_paid_by: "brand", brand_pays_cents: 300, venue_share_bps: 5000, booths: ["sample"], must_include: "Summer starts here" } }));
  await pictureBoth("brand-challenge");
});
