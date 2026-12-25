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
// Reads the server's own records back: the first row of one query.
const query = (command) => {
  const r = spawnSync("npx", ["wrangler", "d1", "execute", "topbarz-booth", "--local", "--json", "--command", command], { cwd: ROOT, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`read failed: ${r.stderr || r.stdout}`);
  return JSON.parse(r.stdout)[0].results[0];
};

// Codes and part-paid orders left by earlier journeys hold places in the booth's line of ten: a later guest would be told it is full.
const emptyLine = () => {
  sql("UPDATE access_codes SET state = 'expired' WHERE state IN ('unused', 'door_opened', 'active')");
  sql("UPDATE checkouts SET expires_at = '2000-01-01T00:00:00.000Z' WHERE state = 'open'");
};
// A journey that fails part-way must not leave the line full for the journeys after it.
test.afterEach(() => emptyLine());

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
  if (running && !running.over && running.name !== CONTEST) await ok(await bar.request.post("/api/venue/contest", { data: { end: running.id } }));
  if (!running || running.over || running.name !== CONTEST) {
    const ends = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 16);
    await ok(await bar.request.post("/api/venue/contest", { data: { name: CONTEST, prompt: "Make a song for your table", prize: "A round of applause", ends } }));
  }
  return bar;
}

test("guest at the door: pays on their own phone, keeps the code, types a wrong one, then gets in", async ({ page, browser }, info) => {
  test.setTimeout(120_000);
  const bar = await barWithContest(browser, page, info);
  emptyLine();
  await signIn(page, `/booth/${booth}?screen=door`);
  await emptyBooth(page, booth);
  await page.reload();
  const qr = page.locator("[data-pay-url]");
  await shot(page, info, "guest-door", qr, { kiosk: true });

  const phone = await device(browser, page, info);
  await phone.goto(await qr.getAttribute("data-pay-url"));
  await shot(phone, info, "guest-pay", phone.locator("[data-price]"));
  // An empty box has to be seen on the white page, and on a phone the price sits under the name, not squeezed beside it.
  await expect.soft(phone.locator(".tick input[type=checkbox]").first(), "empty tick box outline").toHaveCSS("outline-style", "solid");
  if (phone.viewportSize().width < 740) await expect.soft(phone.locator(".pay-head"), "pay header on a phone").toHaveCSS("flex-direction", "column");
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
  // The welcome stays its full time: the 2-second status check must not draw OCCUPIED over it.
  await page.evaluate(() => {
    const box = document.querySelector("[data-door]");
    window.welcomeMs = new Promise((done) => {
      let from = 0;
      new MutationObserver(() => {
        const up = box.textContent.includes("WELCOME, STEP INSIDE");
        if (up && !from) from = performance.now();
        if (!up && from) done(performance.now() - from);
      }).observe(box, { childList: true, subtree: true });
    });
  });
  await typeCode(page, code);
  await expect(page.getByText("WELCOME, STEP INSIDE")).toBeVisible();
  expect(await page.evaluate(() => window.welcomeMs), "milliseconds the welcome stayed up").toBeGreaterThan(2150);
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
  emptyLine();
  if (info.project.name !== "ipad") await page.addInitScript(FAKE_MIC); // only the iPad project has a browser microphone to fake
  await signIn(page, `/booth/${booth}`);
  await emptyBooth(page, booth);
  await page.reload();
  await shot(page, info, "booth-start", page.locator("[data-action=pay-here]"), { kiosk: true });
  await page.locator("[data-action=pay-here]").click();
  await expect(page.locator("[data-pay]")).toContainText("First name"); // a refusal (line full, sales paused) is named here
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

  // The finished song is held on its way up, so "Send it to me" is pressed before it has saved.
  const held = [];
  let holding = true;
  await page.route((u) => u.pathname === "/api/session/takes/upload" && u.searchParams.get("part") === "mix", (route) => (holding ? held.push(route) : route.continue()));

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
  // The contest box under it has its own hidden notice: only the one on screen is the Send answer.
  const saving = page.locator("p.notice[role=status]:visible");
  await expect(saving).toHaveText("Still saving your song. We'll email it to you as soon as it finishes.");
  await expect(page.locator("[data-action=send]")).toBeDisabled();
  await shot(page, info, "booth-send-still-saving", saving, { kiosk: true });
  expect(mails.length, "nothing has gone before the song is saved").toBe(0);
  holding = false;
  for (const route of held.splice(0)) await route.continue();
  // The booth's screen never repeats the whole address: the next person in line can read it.
  await expect(saving).toHaveText(`Sent to ${email[0]}•••@${email.split("@")[1]}.`, { timeout: 30000 });
  await shot(page, info, "booth-send-sent", saving, { kiosk: true });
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

  // Delete. What a screen says is not proof, so the server is read before and after.
  const songId = new URL(songUrl, origin).pathname.split("/")[2];
  const serves = async () => {
    const codes = [];
    for (const part of ["", "/info", "/audio"]) codes.push((await phone.request.get(`${origin}/s/${songId}${part}`)).status());
    return codes;
  };
  const records = () => query(`SELECT
    (SELECT COUNT(*) FROM orders WHERE lower(customer_email) = '${email}') AS orders_with_email,
    (SELECT COUNT(*) FROM checkouts WHERE lower(customer_email) = '${email}') AS checkouts_with_email,
    (SELECT COUNT(*) FROM contest_entries WHERE song_id = '${songId}') AS entries,
    (SELECT COUNT(*) FROM songs g JOIN takes t ON t.id = g.take_id WHERE g.id = '${songId}' AND g.deleted_at IS NULL AND t.mix_key IS NOT NULL) AS playable`);
  expect(await serves(), "the song page, its words and its audio are served before deletion").toEqual([200, 200, 200]);
  const before = records();
  expect(before.orders_with_email).toBeGreaterThan(0);
  expect(before.entries).toBeGreaterThan(0);
  expect(before.playable).toBe(1);

  // The guest's phone never signed in, so it proves the address again and only then sees the delete button.
  await phone.goto(here(new URL(link, origin).href));
  await phone.getByRole("link", { name: "Delete my song and details" }).click();
  await shot(phone, info, "delete-sign-in", phone.getByRole("heading", { name: "Delete your details" }));
  sql("DELETE FROM lost_codes"); // the three sizes share one network's hourly limit on codes
  mails.length = 0;
  await phone.getByLabel("Email").fill(email);
  await phone.getByRole("button", { name: "Send my code" }).click();
  await expect.poll(() => mails.filter((m) => m.subject === "TEST: Your Top Barz code").length).toBe(1);
  await phone.getByLabel("6-digit code").fill(mails.find((m) => m.subject === "TEST: Your Top Barz code").text.match(/code is (\d{6})/)[1]);
  await phone.getByRole("button", { name: "Open my songs" }).click();
  await shot(phone, info, "delete-my-songs", phone.getByRole("button", { name: "Delete my song and details" }));
  await phone.getByRole("button", { name: "Delete my song and details" }).click();
  await shot(phone, info, "delete-ask", phone.getByRole("button", { name: "Yes, delete it all" }));
  await phone.getByRole("button", { name: "Yes, delete it all" }).click();
  await shot(phone, info, "deleted", phone.getByRole("heading", { name: "Deleted" }));

  expect(await serves(), "nothing of the song is served after deletion").toEqual([404, 404, 404]);
  expect(records()).toEqual({ orders_with_email: 0, checkouts_with_email: 0, entries: 0, playable: 0 });
  const after = await ok(await lost.request.get("/api/lost/songs"));
  expect(after.songs, "a phone that proved the address earlier finds nothing").toEqual([]);
  expect(after.anything).toBe(false);
  await phone.goto(here(songUrl));
  await expect(phone.locator("audio")).toHaveCount(0);
  await Promise.all([phone, voter, lost, bar].map((p) => p.context().close()));
});

test("bar owner: sees what their booth sold, their guests and their look, and no other bar or headquarters", async ({ page, browser }, info) => {
  const bar = await barWithContest(browser, page, info);
  emptyLine();
  await bar.reload();
  await shot(bar, info, "bar-owner", bar.locator("[data-paid]"));
  await expect(bar.locator("[data-people]")).toBeVisible();
  await expect(bar.locator("[data-look-section]")).toBeVisible();
  await expect(bar.getByText("Sample Lab")).toHaveCount(0);
  await ok(await bar.request.post("/api/venue/price", { data: { booth, price_cents: 0 } }));
  await expect.soft(bar.locator(`[data-price-now="${booth}"]`), "bar price line").toHaveText("Free", { timeout: 15000 });
  await ok(await bar.request.post("/api/venue/price", { data: { booth, price_cents: 100 } }));
  // A free code the owner makes themselves reads "Free" in their list, then is switched off.
  const codes = bar.locator("[data-codes]");
  const code = `WALK-${info.project.name.toUpperCase()}`;
  await codes.getByLabel("Code", { exact: true }).fill(code);
  await codes.getByLabel("Price in dollars with this code").fill("0");
  await codes.getByRole("button", { name: "Save code" }).click();
  await expect.soft(codes.locator("[data-code-list]"), "free code in the bar's list").toContainText(`${code}: Free`);
  await shot(bar, info, "bar-owner-free-code", codes);
  await codes.getByRole("button", { name: `Stop code ${code}` }).click();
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
  // Every link on the test controls opens for the owner: none of them answers "Not allowed".
  await hq.goto("/admin/demo");
  await expect(hq.locator("[data-bar-screen]")).toContainText("only with a bar's own sign-in");
  for (const href of await hq.locator("a[href]").evaluateAll((all) => all.map((a) => a.href))) {
    expect.soft((await hq.request.get(href)).status(), href).toBeLessThan(400);
  }
  // The "Off" pill (a booth switched off) has to be readable in both looks.
  for (const scheme of ["light", "dark"]) {
    await hq.emulateMedia({ colorScheme: scheme });
    await hq.goto("/admin");
    await expect(hq.locator("[data-booths]")).toBeVisible();
    expect.soft(await pillContrast(hq, "is-off"), `Off pill, ${scheme}`).toBeGreaterThanOrEqual(4.5);
  }
  await hq.context().close();
});

// The contrast of a pill's words on its own background, from what the browser actually paints.
const pillContrast = (page, state) => page.evaluate((state) => {
  const el = Object.assign(document.createElement("span"), { className: `a-pill ${state}`, textContent: "Off" });
  document.body.append(el);
  const paint = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const light = (color) => {
    paint.fillStyle = color; paint.fillRect(0, 0, 1, 1);
    const [r, g, b] = [...paint.getImageData(0, 0, 1, 1).data].slice(0, 3).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const style = getComputedStyle(el);
  const [hi, lo] = [light(style.color), light(style.backgroundColor)].sort((a, b) => b - a);
  el.remove();
  return (hi + 0.05) / (lo + 0.05);
}, state);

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
    await expect(person.locator("[data-golive-link]")).toBeHidden();
    await expect(person.locator("[data-team-link]")).toBeHidden();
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
  for (const url of ["/api/connect", "/api/venue/customers", "/api/admin/overview"]) expect.soft((await staff.request.get(url)).status(), url).toBeGreaterThanOrEqual(401);
  await staff.context().close();
});

test("sponsor: opens their own report with a private address, signed in to nothing", async ({ page, browser }, info) => {
  const hq = await device(browser, page, info, { phone: false });
  await accountSignIn(hq, "/admin", HQ);
  await expect(hq.locator("[data-booths]")).toBeVisible({ timeout: 15000 });
  // A challenge an earlier, failed run left on this booth is ended first, or the booth answers "busy".
  const endChallenge = () => {
    sql(`UPDATE contests SET status = 'ended' WHERE campaign_id IN (SELECT id FROM campaigns WHERE name = '${BRAND_CONTEST}')`);
    sql(`UPDATE campaigns SET status = 'ended' WHERE name = '${BRAND_CONTEST}'`);
  };
  endChallenge();
  const made = await ok(await hq.request.post("/api/brand",{ headers: { origin: new URL(hq.url()).origin }, data: { brand_name: "Test Sponsor", name: BRAND_CONTEST, prompt: "Make a song about tonight", prize: "A shout out",
    hours: 24, session_paid_by: "brand", brand_pays_cents: 300, venue_share_bps: 5000, booths: ["sample-2"], must_include: "", starter_ideas: [] } }));
  const sponsor = await device(browser, page, info);
  await signIn(sponsor, made.report_path); // the test build sits behind the door password, the report too
  await shot(sponsor, info, "sponsor-report", sponsor.getByRole("heading", { name: BRAND_CONTEST }));
  // The sponsor pays, so the guest sees "Free" (never $0.00) and whose night it is, on the door and on their phone.
  await signIn(page, "/booth/sample-2?screen=door");
  await emptyBooth(page, "sample-2");
  await page.reload();
  await expect.soft(page.locator("[data-presented]"), "sponsor line on the door").toHaveText("Presented by Test Sponsor", { timeout: 15000 });
  await expect.soft(page.locator("[data-price]"), "door price").toHaveText("Free");
  await expect.soft(page.getByRole("link", { name: "Get a free code on this device" })).toBeVisible();
  await shot(page, info, "sponsor-door", page.locator("[data-pay-url]"), { kiosk: true });
  const guestPhone = await device(browser, page, info);
  await guestPhone.goto(await page.locator("[data-pay-url]").getAttribute("data-pay-url"));
  await expect.soft(guestPhone.locator("[data-price]"), "pay price").toHaveText("Free", { timeout: 15000 });
  await expect.soft(guestPhone.locator("[data-presented]"), "sponsor line on pay").toHaveText("Presented by Test Sponsor");
  await expect(guestPhone.getByRole("button", { name: "Get my code, free" })).toBeVisible();
  await shot(guestPhone, info, "sponsor-pay", guestPhone.locator("[data-price]"));
  await guestPhone.context().close();
  endChallenge();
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

test("a line full of codes nobody used: the next guest is told why and when, and headquarters can free a paid place", async ({ page, browser }, info) => {
  test.setTimeout(240_000);
  const bar = await barWithContest(browser, page, info);
  emptyLine();
  await signIn(page, `/booth/${booth}?screen=door`);
  await emptyBooth(page, booth);
  await page.reload();
  const payUrl = await page.locator("[data-pay-url]").getAttribute("data-pay-url");
  const buy = async (phone, name) => {
    await phone.goto(payUrl);
    await fillPay(phone, { name });
    await phone.getByRole("button", { name: "Pay $1.00" }).click();
    await phone.getByRole("button", { name: /simulated/ }).click();
    await expect(phone.locator("[data-code]")).toHaveText(/^\d{4}$/);
  };
  const phone = await device(browser, page, info);
  for (let n = 1; n <= 10; n++) await buy(phone, `Walk ${n}`);

  const late = await device(browser, page, info);
  await late.goto(payUrl);
  const full = late.getByRole("alert").filter({ hasText: "The line is full" });
  await expect(full).toHaveText(/^The line is full: all 10 places are taken\. Nothing was charged\. Try again in about \d+ minutes?\.$/);
  await shot(late, info, "guest-pay-line-full", full);
  // The first unused code runs out of time: one place is free, and Try again gives the form.
  sql("UPDATE access_codes SET expires_at = '2000-01-01T00:00:00.000Z' WHERE state = 'unused' AND expires_at IS NOT NULL");
  await late.getByRole("button", { name: "Try again" }).click();
  await shot(late, info, "guest-pay-place-free", late.getByLabel("First name"));
  const lateName = `Late ${info.project.name}`; // every screen size shares one database
  await buy(late, lateName);

  // Full again. There is no "clear the line": a headquarters owner refunds one unused visit, and that place is free.
  const next = await device(browser, page, info);
  await next.goto(payUrl);
  await expect(next.getByRole("alert")).toContainText("The line is full");
  const hq = await device(browser, page, info, { phone: false });
  await accountSignIn(hq, `/admin`, HQ);
  await expect(hq.locator("[data-booths]")).toBeVisible({ timeout: 15000 });
  await hq.goto(`/admin#/booth/${booth}/fix`);
  const visit = hq.locator("[data-visits] li").filter({ has: hq.locator("b", { hasText: lateName }) });
  await visit.getByRole("button", { name: "Refund" }).click();
  await hq.getByRole("button", { name: "Continue" }).click(); // the dollars, already filled with all of it
  await hq.getByLabel("Why").fill("TEST walk: bought and never used");
  await hq.getByRole("button", { name: "Continue" }).click();
  await hq.getByRole("button", { name: "Yes, do it" }).click(); // the refund is asked about once more
  await expect(visit).toContainText("refunded (SIMULATED)", { timeout: 15000 });
  await shot(hq, info, "hq-owner-freed-a-place", hq.locator("[data-visits]"));
  await next.getByRole("button", { name: "Try again" }).click();
  await expect(next.getByLabel("First name")).toBeVisible({ timeout: 15000 });
  emptyLine();
  await Promise.all([phone, late, next, hq, bar].map((p) => p.context().close()));
});

// The screens of the no-show button are looked at on a phone, an iPad and a desktop.
async function everySize(page, info, name, ready) {
  if (info.project.name !== "ipad") return shot(page, info, name, ready);
  const was = page.viewportSize();
  for (const [device_, size] of [["phone", { width: 390, height: 844 }], ["ipad", { width: 1024, height: 1366 }], ["desktop", { width: 1440, height: 900 }]]) {
    await page.setViewportSize(size);
    await shot(page, { project: { name: device_ } }, name, ready);
  }
  await page.setViewportSize(was);
}

test("a guest who has left: one press passes them over, their code still works, and one phone cannot fill the line with free codes", async ({ page, browser }, info) => {
  test.setTimeout(240_000);
  const bar = await barWithContest(browser, page, info);
  emptyLine();
  await signIn(page, `/booth/${booth}?screen=door`);
  await emptyBooth(page, booth);
  await page.reload();
  const payUrl = await page.locator("[data-pay-url]").getAttribute("data-pay-url");
  const buy = async (phone, name) => {
    await phone.goto(payUrl);
    await fillPay(phone, { name });
    await phone.getByRole("button", { name: "Pay $1.00" }).click();
    await phone.getByRole("button", { name: /simulated/ }).click();
    await expect(phone.locator("[data-code]")).toHaveText(/^\d{4}$/);
    return (await phone.locator("[data-code]").textContent()).trim();
  };
  const gone = await device(browser, page, info);
  const code = await buy(gone, "Gone");
  const waiting = await device(browser, page, info);
  await buy(waiting, "Waiting");

  await bar.reload();
  const rightNow = bar.locator("section[aria-labelledby=t-feed]"); // the line is under "Right now", not down by the price
  const next = rightNow.locator("[data-line-next]");
  await expect(next).toContainText(`Gone, code ending ${code.slice(-2)}`, { timeout: 15000 });
  await expect(next, "the whole code opens the door, so the bar never sees it").not.toContainText(code);
  await everySize(bar, info, "bar-line", next);

  const hq = await device(browser, page, info, { phone: false });
  await accountSignIn(hq, `/admin`, HQ);
  await expect(hq.locator("[data-booths]")).toBeVisible({ timeout: 15000 });
  await hq.goto(`/admin#/booth/${booth}`);
  await everySize(hq, info, "hq-line", hq.locator("[data-line-next]"));
  await hq.goto(`/admin#/booth/${booth}/location`);
  const waits = hq.locator("[data-waits]");
  await expect(waits.locator("input[name=unpaid_minutes]")).toHaveValue("10", { timeout: 15000 });
  await everySize(hq, info, "hq-wait-times", waits);

  await rightNow.getByRole("button", { name: "Not here, next guest" }).click();
  await expect(next).toContainText("Waiting", { timeout: 15000 });
  await everySize(bar, info, "bar-line-passed", rightNow.locator("[data-undo]"));

  await gone.reload();
  const passed = gone.locator("[data-passed-over]");
  await everySize(gone, info, "guest-passed-over", passed);
  await gone.getByRole("button", { name: "I'M BACK" }).click();
  await expect(passed).toHaveCount(0, { timeout: 15000 });
  await expect(gone.locator("[data-code]")).toHaveText(code);
  await everySize(gone, info, "guest-back-in-line", gone.locator("[data-code]"));

  // One phone, free codes: three wait at once, the fourth is told why.
  emptyLine();
  await ok(await bar.request.post("/api/venue/price", { data: { booth, price_cents: 0 } }));
  const keen = await device(browser, page, info);
  const free = async () => {
    await keen.goto(payUrl);
    await fillPay(keen, { name: "Keen" });
    await keen.getByRole("button", { name: "Get my code, free" }).click();
  };
  for (let n = 1; n <= 3; n++) {
    await free();
    await expect(keen.locator("[data-code]")).toHaveText(/^\d{4}$/);
  }
  await free();
  const limit = keen.getByRole("alert").filter({ hasText: "free codes waiting" });
  await everySize(keen, info, "guest-pay-free-limit", limit);
  await ok(await bar.request.post("/api/venue/price", { data: { booth, price_cents: 100 } }));
  emptyLine();
  await Promise.all([gone, waiting, keen, hq, bar].map((p) => p.context().close()));
});

