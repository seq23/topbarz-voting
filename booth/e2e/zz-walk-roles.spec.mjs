// Every kind of person walks the test booth, start to end, and a picture is taken of each screen they see. Runs last (the file
// name), on the same LOCAL database as the other journeys, so it puts back what it needs first. TEST only; payments are simulated.
//
// Each picture waits for something that only the finished screen shows, then checks nothing is off the side or cut off. Those two
// checks are soft, so one bad screen does not hide the rest of a walk.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { test, expect } from "@playwright/test";

import { FAKE_MIC } from "../walk/lib.mjs";
import { MAIL_PORT } from "./mail-stub.mjs";
import { SHORT_TAKES } from "./short-takes.mjs";
import { GATE, emptyBooth, fillPay, signIn, typeCode } from "./steps.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const HQ = { email: "hq-owner@booth.invalid", password: "local-hq-not-a-secret" };
const BAR = { email: "venue-owner@booth.invalid", password: "local-bar-not-a-secret" };
const booth = "sample";
const ROLE_PASSWORD = "local-role-not-a-secret";
const CONTEST = "Walk Contest";
const BRAND_CONTEST = "Walk Sponsor Night";

test.use({ actionTimeout: 15_000 });

const run = (...args) => {
  const r = spawnSync(args[0], args.slice(1), { cwd: ROOT, encoding: "utf8", env: { ...process.env, BOOTH_HQ_OWNER_PASSWORD: HQ.password, BOOTH_VENUE_OWNER_PASSWORD: BAR.password } });
  if (r.status !== 0) throw new Error(`setup failed: ${r.stderr || r.stdout}`);
};
const sql = (command) => run("npx", "wrangler", "d1", "execute", "topbarz-booth", "--local", "--command", command);

const mails = [];
let server;
test.beforeAll(async () => {
  run("node", "scripts/seed.mjs", "--target", "local");
  run("npx", ...SHORT_TAKES);
  sql("DELETE FROM device_checkins"); // an earlier journey can leave a booth "closed", which stops sales
  server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => { body += d; });
    req.on("end", () => { mails.push(JSON.parse(body)); res.writeHead(200, { "content-type": "application/json" }); res.end("{}"); });
  });
  await new Promise((ok) => server.listen(MAIL_PORT, "127.0.0.1", ok));
});
test.afterAll(async () => { await new Promise((ok) => server.close(ok)); });

const guest = (info) => `dee.${info.project.name}@lost.invalid`;

// A picture of one finished screen. `ready` is a locator only the finished screen shows. Booth screens are always dark, so they
// get one picture; every other page gets a light and a dark one.
async function shot(page, info, name, ready, { kiosk = false } = {}) {
  await expect(ready.first(), `${name}: the screen never finished`).toBeVisible({ timeout: 15000 });
  await page.evaluate(() => document.fonts.ready);
  const bad = await page.evaluate(() => {
    const out = [];
    const width = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth > width) out.push(`page scrolls sideways by ${document.documentElement.scrollWidth - width}px`);
    for (const el of document.querySelectorAll("button, .btn, h1, h2, h3, label, .door-line, .prize, .a-pill")) {
      const r = el.getBoundingClientRect(), s = getComputedStyle(el);
      if (r.width <= 2 || r.height <= 2 || s.visibility === "hidden") continue;
      const words = el.textContent.trim().slice(0, 40);
      if (el.scrollWidth > el.clientWidth + 1 && s.overflowX === "hidden") out.push(`cut off: ${words}`);
      let scrolls = false;
      for (let p = el.parentElement; p && !scrolls; p = p.parentElement) scrolls = ["auto", "scroll"].includes(getComputedStyle(p).overflowX);
      if (!scrolls && (r.right > width + 1 || r.left < -1)) out.push(`off the side: ${words}`);
    }
    return out;
  });
  expect.soft(bad, `${name} on ${info.project.name}`).toEqual([]);
  const dir = process.env.BOOTH_PICTURES;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  for (const scheme of kiosk ? ["dark"] : ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.screenshot({ path: path.join(dir, `${info.project.name}-roles-${name}-${scheme}.png`), fullPage: true, animations: "disabled" });
  }
  await page.emulateMedia({ colorScheme: info.project.name === "small-320" ? "dark" : "light" });
}

// A second device with no cookies. The iPad's guests carry phones.
async function device(browser, page, info, { phone = true, ...options } = {}) {
  const size = phone && info.project.name === "ipad" ? { width: 390, height: 844 } : page.viewportSize();
  const context = await browser.newContext({ viewport: size, acceptDownloads: true, ...options });
  const made = await context.newPage();
  made.setDefaultTimeout(15_000);
  return made;
}

async function accountSignIn(page, next, who) {
  await signIn(page, next);
  await page.getByLabel("Email").fill(who.email);
  await page.getByLabel("Password", { exact: true }).fill(who.password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

async function ok(response) {
  expect(response.ok(), `${response.url()} ${response.status()} ${await response.text()}`).toBe(true);
  return response.json();
}

// The bar, signed in on its owner's own phone, with nothing left over from earlier journeys and one contest running.
async function barWithContest(browser, page, info) {
  const bar = await device(browser, page, info);
  await accountSignIn(bar, "/venue", BAR);
  await expect(bar.locator("[data-paid]")).toBeVisible({ timeout: 15000 });
  await ok(await bar.request.post("/api/venue/hours", { data: { hours: [] } }));
  await ok(await bar.request.post("/api/venue/price", { data: { booth, price_cents: 100 } }));
  const running = (await ok(await bar.request.get("/api/venue/contest"))).contest;
  if (running?.status === "live" && running.name !== CONTEST) await ok(await bar.request.post("/api/venue/contest", { data: { end: running.id } }));
  if (running?.status !== "live" || running.name !== CONTEST) {
    const ends = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 16);
    await ok(await bar.request.post("/api/venue/contest", { data: { name: CONTEST, prompt: "Make a song for your table", prize: "A round of applause", ends } }));
  }
  return bar;
}

test("guest at the door: pays on their own phone, keeps the code, types a wrong one, then gets in", async ({ page, browser }, info) => {
  test.setTimeout(120_000);
  const bar = await barWithContest(browser, page, info);
  await signIn(page, `/booth/${booth}?screen=door`);
  await emptyBooth(page, booth);
  await page.reload();
  const qr = page.locator("[data-pay-url]");
  await shot(page, info, "guest-door", qr, { kiosk: true });

  const phone = await device(browser, page, info);
  await phone.goto(await qr.getAttribute("data-pay-url"));
  await shot(phone, info, "guest-pay", phone.locator("[data-price]"));
  await phone.getByRole("button", { name: "Pay $1.00" }).click();
  await expect(phone.getByRole("alert")).toContainText("first name");
  await shot(phone, info, "guest-pay-missing", phone.getByRole("alert"));
  await fillPay(phone);
  await phone.getByRole("button", { name: "Pay $1.00" }).click();
  await shot(phone, info, "guest-pay-card-pretend", phone.getByRole("heading", { name: "SIMULATED PAYMENT" }));
  await phone.getByRole("button", { name: /simulated/ }).click();
  const code = (await phone.locator("[data-code]").textContent()).trim();
  expect(code).toMatch(/^\d{4}$/);
  await shot(phone, info, "guest-code", phone.locator("[data-code]"));
  await phone.reload(); // a locked phone comes back to the same code: nothing is lost
  await expect(phone.locator("[data-code]")).toHaveText(code);

  await page.locator("[data-action=code]").click();
  await typeCode(page, code === "0000" ? "1111" : "0000");
  await shot(page, info, "guest-door-wrong-code", page.getByRole("alert").filter({ hasText: "INVALID CODE, TRY AGAIN" }), { kiosk: true });
  await typeCode(page, code);
  await expect(page.getByText("WELCOME, STEP INSIDE")).toBeVisible();
  await shot(page, info, "guest-door-occupied", page.getByText("OCCUPIED"), { kiosk: true });
  await emptyBooth(page, booth);

  // A promo code: the same page, and nothing to pay.
  await page.reload();
  const second = await device(browser, page, info);
  await second.goto(await qr.getAttribute("data-pay-url"));
  await fillPay(second, { name: "Sam", promo: "FREETEST" });
  await shot(second, info, "guest-pay-promo", second.getByRole("button", { name: "Get my code, free" }));
  await second.getByRole("button", { name: "Get my code, free" }).click();
  await shot(second, info, "guest-code-free", second.locator("[data-code]"));
  await emptyBooth(page, booth);
  await Promise.all([phone.context().close(), second.context().close(), bar.context().close()]);
});

test("guest in the booth: three takes, keeps one, the song plays its real length, and the phone gets, shares, votes, finds and deletes it", async ({ page, browser }, info) => {
  test.setTimeout(210_000);
  const email = guest(info);
  const bar = await barWithContest(browser, page, info);
  if (info.project.name !== "ipad") await page.addInitScript(FAKE_MIC); // only the iPad project has a browser microphone to fake
  await signIn(page, `/booth/${booth}`);
  await emptyBooth(page, booth);
  await page.reload();
  await shot(page, info, "booth-start", page.locator("[data-action=pay-here]"), { kiosk: true });
  await page.locator("[data-action=pay-here]").click();
  await page.getByLabel("First name").fill("Dee");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel(/I agree to be recorded/).check();
  await page.getByLabel(/21 or older/).check();
  await page.getByRole("button", { name: "Pay $1.00" }).click();
  await page.getByRole("button", { name: /simulated/ }).click();
  await page.getByRole("button", { name: "Enter the booth" }).click();
  await shot(page, info, "booth-welcome", page.locator("[data-action=start]"), { kiosk: true });
  await page.locator("[data-action=start]").click();
  await shot(page, info, "booth-beats", page.locator("[data-pick]"), { kiosk: true });
  await page.locator("[data-pick]").first().click();

  const takes = async (n) => {
    if (n > 1) await page.locator("[data-action=again]").click(); // back to the beats
    await page.locator("[data-action=record]").click();
    await expect(page.getByText(`Attempt ${n} of 3`)).toBeVisible();
    if (n === 1) await shot(page, info, "booth-recording", page.locator("[data-action=stop]"), { kiosk: true });
    await expect(page.locator("[data-action=keep]")).toBeVisible({ timeout: 30000 });
  };
  for (const n of [1, 2, 3]) await takes(n);
  await expect(page.locator("[data-action=again]")).toHaveCount(0);
  await shot(page, info, "booth-three-takes-used", page.locator("[data-none-left]"), { kiosk: true });
  await page.locator("[data-action=keep]").click();
  await page.getByLabel("Name your song").fill("Table Nine");
  await shot(page, info, "booth-name-song", page.getByRole("button", { name: "Save my song" }), { kiosk: true });
  await page.getByRole("button", { name: "Save my song" }).click();
  await shot(page, info, "booth-your-song", page.locator("[data-action=download]:enabled"), { kiosk: true });
  await expect(page.getByRole("heading", { name: "Table Nine" })).toBeVisible();

  // Download on the booth: a browser with a share sheet would share instead, so the share sheet is stood in for after this.
  await page.evaluate(() => { Object.defineProperty(navigator, "canShare", { configurable: true, value: undefined }); });
  const [file] = await Promise.all([page.waitForEvent("download"), page.locator("[data-action=download]").click()]);
  const wav = fs.readFileSync(await file.path());
  expect(file.suggestedFilename()).toBe("Table-Nine-top-barz.wav");
  const seconds = (wav.length - 44) / wav.readUInt32LE(28);
  expect(seconds, "the downloaded song is as long as the take").toBeGreaterThan(3);
  expect(seconds).toBeLessThan(6);
  await page.evaluate(() => {
    Object.defineProperty(navigator, "canShare", { configurable: true, value: () => true });
    Object.defineProperty(navigator, "share", { configurable: true, value: async () => {} });
  });
  await page.locator("[data-action=download]").click();
  await expect(page.getByRole("status").filter({ hasText: "Shared." })).toBeVisible();

  mails.length = 0;
  await page.locator("[data-action=send]").click();
  await expect(page.getByRole("status").filter({ hasText: `Sent to ${email}.` })).toBeVisible({ timeout: 15000 });
  await expect.poll(() => mails.filter((m) => m.to.includes(email)).length).toBeGreaterThan(0);
  const songUrl = await page.locator("[data-song-url]").getAttribute("data-song-url");

  for (const box of await page.locator("section.contest input[type=checkbox]").all()) await box.check();
  await page.locator("[data-action=enter-contest]").click();
  await shot(page, info, "booth-entered-contest", page.getByRole("status").filter({ hasText: "You are in." }), { kiosk: true });
  await page.locator("[data-action=done]").click();
  await shot(page, info, "booth-thanks", page.getByRole("button", { name: "Clear it now" }), { kiosk: true });

  // The guest's own phone: the song page from the code on the screen.
  const phone = await device(browser, page, info);
  const origin = new URL(page.url()).origin;
  const here = (url) => url.replace(/^https?:\/\/[^/]+/, origin);
  await phone.goto(here(songUrl));
  await shot(phone, info, "song-page", phone.locator("audio"));
  const length = await phone.locator("audio").evaluate((a) => new Promise((done) => {
    if (Number.isFinite(a.duration) && a.duration > 0) return done(a.duration);
    a.addEventListener("loadedmetadata", () => done(a.duration), { once: true });
    a.load();
  }));
  expect(length, "the song page plays the whole take").toBeGreaterThan(3);
  expect(length).toBeLessThan(6);

  const voteUrl = (await ok(await bar.request.get("/api/venue/contest"))).contest.vote_url;
  const voter = await device(browser, page, info);
  await voter.goto(here(voteUrl));
  await shot(voter, info, "vote-page", voter.locator("[data-vote-for]"));
  await voter.locator("[data-vote-for]").first().click();
  await voter.getByLabel("Your first name").fill("Kit");
  await voter.getByLabel("Your email").fill(`kit.${info.project.name}@lost.invalid`);
  await voter.getByRole("button", { name: "Send my vote" }).click();
  await shot(voter, info, "vote-in", voter.getByText("Your vote is in."));

  // Lost the song: it comes back to the email, with a code.
  const lost = await device(browser, page, info);
  await lost.goto("/lost");
  await shot(lost, info, "lost-song", lost.getByRole("button", { name: "Send my code" }));
  mails.length = 0;
  await lost.getByLabel("Email").fill(email);
  await lost.getByRole("button", { name: "Send my code" }).click();
  await expect.poll(() => mails.filter((m) => m.subject === "TEST: Your Top Barz code").length).toBe(1);
  await lost.getByLabel("6-digit code").fill(mails.find((m) => m.subject === "TEST: Your Top Barz code").text.match(/code is (\d{6})/)[1]);
  await lost.getByRole("button", { name: "Open my songs" }).click();
  await shot(lost, info, "lost-songs", lost.getByRole("link", { name: "Play or download" }));
  const link = await lost.getByRole("link", { name: "Play or download" }).first().getAttribute("href");

  await phone.goto(here(new URL(link, origin).href));
  await phone.getByRole("link", { name: "Delete my song and details" }).click();
  await shot(phone, info, "delete-ask", phone.getByRole("button", { name: "Yes, delete it all" }));
  await phone.getByRole("button", { name: "Yes, delete it all" }).click();
  await shot(phone, info, "deleted", phone.getByRole("heading", { name: "Deleted" }));
  await phone.goto(here(songUrl));
  await expect(phone.locator("audio")).toHaveCount(0);
  await Promise.all([phone, voter, lost, bar].map((p) => p.context().close()));
});

test("bar owner: sees what their booth sold, their guests and their look, and no other bar or headquarters", async ({ page, browser }, info) => {
  const bar = await barWithContest(browser, page, info);
  await bar.reload();
  await shot(bar, info, "bar-owner", bar.locator("[data-paid]"));
  await expect(bar.locator("[data-people]")).toBeVisible();
  await expect(bar.locator("[data-look-section]")).toBeVisible();
  await expect(bar.getByText("Sample Lab")).toHaveCount(0);
  await bar.goto("/admin");
  await expect(bar.locator("[data-booths]")).toHaveCount(0);
  expect((await bar.request.get("/api/admin/overview")).status()).toBeGreaterThanOrEqual(401);
  await bar.context().close();
});

const HQ_PAGES = [["overview", "/admin"], ["booth", `/admin#/booth/${booth}`], ["booth-songs", `/admin#/booth/${booth}/songs`], ["customers", "/admin#/customers"], ["beats", "/admin#/beats"],
  ["locations", "/admin#/locations"], ["songs", "/admin#/songs"], ["activity", "/admin#/activity"], ["team", "/admin#/team"], ["golive", "/admin#/golive"], ["demo", "/admin/demo"], ["brand", "/admin/brand"]];

test("headquarters owner: every screen opens", async ({ page, browser }, info) => {
  test.setTimeout(150_000);
  const hq = await device(browser, page, info, { phone: false });
  await accountSignIn(hq, "/admin", HQ);
  await expect(hq.locator("[data-booths]")).toBeVisible({ timeout: 15000 });
  for (const [name, address] of HQ_PAGES) {
    await hq.goto(address);
    await hq.reload();
    await hq.waitForLoadState("networkidle");
    await shot(hq, info, `hq-owner-${name}`, hq.locator("h1, h2"));
  }
  await hq.context().close();
});

// Invite, open the one-use link signed out, choose a password, and land wherever that role lands.
async function joinAs(browser, page, info, role) {
  const hq = await device(browser, page, info, { phone: false });
  await accountSignIn(hq, "/admin", HQ);
  await expect(hq.locator("[data-booths]")).toBeVisible({ timeout: 15000 });
  const { venues } = await ok(await hq.request.get("/api/admin/team"));
  const venue = role.startsWith("venue_") ? venues.find((v) => v.name === "Sample Bar")?.id : undefined;
  const origin = new URL(hq.url()).origin;
  const { link } = await ok(await hq.request.post("/api/admin/team/invite", { headers: { origin }, data: { name: `Walk ${role}`, email: `${role}.${info.project.name}.${Date.now()}@roles.invalid`, role, venue_id: venue } }));
  expect(link, "test mode hands the link to the owner instead of mailing it").toBeTruthy();
  await hq.context().close();
  const person = await device(browser, page, info, { phone: false });
  await person.goto(link.replace(/^https?:\/\/[^/]+/, origin));
  await shot(person, info, `invite-${role}`, person.getByRole("button", { name: "Create my account" }));
  await person.getByLabel("New password (at least 12 characters)").fill(ROLE_PASSWORD);
  await person.getByLabel("Type it again").fill(ROLE_PASSWORD);
  await person.getByRole("button", { name: "Create my account" }).click();
  await person.waitForURL(/\/(admin|venue|login)/, { timeout: 15000 });
  return person;
}

test("headquarters support and viewer: each sees only what their job needs", async ({ page, browser }, info) => {
  test.setTimeout(150_000);
  for (const role of ["hq_support", "hq_viewer"]) {
    const person = await joinAs(browser, page, info, role);
    await person.goto("/admin");
    await shot(person, info, `${role}-overview`, person.locator("[data-booths]"));
    await expect(person.locator("[data-golive-link]")).toHaveCount(0);
    await expect(person.locator("[data-team-link]")).toHaveCount(0);
    for (const [name, address] of [["booth", `/admin#/booth/${booth}`], ["customers", "/admin#/customers"]]) {
      await person.goto(address);
      await person.reload();
      await person.waitForLoadState("networkidle");
      await shot(person, info, `${role}-${name}`, person.locator("h1, h2"));
    }
    if (role === "hq_viewer") {
      const people = await person.request.get("/api/admin/customers");
      expect(await people.text()).not.toContain("@");
      expect((await person.request.post("/api/admin/command", { data: { booth, command: "reset" } })).status()).toBe(403);
    }
    await person.context().close();
  }
});

test("bar staff: run the booth, but see no money, no guests and no settings", async ({ page, browser }, info) => {
  test.setTimeout(120_000);
  const staff = await joinAs(browser, page, info, "venue_manager");
  await staff.goto("/venue");
  await shot(staff, info, "bar-staff", staff.locator("h1, h2"));
  for (const part of ["[data-paid]", "[data-people]", "[data-look-section]"]) await expect.soft(staff.locator(part)).toBeHidden();
  for (const url of ["/api/venue/payout", "/api/venue/customers", "/api/admin/overview"]) expect.soft((await staff.request.get(url)).status(), url).toBeGreaterThanOrEqual(401);
  await staff.context().close();
});

test("sponsor: opens their own report with a private address, signed in to nothing", async ({ page, browser }, info) => {
  const hq = await device(browser, page, info, { phone: false });
  await accountSignIn(hq, "/admin", HQ);
  await expect(hq.locator("[data-booths]")).toBeVisible({ timeout: 15000 });
  const made = await ok(await hq.request.post("/api/brand", { headers: { origin: new URL(hq.url()).origin }, data: { brand_name: "Test Sponsor", name: BRAND_CONTEST, prompt: "Make a song about tonight", prize: "A shout out",
    hours: 24, session_paid_by: "brand", brand_pays_cents: 300, venue_share_bps: 5000, booths: ["sample-2"], must_include: "", starter_ideas: [] } }));
  const sponsor = await device(browser, page, info);
  await sponsor.goto(made.report_path);
  await shot(sponsor, info, "sponsor-report", sponsor.getByRole("heading", { name: BRAND_CONTEST }));
  sql(`UPDATE contests SET status = 'ended' WHERE campaign_id IN (SELECT id FROM campaigns WHERE name = '${BRAND_CONTEST}')`);
  sql(`UPDATE campaigns SET status = 'ended' WHERE name = '${BRAND_CONTEST}'`);
  await Promise.all([hq.context().close(), sponsor.context().close()]);
});

test("someone with no rights: every private screen and address turns them away", async ({ page }, info) => {
  for (const url of ["/api/admin/overview", "/api/venue/live", "/api/admin/customers", "/api/venue/customers"]) expect((await page.request.get(url)).status(), url).toBe(401);
  await page.goto("/admin");
  await shot(page, info, "stranger-admin", page.getByLabel("Booth password"));
  await page.goto("/venue");
  await expect(page.getByLabel("Booth password")).toBeVisible();
  await page.getByLabel("Booth password").fill(GATE);
  await page.getByRole("button", { name: "Continue" }).click();
  await shot(page, info, "gate-only-venue", page.getByLabel("Password", { exact: true })); // the door password alone is not an account
  expect((await page.request.get("/api/venue/live")).status()).toBe(401);
  for (const [name, address] of [["bad-invite", "/invite/bad"], ["bad-report", "/brand/bad"], ["bad-vote", "/vote/bad"], ["bad-song", `/s/${"0".repeat(64)}`]]) {
    await page.goto(address);
    await page.waitForLoadState("networkidle");
    await shot(page, info, `stranger-${name}`, page.locator("body"));
    await expect(page.locator("audio")).toHaveCount(0);
  }
});
