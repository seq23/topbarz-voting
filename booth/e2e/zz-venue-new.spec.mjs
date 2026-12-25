// The screens this round added, walked the way a bar manager and a guest reach them: specials, a bar's code, the closed bar, the
// look, a beat sent and approved, a featured song, a disqualified entry, the prize, earlier contests and the wait in line. Every
// screen must fit a 320 and a 390 px phone, light and dark. Set BOOTH_PICTURES to a folder to keep a picture of each.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { SHORT_TAKES } from "./short-takes.mjs";
import { emptyBooth, noOverflow, signIn, GATE } from "./steps.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const OWNER = { email: "venue-owner@booth.invalid", password: "local-bar-not-a-secret" };
const HQ = { email: "hq-owner@booth.invalid", password: "local-hq-not-a-secret" };
const booth = "sample";
const PHONES = [{ width: 320, height: 640 }, { width: 390, height: 844 }];

const run = (...args) => {
  const r = spawnSync(args[0], args.slice(1), { cwd: ROOT, encoding: "utf8", env: { ...process.env, BOOTH_HQ_OWNER_PASSWORD: HQ.password, BOOTH_VENUE_OWNER_PASSWORD: OWNER.password } });
  if (r.status !== 0) throw new Error(`setup failed: ${args.join(" ")}\n${r.stderr}`);
};
// The seed puts the real timings back, so the short ones are set again after it.
test.beforeAll(() => { run("node", "scripts/seed.mjs", "--target", "local"); run("npx", ...SHORT_TAKES); });
// A failure halfway must not leave the bar closed or someone inside for the journeys that run after this one.
test.afterEach(async ({ page }) => {
  await page.request.post("/api/venue/hours", { data: { hours: [] } }).catch(() => {});
  await emptyBooth(page, booth).catch(() => {});
});

// One picture per screen on the tablet; on the phone, the same element at both widths in both schemes, never sideways.
async function shot(page, info, name, target) {
  const keep = async (file) => {
    if (process.env.BOOTH_PICTURES) await target.screenshot({ path: path.join(process.env.BOOTH_PICTURES, `${file}.png`), animations: "disabled" });
  };
  await expect(target).toBeVisible();
  if (info.project.name !== "iphone") {
    await noOverflow(page);
    return keep(`tablet-${name}`);
  }
  const was = page.viewportSize();
  for (const size of PHONES) for (const colorScheme of ["light", "dark"]) {
    await page.setViewportSize(size);
    await page.emulateMedia({ colorScheme });
    await noOverflow(page);
    await keep(`phone-${size.width}-${colorScheme}-${name}`);
  }
  await page.setViewportSize(was);
  await page.emulateMedia({ colorScheme: null });
}

const call = async (api, method, url, options) => {
  const res = await api[method](url, options);
  expect(res.ok(), `${url} ${res.status()} ${await res.text()}`).toBe(true);
  return res.json();
};
const post = (api, url, data) => call(api, "post", url, { data });

const silence = (seconds = 1, rate = 8000) => {
  const data = seconds * rate * 2, out = Buffer.alloc(44 + data);
  out.write("RIFF", 0); out.writeUInt32LE(36 + data, 4); out.write("WAVEfmt ", 8); out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22); out.writeUInt32LE(rate, 24); out.writeUInt32LE(rate * 2, 28);
  out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34); out.write("data", 36); out.writeUInt32LE(data, 40);
  return out;
};
// Enough real MPEG frames for the server to take it as an MP3; the frames are silent.
const mp3 = (frames = 8) => {
  const out = Buffer.alloc(frames * 417);
  for (let i = 0; i < frames; i++) out.set([0xff, 0xfb, 0x90, 0x00], i * 417);
  return out;
};

// Pay with the test code, unlock the door and go inside, through the booth's own routes. The caller decides when to come out.
async function goInside(api, name, email) {
  await api.post("/api/session/finish", { data: { booth } });
  const { checkout } = await post(api, "/api/checkout/open", { booth });
  await post(api, "/api/checkout/promo", { checkout: checkout.id, code: "FREETEST" });
  await post(api, "/api/checkout/pay", { checkout: checkout.id, name, email, consents: { recording_terms: true, age_21: true, marketing: false } });
  const { code } = await call(api, "get", `/api/checkout/status?checkout=${checkout.id}`);
  await post(api, "/api/door/unlock", { booth, code: code.value });
  return (await post(api, "/api/session/start", { booth })).session;
}

async function singAndEnter(api, contest, name, title) {
  const session = await goInside(api, name, `test-${name.toLowerCase()}@booth.invalid`);
  const { beats } = await call(api, "get", `/api/session/current?booth=${booth}`);
  const { take } = await post(api, "/api/session/takes/start", { session, beat_id: beats[0].id });
  for (const part of ["vocal", "mix"]) await call(api, "put", `/api/session/takes/upload?session=${session}&take=${take}&part=${part}`, { data: silence(), headers: { "content-type": "audio/wav" } });
  await post(api, "/api/session/song", { session, take, title });
  const { entry } = await post(api, "/api/contest/enter", { session, contest, public_ok: true });
  await post(api, "/api/session/finish", { booth, session });
  return entry;
}

async function openBar(page) {
  await page.goto("/login?next=/venue");
  await page.getByLabel("Booth password").fill(GATE);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Email").fill(OWNER.email);
  await page.getByLabel("Password", { exact: true }).fill(OWNER.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/venue$/);
  // The bar's iPad is on. A booth that was closed or went silent (as an earlier journey leaves it) takes no payment.
  const ipad = await page.context().newPage();
  await Promise.all([ipad.waitForResponse((r) => r.url().endsWith("/api/device/heartbeat") && r.ok()), ipad.goto(`/booth/${booth}?screen=door`)]);
}

const live = async (page) => (await page.request.get("/api/venue/live")).json();
const newContest = async (page, name) => {
  const running = (await live(page)).contest;
  if (running?.status === "live") await page.request.post("/api/venue/contest", { data: { end: running.id } });
  const ends = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 16);
  return (await post(page.request, "/api/venue/contest", { name, prompt: "Make a love song for February", prize: "Dinner for two", ends })).id;
};

test.beforeEach(({}, info) => { test.skip(info.project.name === "small-320", "The iphone project pictures 320 px itself."); });

test("the bar sets a special and a code, and a guest meets a closed bar and a line", async ({ page }, info) => {
  test.setTimeout(150_000);
  await openBar(page);
  const now = await live(page);
  const price = now.venue.min_price_cents;
  const mine = now.booths.find((b) => b.slug === booth);
  const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);

  // Tonight's special, set the way the bar sets it: the form on its booth's card.
  const card = page.locator("[data-prices] .card").filter({ has: page.locator(`[data-price-now="${booth}"]`) });
  await card.getByText("Schedule a special for set dates").click();
  const special = card.locator("details", { hasText: "Schedule a special for set dates" });
  const label = `Friday ${info.project.name}`;
  await special.getByLabel("Name").fill(label);
  await special.getByLabel("Starts, in your bar's time").fill(`${day(-1)}T00:00`);
  await special.getByLabel("Ends, in your bar's time").fill(`${day(2)}T23:00`);
  await special.getByLabel("Price in dollars").fill((price / 100).toFixed(2));
  await special.getByRole("button", { name: "Save special" }).click();
  await expect(card.locator(`[data-specials="${booth}"]`)).toContainText(label);
  await card.getByText("Schedule a happy hour").click();
  await shot(page, info, "specials", card);
  await card.getByRole("button", { name: `Stop ${label}` }).click();
  await expect(card.locator(`[data-specials="${booth}"]`)).not.toContainText(label);
  expect((await live(page)).booths.find((b) => b.slug === booth).price_cents).toBe(mine.price_cents);

  const codes = page.locator("[data-codes]");
  const code = `TEST-${info.project.name.toUpperCase()}`;
  await codes.getByLabel("Code", { exact: true }).fill(code);
  await codes.getByLabel("Price in dollars with this code").fill((price / 100).toFixed(2));
  await codes.getByLabel("How many times it can be used (empty for no limit)").fill("2");
  await codes.getByRole("button", { name: "Save code" }).click();
  await expect(codes.locator("[data-code-list]")).toContainText(code);
  await shot(page, info, "bar-code", codes);
  await codes.getByRole("button", { name: `Stop code ${code}` }).click();

  await shot(page, info, "bar-look", page.locator("[data-look]"));

  // Closed: the only opening hours are on another day.
  const weekday = (new Date().getDay() + 3) % 7;
  await post(page.request, "/api/venue/hours", { hours: [{ weekday, open: "12:00", close: "13:00" }] });
  await page.goto(`/pay/${booth}`);
  await expect(page.getByText("The booth is closed right now")).toBeVisible();
  await shot(page, info, "closed-bar", page.locator("body"));
  await post(page.request, "/api/venue/hours", { hours: [] });

  // Someone is inside, so the next guest is told how long, before paying. Earlier journeys on this booth may have left paid codes
  // still waiting, so the count is read first: one more person inside is exactly one more ahead.
  await post(page.request, "/api/session/finish", { booth });
  const waiting = (await post(page.request, "/api/checkout/open", { booth })).people_ahead;
  const session = await goInside(page.request, "Test Inside", "test-inside@booth.invalid");
  await page.goto(`/pay/${booth}`);
  const ahead = waiting + 1;
  await expect(page.locator("p.notice", { hasText: "ahead of you" })).toHaveText(new RegExp(`^${ahead} ${ahead === 1 ? "person is" : "people are"} ahead of you: about \\d+ minutes\\. Your code waits for your turn\\.$`));
  await shot(page, info, "waiting-in-line", page.locator("body"));
  await post(page.request, "/api/session/finish", { booth, session });
});

test("a bar sends a beat, it waits, and Top Barz approves it", async ({ page, browser }, info) => {
  test.setTimeout(150_000);
  await openBar(page);
  const beats = page.locator("[data-beats]");
  const name = `TEST beat ${info.project.name}`;
  await beats.getByLabel("Name of the beat").fill(name);
  await beats.getByLabel("The MP3 file (under 15 MB)").setInputFiles({ name: "test.mp3", mimeType: "audio/mpeg", buffer: mp3() });
  await beats.locator('input[name="agreed"]').check();
  await beats.getByRole("button", { name: "Send to Top Barz" }).click();
  const mine = beats.locator("[data-beat]", { hasText: name });
  await expect(mine).toHaveAttribute("data-status", "waiting");
  await shot(page, info, "beat-upload", beats);

  const hq = await browser.newContext({ viewport: page.viewportSize() });
  const hqPage = await hq.newPage();
  await signIn(hqPage, "/admin");
  await hqPage.getByLabel("Email").fill(HQ.email);
  await hqPage.getByLabel("Password", { exact: true }).fill(HQ.password);
  await hqPage.getByRole("button", { name: "Sign in" }).click();
  await expect(hqPage.locator("[data-booths]")).toBeVisible({ timeout: 15000 });
  await hqPage.goto("/admin#/beats");
  const row = hqPage.locator("[data-beat]", { hasText: name });
  await expect(row).toHaveAttribute("data-status", "waiting");
  await shot(hqPage, info, "hq-beat-approval", row);
  await row.getByRole("button", { name: "Approve" }).click();
  await expect(row).toHaveAttribute("data-status", "approved");
  // Leave the booth's beats as the other journeys expect them.
  await post(hqPage.request, "/api/admin/beat", { beat_id: await row.getAttribute("data-beat"), action: "take_down", reason: "TEST: end of the journey" });
  await hq.close();
});

test("a song is featured, an entry is disqualified, the prize is marked and the old contest stays", async ({ page, browser }, info) => {
  test.setTimeout(150_000);
  await openBar(page);
  const contest = await newContest(page, `TEST night ${info.project.name}`);
  const first = await singAndEnter(page.request, contest, "Ava", "TEST first song");
  const second = await singAndEnter(page.request, contest, "Bo", "TEST second song");
  for (const [entry, voter] of [[first, "Jo"], [first, "Kim"], [second, "Lee"]]) {
    await page.context().clearCookies({ name: "tbzb_voter" });
    await post(page.request, "/api/contest/vote", { contest, entry, name: voter, email: `test-${voter.toLowerCase()}@voter.invalid` });
  }

  await page.reload();
  const bar = page.locator("[data-contest]");
  await bar.locator(`[data-feature="${first}"]`).click();
  await expect(bar.locator("[data-featured-line]").first()).toContainText("TEST first song");
  await shot(page, info, "featured-bar", bar);

  const shown = (await (await page.request.get("/api/venue/contest")).json()).contest;
  const phone = await browser.newContext({ viewport: page.viewportSize() });
  const voter = await phone.newPage();
  await voter.goto(shown.vote_url.replace(/^https?:\/\/[^/]+/, new URL(page.url()).origin));
  await expect(voter.getByText("Featured at this bar")).toBeVisible();
  await shot(voter, info, "featured-guest", voter.locator("body"));
  await phone.close();

  await bar.locator(`[data-disqualify="${second}"]`).click();
  await bar.getByLabel(/Why is TEST second song out/).fill("TEST: used a copied verse");
  await shot(page, info, "disqualify", bar);
  await bar.getByRole("button", { name: "Take it out of the contest" }).click();
  await expect(bar.locator("[data-out]")).toContainText("TEST: used a copied verse");

  await post(page.request, "/api/venue/contest", { end: contest });
  await page.reload();
  // Older contests on this bar may still wait for their winner too, so every button is taken from this one's card.
  const mine = bar.locator("[data-contest-live]");
  await expect(mine.getByRole("heading", { level: 3 })).toContainText(`TEST night ${info.project.name}`);
  await mine.locator("[data-confirm-winner]").click();
  await mine.locator('[data-prize="handed_over"]').click();
  await expect(mine.locator("[data-prize-line]")).toContainText("Handed over");
  await expect(bar).not.toContainText("@");
  await shot(page, info, "prize", bar);

  const next = await newContest(page, `TEST next ${info.project.name}`);
  await page.reload();
  await expect(bar.getByRole("heading", { name: "Earlier contests" })).toBeVisible();
  await shot(page, info, "earlier-contests", bar.locator("[data-contest-before]"));
  await post(page.request, "/api/venue/contest", { end: next });
  await post(page.request, "/api/venue/contest", { feature: null });
});
