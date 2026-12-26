// The booth's iPad is shared (?here=1): a guest who walks away must not leave their name, email or door code for the next one.
import path from "node:path";
import { test, expect } from "@playwright/test";
import { emptyBooth, fillPay, noOverflow, signIn, typeCode } from "./steps.mjs";

const booth = "sample";
const door = new RegExp(`/booth/${booth}$`);

// One picture per phone width and colour, from the iPhone run, plus the iPad's own size.
const pictures = async (page, info, name) => {
  if (!process.env.BOOTH_PICTURES || info.project.name === "small-320") return;
  const was = page.viewportSize();
  const widths = info.project.name === "ipad" ? [was.width] : [320, 390];
  for (const width of widths) for (const colorScheme of ["light", "dark"]) {
    await page.setViewportSize({ width, height: was.height });
    await page.emulateMedia({ colorScheme });
    await noOverflow(page);
    await page.screenshot({ path: path.join(process.env.BOOTH_PICTURES, `idle-${name}-${width}-${colorScheme}.png`), fullPage: true, animations: "disabled" });
  }
  await page.setViewportSize(was);
  await page.emulateMedia({ colorScheme: "light" });
};

const payHere = async (page) => {
  await page.clock.install();
  await signIn(page, `/booth/${booth}`);
  await emptyBooth(page, booth);
  await page.locator("[data-action=pay-here]").click();
  await expect(page.getByLabel("First name")).toBeVisible();
};

test("the booth iPad forgets a half-filled form a minute after the last touch", async ({ page }) => {
  await payHere(page);
  await page.getByLabel("First name").fill("Dee");
  await page.clock.fastForward(40_000);
  await page.getByLabel("Email").fill("dee@example.invalid"); // still here: the minute starts again
  await page.clock.fastForward(40_000);
  await expect(page.getByLabel("First name")).toHaveValue("Dee");
  await page.clock.fastForward(20_000);
  await expect(page).toHaveURL(door);
  await page.locator("[data-action=pay-here]").click();
  await expect(page.getByLabel("First name")).toHaveValue("");
  await expect(page.getByLabel("Email")).toHaveValue("");
});

const panel = (page, name) => page.getByRole("dialog", { name });

test("the booth iPad reads the Terms, Refunds and Privacy on the same page, and waits while they are open", async ({ page, context }, info) => {
  await payHere(page);
  await page.getByLabel("First name").fill("Dee");
  let tabs = 0;
  context.on("page", () => { tabs += 1; });
  const at = page.url();
  // Once an owner saves a contact email the pages carry a mail link, which would open the Mail app over the booth.
  await page.route("**/terms", async (route) => {
    const real = await route.fetch();
    await route.fulfill({ response: real, body: (await real.text()).replace(/<p data-contact>.*?<\/p>/, '<p data-contact>Questions: <a href="mailto:help@booth.invalid">help@booth.invalid</a></p>') });
  });
  for (const [link, heading] of [["Terms", /Terms/], ["Refunds", /Refund/], ["Privacy", /Privacy/]]) {
    await page.locator("[data-policies]").getByRole("link", { name: link }).click();
    await expect(panel(page, link).getByRole("heading", { name: heading })).toBeVisible();
    if (link === "Terms") await expect(panel(page, link)).toContainText("Questions: help@booth.invalid");
    await expect(panel(page, link).getByRole("link")).toHaveCount(0);
    await expect(panel(page, link).getByRole("button", { name: "Close" })).toBeInViewport();
    if (link === "Terms") await pictures(page, info, "terms-panel");
    await panel(page, link).getByRole("button", { name: "Close" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
  expect(tabs).toBe(0);
  expect(page.url()).toBe(at);
  await page.locator("[data-policies]").getByRole("link", { name: "Terms" }).click();
  await page.clock.fastForward(100_000); // past the minute: still reading, and nothing asks
  await expect(panel(page, "Terms")).toBeVisible();
  await expect(asked(page)).toHaveCount(0);
  await panel(page, "Terms").getByRole("button", { name: "Close" }).click();
  await page.clock.fastForward(40_000);
  await expect(page.getByLabel("First name")).toHaveValue("Dee");
  await page.clock.fastForward(6_000); // closing started the usual wait again
  await expect(asked(page)).toBeVisible();
  await page.getByRole("button", { name: "Yes, keep going" }).click();
  // Left open and walked away from: it closes by itself, asks, and clears.
  await page.locator("[data-policies]").getByRole("link", { name: "Terms" }).click();
  await page.clock.fastForward(301_000);
  await expect(panel(page, "Terms")).toHaveCount(0);
  await page.clock.fastForward(46_000);
  await expect(asked(page)).toBeVisible();
  await page.clock.fastForward(16_000);
  await expect(page).toHaveURL(door);
});

test("a panel that cannot load says so, and Close still works", async ({ page }) => {
  await payHere(page);
  await page.route("**/terms", (route) => route.abort());
  await page.locator("[data-policies]").getByRole("link", { name: "Terms" }).click();
  await expect(panel(page, "Terms").getByRole("alert")).toHaveText("This did not open. Tap Close and try again.");
  await panel(page, "Terms").getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("a guest's own phone still opens the Terms in a new tab", async ({ page }) => {
  await payHere(page);
  const own = new URL(page.url());
  own.searchParams.delete("here"); // the same pay page, reached without the booth's iPad
  await page.goto(own.href);
  await expect(page.getByLabel("First name")).toBeVisible();
  const tab = page.waitForEvent("popup");
  await page.locator("[data-policies]").getByRole("link", { name: "Terms" }).click();
  await expect(await tab).toHaveURL(/\/terms$/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

const asked = (page) => page.getByRole("alertdialog", { name: "Still there?" });

test("the booth iPad asks before it forgets, and a tap keeps everything", async ({ page }, info) => {
  await payHere(page);
  await page.getByLabel("First name").fill("Dee");
  await page.clock.fastForward(40_000);
  await expect(asked(page)).toHaveCount(0);
  await page.clock.fastForward(6_000);
  await expect(asked(page)).toContainText("This screen clears in 15 seconds.");
  await pictures(page, info, "still-there");
  await page.getByRole("button", { name: "Yes, keep going" }).click();
  await expect(asked(page)).toHaveCount(0);
  await page.clock.fastForward(40_000); // 86 seconds since the name was typed: only the tap can have kept it
  await expect(page.getByLabel("First name")).toHaveValue("Dee");
  await expect(asked(page)).toHaveCount(0);
  await page.clock.fastForward(6_000);
  await expect(asked(page)).toBeVisible();
  // A tap anywhere counts, and it does not press whatever is under the prompt.
  let sent = 0;
  page.on("request", (r) => { if (r.url().endsWith("/api/checkout/pay")) sent += 1; });
  const submit = page.locator(".pay-form button[type=submit]");
  await submit.evaluate((el) => el.scrollIntoView({ block: "end" })); // on a phone it starts below the fold, where no tap can land
  const under = await submit.boundingBox();
  const tapY = under.y + under.height / 2;
  expect(tapY).toBeLessThan(page.viewportSize().height);
  await page.mouse.click(under.x + under.width / 2, tapY);
  await expect(asked(page)).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(sent).toBe(0);
  await page.clock.fastForward(46_000);
  await expect(asked(page)).toBeVisible();
  await page.clock.fastForward(16_000); // asked and not answered
  await expect(page).toHaveURL(door);
});

test("the booth iPad asks on the code screen too, 15 seconds before its two minutes", async ({ page }) => {
  await payHere(page);
  await fillPay(page, { name: "Dee", promo: "FREETEST" });
  await page.getByRole("button", { name: "Get my code, free" }).click();
  await expect(page.locator("[data-code]")).toHaveText(/^\d{4}$/);
  const code = (await page.locator("[data-code]").textContent()).trim();
  await page.clock.fastForward(100_000);
  await expect(asked(page)).toHaveCount(0);
  await page.clock.fastForward(6_000);
  await expect(asked(page)).toBeVisible();
  // A screen reader presses the button with no touch and no key, so the button itself has to start the clock again.
  await page.getByRole("button", { name: "Yes, keep going" }).dispatchEvent("click");
  await expect(asked(page)).toHaveCount(0);
  await page.clock.fastForward(40_000); // 146 seconds in all, past the two minutes
  await expect(page.locator("[data-code]")).toHaveText(code);
  // Give the place back, so the tests after this one find the booth free.
  await page.getByRole("button", { name: "Enter the booth" }).click();
  await expect(page.getByRole("heading", { name: "WELCOME, DEE" })).toBeVisible({ timeout: 15000 });
  await page.locator("[data-action=leave]").click();
  await expect(page.locator("[data-action=code]")).toBeVisible({ timeout: 15000 });
});

test("the booth iPad leaves the card screen a minute after the last touch", async ({ page }) => {
  await payHere(page);
  await fillPay(page, { name: "Dee" });
  const paying = page.waitForRequest((r) => r.url().endsWith("/api/checkout/pay"));
  await page.getByRole("button", { name: "Pay $1.00" }).click();
  await expect(page.getByRole("heading", { name: "SIMULATED PAYMENT" })).toBeVisible();
  const held = (await paying).postDataJSON().checkout;
  await page.clock.fastForward(61_000);
  await expect(page).toHaveURL(door);
  expect((await page.request.post("/api/checkout/open", { data: { booth, release: held } })).ok()).toBeTruthy(); // the walked-away place is given back for the tests after this one
});

test("the booth iPad shows a code for two minutes after the last touch, even while the line moves, and the code still opens the door", async ({ page }, info) => {
  let busier = false;
  await page.route("**/api/checkout/status*", async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    if (busier && json.code) Object.assign(json.code, { busy: true, people_ahead: 3, wait_minutes: 15 });
    await route.fulfill({ response, json });
  });
  await payHere(page);
  await fillPay(page, { name: "Dee", promo: "FREETEST" });
  await page.getByRole("button", { name: "Get my code, free" }).click();
  await expect(page.locator("[data-code]")).toHaveText(/^\d{4}$/);
  const code = (await page.locator("[data-code]").textContent()).trim();
  await expect(page.locator("[data-keep-code]")).toContainText("2 minutes");
  await pictures(page, info, "code");
  // All four digits on one line, on a phone too (they broke after the third at 320 and 390). 0000 is the widest code.
  const size = page.viewportSize();
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: size.height });
    const box = await page.locator("[data-code]").evaluate(async (el) => {
      await document.fonts.ready;
      const was = el.textContent;
      el.textContent = "0000";
      const out = { lines: el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).fontSize), over: el.scrollWidth - el.clientWidth };
      el.textContent = was;
      return out;
    });
    expect(box.lines, `lines at ${width}px`).toBeLessThan(1.5);
    expect(box.over, `pixels past the edge at ${width}px`).toBeLessThanOrEqual(0);
  }
  await page.setViewportSize(size);
  await page.clock.fastForward(90_000);
  await expect(page.locator("[data-code]")).toHaveText(code);
  busier = true; // somebody else's turn changes what the screen says, which is not a touch
  await expect(page.getByText("3 people are ahead of you")).toBeVisible({ timeout: 15000 });
  await page.clock.fastForward(31_000);
  await expect(page).toHaveURL(door);
  await expect(page.getByText(code, { exact: true })).toHaveCount(0);
  await page.locator("[data-action=code]").click();
  await typeCode(page, code);
  await expect(page.getByRole("heading", { name: "WELCOME, DEE" })).toBeVisible({ timeout: 15000 });
  await page.locator("[data-action=leave]").click();
  await expect(page.locator("[data-action=code]")).toBeVisible({ timeout: 15000 });
});

test("a guest's own phone keeps what they typed however long they take", async ({ page }) => {
  await page.clock.install();
  await signIn(page, `/pay/${booth}`);
  await page.getByLabel("First name").fill("Dee");
  await page.clock.fastForward(46_000);
  await expect(asked(page)).toHaveCount(0); // nothing to ask on a phone
  await page.clock.fastForward(600_000);
  await expect(page.getByLabel("First name")).toHaveValue("Dee");
  await expect(page).toHaveURL(new RegExp(`/pay/${booth}$`));
});

test("a pay page the iPad brings back from memory goes to the door", async ({ page }) => {
  await payHere(page);
  await page.getByLabel("First name").fill("Dee");
  await page.evaluate(() => dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
  await expect(page).toHaveURL(door);
});

test("with no internet the iPad still wipes the form, and goes to the door when the internet is back", async ({ page, context }, info) => {
  await payHere(page);
  await page.getByLabel("First name").fill("Dee");
  await context.setOffline(true);
  await page.clock.fastForward(61_000);
  await expect(page.getByRole("link", { name: "Back to the door" })).toBeVisible();
  await expect(asked(page)).toHaveCount(0); // the wiped screen is not left behind a question
  await expect(page.getByLabel("First name")).toHaveCount(0);
  await pictures(page, info, "offline");
  await context.setOffline(false);
  await expect(page).toHaveURL(door, { timeout: 15000 });
});
