// Looking after customers: lost-song help, delete my details, and the two customer lists.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { send, setCookieValue } from "./helpers.mjs";
import { age, count, customer, sharedEnv } from "./journey.mjs";
import { team } from "./admin-kit.mjs";

const MARCUS = "marcus@example.com";
const DEE = "dee@example.com";
let ctx, env, me, mail, mails;
test.before(async () => { ctx = await sharedEnv(); });
test.after(async () => { await ctx.dispose(); });
test.beforeEach(async () => {
  mails = [];
  mail = http.createServer((req, res) => { let b = ""; req.on("data", (d) => { b += d; }); req.on("end", () => { mails.push(JSON.parse(b)); res.writeHead(200); res.end("{}"); }); });
  await new Promise((r) => mail.listen(0, "127.0.0.1", r));
  env = await ctx.fresh({ RESEND_API_KEY: "k", BOOTH_EMAIL_FROM: "booth@example.com", BOOTH_EMAIL_ALLOW: "@example.com", BOOTH_RESEND_ENDPOINT: `http://127.0.0.1:${mail.address().port}` });
  me = await customer(env);
});
test.afterEach(() => { mail.close(); });

// A visit all the way to a kept, private song, then out of the booth.
async function visit(email = MARCUS, { marketing = false, title = "Last Call", leave = true } = {}) {
  const s = await me.enter({ email, name: email.split("@")[0], consents: { recording_terms: true, age_21: true, marketing } });
  const { take } = (await me.take(s)).body;
  await me.upload(s, take, "vocal");
  await me.upload(s, take, "mix");
  const song = (await me.post("/api/session/song", { session: s.session, take, title })).body.song;
  if (leave) await me.leave(s.session);
  return { ...s, take, song };
}

const call = (path, { body, cookie, method = body === undefined ? "GET" : "POST", ip } = {}) =>
  send(env, { method, path, body, ip, cookies: cookie ? { booth_me: cookie } : {} });
const askCode = (email, ip) => call("/api/lost/code", { body: { email }, ip });
const codeIn = (m) => m.text.match(/code is (\d{6})/)[1];
async function signIn(email) {
  mails.length = 0;
  await askCode(email);
  const res = await call("/api/lost/verify", { body: { email, code: codeIn(mails[0]) } });
  assert.equal(res.status, 200, res.text);
  return setCookieValue(res, "booth_me");
}
// The private link as a phone opens it: the pass in the address becomes a cookie, then the song page and its audio answer.
async function openLink(link) {
  const url = new URL(link);
  const first = await send(env, { path: url.pathname + url.search });
  const booth_pass = first.headers.get("set-cookie")?.match(/booth_pass=([^;]+)/)?.[1];
  const get = async (tail = "") => (await send(env, { path: `${url.pathname}${tail}`, cookies: { booth_pass } })).status;
  return { first: first.status, page: () => get(), audio: () => get("/audio") };
}
const emailsLeft = (email) => count(env, "orders", "lower(customer_email) = ?1", email);
const files = async (session) => (await env.MEDIA.list({ prefix: `live/${session}/` })).objects.length;

test("a code request answers the same for a stranger's address, and only an address with a visit gets mail", async () => {
  await visit();
  mails.length = 0;
  const known = await askCode(MARCUS);
  const unknown = await askCode("nobody@example.com");
  assert.equal(known.status, 200);
  assert.deepEqual([unknown.status, unknown.body], [known.status, known.body]);
  assert.equal(mails.length, 1);
  assert.ok(JSON.stringify(mails[0].to).includes(MARCUS));
});

test("a code opens only that address's songs, once; a wrong, forged or missing sign-in sees nothing", async () => {
  await visit(MARCUS, { title: "Mine" });
  await visit(DEE, { title: "Hers" });
  mails.length = 0;
  await askCode(DEE);
  const code = codeIn(mails[0]);
  assert.equal((await call("/api/lost/verify", { body: { email: DEE, code: code === "000000" ? "000001" : "000000" } })).status, 400);
  assert.equal((await call("/api/lost/verify", { body: { email: MARCUS, code } })).status, 400, "another address's code");
  const ok = await call("/api/lost/verify", { body: { email: DEE, code } });
  assert.equal(ok.status, 200);
  assert.equal((await call("/api/lost/verify", { body: { email: DEE, code } })).status, 400, "a code works once");
  const cookie = setCookieValue(ok, "booth_me");
  const mine = (await call("/api/lost/songs", { cookie })).body;
  assert.deepEqual([mine.email, mine.songs.map((s) => s.title)], [DEE, ["Hers"]]);
  const link = await openLink(mine.songs[0].url);
  assert.deepEqual([link.first, await link.page(), await link.audio()], [302, 200, 200], "the link plays with no password");
  assert.equal((await call("/api/lost/songs")).status, 401);
  assert.equal((await call("/api/lost/songs", { cookie: cookie.slice(0, -2) + (cookie.endsWith("aa") ? "bb" : "aa") })).status, 401);
  assert.equal((await call("/api/lost/erase", { body: { confirm: "delete" } })).status, 401);
  assert.equal(await emailsLeft(DEE), 1);
});

test("five wrong tries spend a code, and it stops working when its minutes are up", async () => {
  await visit();
  mails.length = 0;
  await askCode(MARCUS);
  const code = codeIn(mails[0]);
  const wrong = code === "111111" ? "222222" : "111111";
  for (let i = 0; i < 5; i++) await call("/api/lost/verify", { body: { email: MARCUS, code: wrong } });
  assert.equal((await call("/api/lost/verify", { body: { email: MARCUS, code } })).status, 400, "tries are gone");
  mails.length = 0;
  await askCode(MARCUS);
  await age(env, "lost_codes", ["created_at", "expires_at"], 16 * 60);
  assert.equal((await call("/api/lost/verify", { body: { email: MARCUS, code: codeIn(mails[0]) } })).status, 400, "expired");
});

test("codes are limited per address and per network", async () => {
  for (let i = 0; i < 3; i++) assert.equal((await askCode("a@example.com", `203.0.113.${i}`)).status, 200);
  assert.equal((await askCode("a@example.com", "203.0.113.9")).status, 429, "fourth code for one address in an hour");
  let last;
  for (let i = 0; i < 11; i++) last = await askCode(`p${i}@example.com`, "192.0.2.1");
  assert.equal(last.status, 429, "eleventh code from one network in an hour");
});

test("with no working mail the page says so for every address and keeps no code", async () => {
  await visit();
  env = { ...env, RESEND_API_KEY: "" };
  for (const email of [MARCUS, "nobody@example.com"]) assert.equal((await askCode(email)).status, 503, email);
  assert.equal(await count(env, "lost_codes"), 0);
});

test("a paid session that is not used yet is not deleted, and the person is told why", async () => {
  await me.buy({ email: MARCUS });
  const cookie = await signIn(MARCUS);
  const shown = (await call("/api/lost/songs", { cookie })).body;
  assert.match(shown.holds[0], /paid for and not used/);
  const res = await call("/api/lost/erase", { body: { confirm: "delete" }, cookie });
  assert.equal(res.status, 409);
  assert.equal(await emailsLeft(MARCUS), 1);
});

test("delete removes that person's songs, files, name and email, keeps the money rows, and touches nobody else", async () => {
  const mine = await visit(MARCUS);
  const hers = await visit(DEE, { title: "Hers" });
  const before = await env.DB.prepare("SELECT price_cents, fee_cents, venue_cents, platform_cents, created_at FROM orders WHERE lower(customer_email) = ?1").bind(MARCUS).first();
  const orderId = (await env.DB.prepare("SELECT id FROM orders WHERE lower(customer_email) = ?1").bind(MARCUS).first()).id;
  // The mark of the phone each of them booked from (the pay page stores a hash of its cookie).
  await env.DB.prepare("UPDATE checkouts SET device = 'phone-of-' || lower(customer_email)").run();
  const cookie = await signIn(MARCUS);
  const link = await openLink((await call("/api/lost/songs", { cookie })).body.songs[0].url);
  assert.equal(await link.audio(), 200);
  assert.ok(await files(mine.session) > 0);
  assert.equal((await call("/api/lost/erase", { body: {}, cookie })).status, 400, "no confirmation, no delete");
  const res = await call("/api/lost/erase", { body: { confirm: "delete" }, cookie });
  assert.equal(res.status, 200, res.text);
  assert.equal(setCookieValue(res, "booth_me"), "", "the phone forgets");
  const order = await env.DB.prepare("SELECT * FROM orders WHERE id = ?1").bind(orderId).first();
  assert.deepEqual([order.customer_name, order.customer_email], [null, null]);
  assert.ok(order.erased_at);
  assert.deepEqual({ price_cents: order.price_cents, fee_cents: order.fee_cents, venue_cents: order.venue_cents, platform_cents: order.platform_cents, created_at: order.created_at }, before);
  assert.equal(await files(mine.session), 0);
  assert.deepEqual([await link.page(), await link.audio()], [404, 404], "the old link is dead, even on a phone that had it open");
  assert.equal(await count(env, "checkouts", "lower(customer_email) = ?1", MARCUS), 0);
  assert.equal(await count(env, "checkouts", "device = 'phone-of-' || ?1", MARCUS.toLowerCase()), 0, "the mark of their phone goes too");
  assert.ok((await count(env, "checkouts", "device = 'phone-of-' || ?1", DEE.toLowerCase())) > 0, "another person's stays");
  assert.equal(await count(env, "erase_jobs", "email = ?1", MARCUS), 0, "no address is left in the request either");
  assert.equal(await emailsLeft(DEE), 1);
  assert.ok(await files(hers.session) > 0);
  assert.equal(await count(env, "songs", "session_id = ?1 AND deleted_at IS NULL", hers.session), 1);
  const again = await call("/api/lost/erase", { body: { confirm: "delete" }, cookie: await signInAfter(MARCUS) });
  assert.match(again.body.message, /nothing left/);
});

// The cookie from before the delete still proves the address until it ends; pressing again must be harmless.
async function signInAfter(email) {
  const { makeMeCookieValue } = await import("../functions/_lib/core/auth.js");
  return makeMeCookieValue(env, email);
}

test("a delete that fails part way says it is not finished, shows at headquarters, and the clock finishes it", async () => {
  const mine = await visit();
  const cookie = await signIn(MARCUS);
  const media = env.MEDIA;
  env = { ...env, MEDIA: { list: async () => { throw new Error("R2 is down"); }, get: media.get.bind(media), put: media.put.bind(media), delete: media.delete.bind(media), head: media.head.bind(media) } };
  const res = await call("/api/lost/erase", { body: { confirm: "delete" }, cookie });
  assert.equal(res.status, 503);
  assert.equal(res.body.error, "not_finished");
  assert.equal(await emailsLeft(MARCUS), 1, "the address stays so the job can be picked up");
  assert.equal((await call("/api/lost/songs", { cookie })).body.pending, true);
  const { owner } = await team(env);
  assert.deepEqual((await owner.get("/api/admin/customers")).body.unfinished.map((u) => u.email), [MARCUS]);
  const token = "test-clock-token-0123456789abcdef";
  env.BOOTH_CLOCK_TOKEN = token;
  const tick = async () => (await send(env, { method: "POST", path: "/api/clock/tick", headers: { authorization: `Bearer ${token}` } })).body.failed;
  assert.ok((await tick()).includes("delete requests"), "still down, and the clock says so");
  env = { ...env, MEDIA: media };
  assert.ok(!(await tick()).includes("delete requests"));
  assert.equal(await emailsLeft(MARCUS), 0);
  assert.equal(await files(mine.session), 0);
});

test("an erased session takes no more recordings", async () => {
  const s = await visit(MARCUS, { leave: false });
  await env.DB.prepare("UPDATE access_codes SET state = 'used'").run();
  const cookie = await signIn(MARCUS);
  assert.equal((await call("/api/lost/erase", { body: { confirm: "delete" }, cookie })).status, 200);
  const res = await me.upload(s, s.take, "mix");
  assert.ok(res.status >= 400, `upload after delete answered ${res.status}`);
  assert.equal(await files(s.session), 0);
});

test("headquarters: everyone reads, owner and support delete with a reason, only an owner exports those who ticked offers", async () => {
  await visit(MARCUS, { marketing: true });
  await visit(DEE);
  const { owner, support, viewer, bar } = await team(env);
  for (const who of [owner, support, viewer]) assert.equal((await who.get("/api/admin/customers")).body.rows.length, 2);
  const seen = await viewer.get("/api/admin/customers");
  assert.ok(!JSON.stringify(seen.body).includes("@"), "a look-only account gets no address");
  assert.ok((await support.get("/api/admin/customers")).body.rows.some((p) => p.email === DEE));
  assert.ok((await bar.get("/api/admin/customers")).status >= 401, "a bar account is not headquarters");
  assert.equal((await viewer.post("/api/admin/customers", { action: "export" })).status, 403);
  assert.equal((await support.post("/api/admin/customers", { action: "export" })).status, 403);
  assert.equal((await viewer.post("/api/admin/customers", { action: "erase", email: DEE, reason: "asked" })).status, 403);
  const before = await count(env, "audit_log"); // the record is never emptied between tests
  const list = (await owner.post("/api/admin/customers", { action: "export" })).body.rows;
  assert.deepEqual(list.map((r) => r.email), [MARCUS]);
  assert.equal((await support.post("/api/admin/customers", { action: "erase", email: DEE })).status, 400, "no reason");
  assert.equal((await support.post("/api/admin/customers", { action: "erase", email: DEE, reason: `asked by ${DEE} at the bar` })).status, 200);
  assert.equal(await emailsLeft(DEE), 0);
  assert.equal(await emailsLeft(MARCUS), 1);
  const log = (await env.DB.prepare("SELECT * FROM audit_log ORDER BY rowid LIMIT -1 OFFSET ?1").bind(before).all()).results.filter((r) => r.action.startsWith("customer_"));
  assert.deepEqual(log.map((r) => r.action).sort(), ["customer_erased", "customer_export"]);
  assert.ok(!JSON.stringify(log).includes("@"), "no address is written to the activity record");
});

test("a bar's owner sees only the people who ticked offers, and only for that bar", async () => {
  await visit(MARCUS, { marketing: true });
  await visit(DEE);
  const { bar } = await team(env);
  const got = await bar.get("/api/venue/customers");
  assert.equal(got.status, 200, got.text);
  assert.ok(JSON.stringify(got.body).includes(MARCUS));
  assert.ok(!JSON.stringify(got.body).includes(DEE), "no offers box, no address");
  await env.DB.prepare("UPDATE accounts SET venue_id = 'venue-sample-lab' WHERE role = 'venue_owner'").run();
  const { booth_gate } = bar.cookies;
  const { acctCookie } = await import("./helpers.mjs");
  const other = await send(env, { path: "/api/venue/customers", cookies: { booth_gate, booth_acct: await acctCookie(env, "venue_owner@booth.invalid") } });
  assert.ok(!JSON.stringify(other.body).includes(MARCUS), "another bar's customer");
  assert.equal((await send(env, { path: "/api/venue/customers", cookies: { booth_gate } })).status >= 400, true);
});

test("a bar's manager is refused the customer list and its download", async () => {
  await visit(MARCUS, { marketing: true });
  const { bar } = await team(env);
  await env.DB.prepare("UPDATE accounts SET role = 'venue_manager' WHERE role = 'venue_owner'").run();
  // A sign-in carries its role, so the manager signs in as one.
  bar.cookies.booth_acct = await (await import("./helpers.mjs")).acctCookie(env, "venue_owner@booth.invalid");
  for (const ask of [bar.get("/api/venue/customers"), bar.post("/api/venue/customers", {})]) {
    const got = await ask;
    assert.equal(got.status, 403, got.text);
    assert.equal(got.body.error, "owner_only", got.text);
    assert.ok(!got.text.includes(MARCUS), "no address in a refusal");
  }
});
