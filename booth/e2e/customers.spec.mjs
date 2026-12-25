// Looking after customers, seen by a person: a singer on their own phone gets a lost song back and then deletes their details, the
// bar sees only the people who asked for offers, and headquarters deletes someone for them. The mail service is a local stand-in
// (package.json and playwright.config.mjs point the server at it). Set BOOTH_PICTURES to a folder to keep a picture of each screen.
import http from "node:http";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { test, expect } from "@playwright/test";
import { SHORT_TAKES } from "./short-takes.mjs";
import { emptyBooth, noOverflow, signIn } from "./steps.mjs";
import { MAIL_PORT } from "./mail-stub.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const HQ = { email: "hq-owner@booth.invalid", password: "local-hq-not-a-secret" };
const BAR = { email: "venue-owner@booth.invalid", password: "local-bar-not-a-secret" };
const booth = "sample";
const run = (...args) => { const r = spawnSync(args[0], args.slice(1), { cwd: ROOT, encoding: "utf8", env: { ...process.env, BOOTH_HQ_OWNER_PASSWORD: HQ.password, BOOTH_VENUE_OWNER_PASSWORD: BAR.password } }); if (r.status !== 0) throw new Error(`setup failed: ${r.stderr || r.stdout}`); };

const mails = [];
let server;
test.beforeAll(async () => {
  run("node", "scripts/seed.mjs", "--target", "local");
  run("npx", ...SHORT_TAKES);
  // An earlier journey can leave this booth with an old or "closed" check-in, which stops sales. No check-in at all does not.
  run("npx", "wrangler", "d1", "execute", "topbarz-booth", "--local", "--command", `DELETE FROM device_checkins WHERE booth_id IN (SELECT id FROM booths WHERE slug = '${booth}')`);
  server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => { body += d; });
    req.on("end", () => { mails.push(JSON.parse(body)); res.writeHead(200, { "content-type": "application/json" }); res.end("{}"); });
  });
  await new Promise((ok) => server.listen(MAIL_PORT, "127.0.0.1", ok));
});
test.afterAll(async () => { await new Promise((ok) => server.close(ok)); });

const picture = async (page, info, name) => {
  await noOverflow(page);
  // no button on the lost-song pages may reach into the side margin
  const wide = await page.evaluate(() => {
    const main = document.querySelector("main.lost");
    if (!main) return [];
    const edge = main.getBoundingClientRect().right - parseFloat(getComputedStyle(main).paddingRight);
    return [...main.querySelectorAll(".btn")].filter((b) => b.getBoundingClientRect().right > edge + 1).map((b) => b.textContent);
  });
  expect(wide, `${name}: a button reaches into the side margin`).toEqual([]);
  if (process.env.BOOTH_PICTURES) await page.screenshot({ path: path.join(process.env.BOOTH_PICTURES, `${info.project.name}-${name}.png`), fullPage: true, animations: "disabled" });
};

// A second of silence, as a WAV file.
function silence(frames = 4410, rate = 44100) {
  const b = Buffer.alloc(44 + frames * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + frames * 2, 4); b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36);
  b.writeUInt32LE(frames * 2, 40);
  return b;
}

// One whole visit through the booth's own routes (the recording screens have their own journey).
async function visit(api, { email, name, title, marketing }) {
  const call = async (method, url, options) => {
    const res = await api[method](url, options);
    expect(res.ok(), `${url} ${res.status()} ${await res.text()}`).toBe(true);
    return res.json();
  };
  const post = (url, data) => call("post", url, { data });
  await api.post("/api/session/finish", { data: { booth } });
  const { checkout } = await post("/api/checkout/open", { booth });
  await post("/api/checkout/promo", { checkout: checkout.id, code: "FREETEST" });
  await post("/api/checkout/pay", { checkout: checkout.id, name, email, consents: { recording_terms: true, age_21: true, marketing } });
  const { code } = await call("get", `/api/checkout/status?checkout=${checkout.id}`);
  await post("/api/door/unlock", { booth, code: code.value });
  const { session } = await post("/api/session/start", { booth });
  const { beats } = await call("get", `/api/session/current?booth=${booth}`);
  const { take } = await post("/api/session/takes/start", { session, beat_id: beats[0].id });
  for (const part of ["vocal", "mix"]) await call("put", `/api/session/takes/upload?session=${session}&take=${take}&part=${part}`, { data: silence(), headers: { "content-type": "audio/wav" } });
  const made = await post("/api/session/song", { session, take, title });
  await post("/api/session/finish", { booth, session });
  return made.url; // the singer's private link
}

async function otherDevice(browser, page) {
  const other = await (await browser.newContext()).newPage();
  await other.setViewportSize(page.viewportSize());
  return other;
}

async function hqSignIn(page) {
  await signIn(page, "/admin");
  await page.getByLabel("Email").fill(HQ.email);
  await page.getByLabel("Password", { exact: true }).fill(HQ.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator("[data-booths]")).toBeVisible({ timeout: 15000 });
  await page.goto("/admin#/customers");
  await page.reload();
  await expect(page.locator("[data-golive-link]")).toBeVisible({ timeout: 15000 }); // a reload away from home keeps the owner's links
}

test("a lost song comes back by email, and the details are deleted by the singer and by headquarters", async ({ page, browser }, info) => {
  const dee = `dee.${info.project.name}@lost.invalid`;
  const sam = `sam.${info.project.name}@lost.invalid`;
  const kiosk = await otherDevice(browser, page);
  await signIn(kiosk, `/booth/${booth}`);
  await emptyBooth(kiosk, booth);
  await visit(kiosk.request, { email: dee, name: "Dee", title: "Friday Night", marketing: false });
  await visit(kiosk.request, { email: sam, name: "Sam", title: "Second Round", marketing: true });

  // The singer's own phone: no door password.
  await page.goto("/lost");
  await expect(page.getByRole("heading", { name: "Lost your song?" })).toBeVisible();
  await picture(page, info, "lost-email");
  mails.length = 0;
  await page.getByLabel("Email").fill(dee);
  await page.getByRole("button", { name: "Send my code" }).click();
  await expect(page.getByLabel("6-digit code")).toBeVisible();
  await picture(page, info, "lost-code");
  await expect.poll(() => mails.filter((m) => m.subject === "TEST: Your Top Barz code").length).toBe(1);
  const mail = mails.find((m) => m.subject === "TEST: Your Top Barz code");
  expect(mail.to).toEqual([dee]);
  await page.getByLabel("6-digit code").fill(mail.text.match(/code is (\d{6})/)[1]);
  await page.getByRole("button", { name: "Open my songs" }).click();
  await expect(page.getByRole("heading", { name: "Your songs" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Friday Night" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Second Round" })).toHaveCount(0); // never anyone else's
  await picture(page, info, "lost-songs");
  const link = await page.getByRole("link", { name: "Play or download" }).getAttribute("href");

  const letter = await otherDevice(browser, page);
  await letter.setContent(`<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><body style="font:16px sans-serif;margin:16px;background:#fff;color:#000"><p><b>${mail.subject}</b></p>${mail.html}</body>`);
  await picture(letter, info, "email-code");

  const song = await otherDevice(browser, page);
  await song.goto(link);
  await expect(song.getByRole("link", { name: "Delete my song and details" })).toBeVisible({ timeout: 15000 });
  await picture(song, info, "song-page");

  // The bar sees only Sam, who ticked the offers box.
  const bar = await otherDevice(browser, page);
  await signIn(bar, "/venue");
  await bar.getByLabel("Email").fill(BAR.email);
  await bar.getByLabel("Password", { exact: true }).fill(BAR.password);
  await bar.getByRole("button", { name: "Sign in" }).click();
  await expect(bar.getByText(sam)).toBeVisible({ timeout: 15000 });
  await expect(bar.getByText(dee)).toHaveCount(0);
  await picture(bar, info, "venue-customers");

  await page.getByRole("button", { name: "Delete my song and details" }).click();
  await expect(page.getByText("This cannot be undone.")).toBeVisible();
  await picture(page, info, "lost-delete-confirm");
  await page.getByRole("button", { name: "Yes, delete it all" }).click();
  await expect(page.getByRole("heading", { name: "Deleted" })).toBeVisible({ timeout: 15000 });
  await picture(page, info, "lost-deleted");
  await page.goto(link);
  await expect(page.getByRole("heading", { name: "Friday Night" })).toHaveCount(0);
  await expect(page.locator("audio")).toHaveCount(0);

  const hq = await otherDevice(browser, page);
  await hqSignIn(hq);
  const row = hq.locator("[data-person]").filter({ hasText: sam });
  await expect(row).toBeVisible({ timeout: 15000 });
  await expect(hq.getByText(dee)).toHaveCount(0);
  await picture(hq, info, "admin-customers");
  await row.getByRole("button", { name: "Delete details" }).click();
  await hq.getByLabel("Why, for the record").fill("TEST asked at the bar");
  await picture(hq, info, "admin-delete-ask");
  await hq.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(row).toHaveCount(0, { timeout: 15000 });
});

// The two phone sizes, light and dark, for the pictures; the other projects keep one of their own size.
async function phones(page, info, name) {
  if (info.project.name !== "iphone") return picture(page, info, name);
  const was = page.viewportSize();
  for (const size of [{ width: 320, height: 640 }, { width: 390, height: 844 }]) for (const colorScheme of ["light", "dark"]) {
    await page.setViewportSize(size);
    await page.emulateMedia({ colorScheme });
    await picture(page, info, `${size.width}-${colorScheme}-${name}`);
  }
  await page.setViewportSize(was);
  await page.emulateMedia({ colorScheme: null });
}

test("with no email to send, a request to delete is saved and headquarters sees it and acts", async ({ page, browser }, info) => {
  const kim = `kim.${info.project.name}@lost.invalid`;
  const kiosk = await otherDevice(browser, page);
  await signIn(kiosk, `/booth/${booth}`);
  await emptyBooth(kiosk, booth);
  const kimLink = await visit(kiosk.request, { email: kim, name: "Kim", title: "Late Set", marketing: false });
  await emptyBooth(kiosk, booth);

  // The mail stand-in is on here, so the page is told no code can be sent, which is how the booth runs today.
  await page.route("**/api/lost/request", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const res = await route.fetch();
    await route.fulfill({ response: res, json: { ...(await res.json()), code_by_email: false } });
  });
  // A song link that does not open offers the way back, and promises no email.
  await page.route("**/s/*/info", (route) => route.fulfill({ status: 404, json: { ok: false, error: "not_found" } }));
  await page.goto(kimLink);
  await expect(page.getByRole("heading", { name: "SONG NOT FOUND" })).toBeVisible({ timeout: 15000 });
  await expect(page.getByRole("link", { name: "Lost your song?" })).toBeVisible({ timeout: 15000 });
  await expect(page.getByText("by email")).toHaveCount(0);
  await page.getByRole("link", { name: "Lost your song?" }).click();
  await expect(page.getByText("we cannot bring up your songs here")).toBeVisible({ timeout: 15000 });
  await expect(page.getByRole("button", { name: "Send my code" })).toHaveCount(0);
  await expect(page.getByText("We will send it a code")).toHaveCount(0);
  await phones(page, info, "lost-no-email");
  await page.getByRole("link", { name: "Delete my song and details" }).click();
  await expect(page.getByRole("heading", { name: "Delete your details" })).toBeVisible({ timeout: 15000 });
  await phones(page, info, "delete-ask");
  mails.length = 0;
  await page.getByLabel("The email you used at the booth").fill(kim);
  await page.getByRole("button", { name: "Ask us to delete it" }).click();
  await expect(page.getByRole("heading", { name: "Request saved" })).toBeVisible({ timeout: 15000 });
  await expect(page.getByText("Nothing is deleted yet.")).toBeVisible();
  await phones(page, info, "delete-saved");
  expect(mails).toEqual([]);

  const hq = await otherDevice(browser, page);
  await hqSignIn(hq);
  const ask = hq.locator("[data-ask]").filter({ hasText: kim });
  await expect(ask).toBeVisible({ timeout: 15000 });
  await phones(hq, info, "admin-delete-requests");
  await hq.goto("/admin#/");
  await expect(hq.locator("[data-delete-asks]")).toBeVisible({ timeout: 15000 });
  await phones(hq, info, "admin-home-delete-line");
  // Fresh it is not late; eight days on, by the headquarters device's clock, the same ask says so.
  await expect(hq.locator("[data-overdue]")).toHaveCount(0);
  await hq.clock.setFixedTime(new Date(Date.now() + 8 * 86400000));
  await hq.locator("[data-delete-asks] a").click();
  await expect(ask.locator("[data-overdue]")).toBeVisible({ timeout: 15000 });
  await ask.getByRole("button", { name: "Delete their details" }).click();
  await expect(hq.getByText("write to them first")).toBeVisible();
  await hq.getByLabel("Why, for the record").fill("TEST asked on the website");
  await phones(hq, info, "admin-delete-request-confirm");
  await hq.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(ask).toHaveCount(0, { timeout: 15000 });
});
