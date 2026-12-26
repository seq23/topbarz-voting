// A lost turn fixes itself (decision 18): the booth breaks and every waiting paid guest gets a new code by themselves, once for
// that outage; and each order can ask for one replacement of its own within 24 hours. Money back goes through the same refund path.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { age, count, customer, sharedEnv } from "./journey.mjs";
import { send } from "./helpers.mjs";
import { ipad } from "./admin-kit.mjs";
import { claimRemedy } from "../functions/_lib/door/remedy.js";

const CLOCK = "test-clock-token-not-real-0123456789abcdef";
let ctx, env, server, mail, pad;

test.before(async () => { ctx = await sharedEnv(); });
test.after(async () => { await ctx.dispose(); });
test.beforeEach(async () => {
  mail = [];
  server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => { body += d; });
    req.on("end", () => { mail.push(JSON.parse(body)); res.writeHead(200, { "content-type": "application/json" }); res.end('{"id":"m"}'); });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  env = await ctx.fresh({ BOOTH_CLOCK_TOKEN: CLOCK, RESEND_API_KEY: "k", BOOTH_EMAIL_FROM: "booth@example.invalid", BOOTH_EMAIL_ALLOW: "@example.invalid", BOOTH_RESEND_ENDPOINT: `http://127.0.0.1:${server.address().port}` });
  pad = await ipad(env); // paired and checking in the way the real page does
  await pad.beat();
});
test.afterEach(() => { server.close(); });

// Nothing heard from the iPad for twenty minutes.
const silent = () => age(env, "device_checkins", ["created_at"], 1200);
const guest = async (name) => {
  const c = await customer(env);
  const bought = await c.buy({ email: `${name}@example.invalid` });
  return { ...c, ...bought, look: () => c.status(bought.checkout), fix: (choose, checkout = bought.checkout) => c.post("/api/checkout/remedy", { checkout, choose }) };
};
const remedies = (kind) => count(env, "remedies", "kind = ?1", kind);
const zeroRows = async (kind) => (await env.DB.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(gross_cents), 0) AS cents FROM ledger WHERE kind = ?1").bind(kind).first());
const codeRow = (value) => env.DB.prepare("SELECT * FROM access_codes WHERE code = ?1").bind(value).first();
// The clock on a waiting code ran out while the booth was working.
const ranOut = (value) => env.DB.prepare("UPDATE access_codes SET turn_started_at = ?2, expires_at = ?3 WHERE code = ?1").bind(value, new Date(Date.now() - 900_000).toISOString(), new Date(Date.now() - 1000).toISOString()).run();

test("while the iPad is quiet a waiting guest's clock is held, and nothing is made good yet", async () => {
  const a = await guest("a");
  const before = await a.look();
  assert.ok(before.code.expires_at, "their turn had started");
  await age(env, "device_checkins", ["created_at"], 400);
  const after = await a.look();
  assert.deepEqual([after.code.state, after.code.expires_at ?? null, after.booth_down], ["unused", null, false]);
  assert.equal(await remedies("make_good"), 0);
});

test("a booth that goes quiet makes every waiting paid guest good once, however many look, and again for a second outage", async () => {
  const [a, b] = [await guest("a"), await guest("b")];
  await silent();
  const [one] = await Promise.all([a.look(), a.look(), b.look(), b.look()]);
  assert.equal(one.booth_down, true);
  const first = [(await a.look()).code.value, (await b.look()).code.value];
  assert.notEqual(first[0], a.code);
  assert.notEqual(first[1], b.code);
  assert.equal((await a.look()).remedy.made_good, true);
  assert.equal(await remedies("make_good"), 2);
  assert.equal(await count(env, "booth_outages"), 1);
  assert.deepEqual(await zeroRows("make_good"), { n: 2, cents: 0 });
  assert.equal(await codeRow(a.code), null, "the old code is gone");

  await pad.beat();
  assert.equal((await a.look()).booth_down, false);
  assert.equal(await count(env, "booth_outages", "closed_at IS NULL"), 0);
  assert.equal((await a.look()).code.value, first[0], "coming back changes nothing");

  await silent();
  assert.notEqual((await a.look()).code.value, first[0]);
  assert.equal(await remedies("make_good"), 4);
});

test("the old code does not open the door after a make-good and the new one does", async () => {
  const a = await guest("a");
  await silent();
  const fresh = (await a.look()).code.value;
  await pad.beat();
  assert.equal((await a.unlock(a.code)).body.ok, false);
  assert.equal((await a.unlock(fresh)).body.ok, true);
});

test("nobody has to look: the clock's tick and the iPad coming back each make the waiting guests good", async () => {
  await guest("a");
  await silent();
  const tick = await send(env, { method: "POST", path: "/api/clock/tick", headers: { authorization: `Bearer ${CLOCK}` } });
  assert.equal(tick.status, 200);
  assert.equal(await remedies("make_good"), 1);

  await env.DB.batch([env.DB.prepare("DELETE FROM ledger WHERE 0"), env.DB.prepare("DELETE FROM remedies")]);
  await env.DB.prepare("UPDATE booth_outages SET closed_at = ?1").bind(new Date().toISOString()).run();
  await silent();
  await pad.beat(); // the first word after a silence nobody watched
  assert.equal(await remedies("make_good"), 1);
});

test("waiting clocks stop while the booth is broken, and a clock that ran out before it broke is not made good", async () => {
  const [a, b] = [await guest("a"), await guest("b")];
  await silent(); // last heard twenty minutes ago
  await env.DB.prepare("UPDATE access_codes SET turn_started_at = ?2, expires_at = ?3 WHERE code = ?1").bind(a.code, new Date(Date.now() - 700_000).toISOString(), new Date(Date.now() - 60_000).toISOString()).run(); // ran out after it broke
  await env.DB.prepare("UPDATE access_codes SET turn_started_at = ?2, expires_at = ?3 WHERE code = ?1").bind(b.code, new Date(Date.now() - 2_400_000).toISOString(), new Date(Date.now() - 1_500_000).toISOString()).run(); // ran out before
  const one = await a.look();
  assert.deepEqual([one.code.state, one.code.expires_at ?? null, one.remedy.made_good], ["unused", null, true]);
  const two = await b.look();
  assert.deepEqual([two.code.state, two.code.value, two.remedy.made_good], ["expired", b.code, false]);
  await silent();
  assert.equal((await a.look()).code.state, "unused", "still waiting, however long it is down");
});

test("when the make-good cannot be written, the waiting clock still stops, and the next look makes it good", async () => {
  const a = await guest("a");
  await env.DB.prepare("CREATE TRIGGER no_remedy BEFORE INSERT ON remedies BEGIN SELECT RAISE(ABORT, 'no remedy today'); END").run();
  await silent();
  await env.DB.prepare("UPDATE access_codes SET turn_started_at = ?2, expires_at = ?3 WHERE code = ?1").bind(a.code, new Date(Date.now() - 700_000).toISOString(), new Date(Date.now() - 60_000).toISOString()).run(); // ran out after it broke
  const held = await a.look();
  assert.deepEqual([held.code.state, held.code.value, held.code.expires_at ?? null, held.remedy.made_good], ["unused", a.code, null, false]);
  await env.DB.prepare("DROP TRIGGER no_remedy").run();
  const fixed = await a.look();
  assert.deepEqual([fixed.code.state, fixed.remedy.made_good], ["unused", true]);
});

test("a reload is not a broken booth: a page closed and opened again makes nobody good", async () => {
  const a = await guest("a");
  await pad.close("p1");
  const ran = new Date().toISOString(); // the turn runs out while the page is closed: it must not
  await env.DB.prepare("UPDATE access_codes SET turn_started_at = ?2, expires_at = ?2 WHERE code = ?1").bind(a.code, ran).run();
  assert.equal((await a.look()).code.value, a.code);
  assert.equal(await count(env, "booth_outages"), 0);
  await age(env, "device_checkins", ["created_at"], 200); // long enough gone to stop sales, not to replace anybody's code
  await a.look();
  assert.equal(await count(env, "booth_outages"), 0);
  await age(env, "device_checkins", ["created_at"], 200); // past five minutes closed: it stayed closed
  assert.notEqual((await a.look()).code.value, a.code);
});

test("a blocked microphone is a broken booth; failing payments are not, because a paid guest can still sing", async () => {
  const a = await guest("a");
  await env.DB.prepare("INSERT INTO booth_sims (booth_id, kind, created_at, is_sample) SELECT id, 'payment_failed', ?1, 1 FROM booths WHERE slug = 'sample'").bind(new Date().toISOString()).run();
  const paid = await a.look();
  assert.deepEqual([paid.booth_down, paid.code.value], [false, a.code]);
  await pad.beat({ mic: "denied" });
  const muted = await a.look();
  assert.equal(muted.booth_down, true);
  assert.notEqual(muted.code.value, a.code);
});

test("a make-good can be swapped for the money, once, and only a make-good can", async () => {
  const [a, b] = [await guest("a"), await guest("b")];
  const early = await a.fix("refund");
  assert.deepEqual([early.status, early.body.error], [409, "not_offered"]);
  await silent();
  assert.equal((await a.look()).remedy.can_refund, true);
  const fresh = (await a.look()).code.value;
  const both = await Promise.all([a.fix("refund"), a.fix("refund")]);
  assert.ok(both.some((r) => r.status === 200), JSON.stringify(both.map((r) => r.body)));
  assert.equal((await a.fix("refund")).status, 200, "pressing again is told the same thing");
  assert.equal(await count(env, "refunds"), 1);
  assert.equal((await zeroRows("refund")).n, 1);
  await pad.beat();
  assert.equal((await a.unlock(fresh)).body.ok, false, "money back, code dead");
  assert.equal((await b.look()).code.state, "unused", "the other guest keeps theirs");
});

test("a guest can only fix their own order: a made-up checkout finds nothing and an order id in the body is ignored", async () => {
  const [a, b] = [await guest("a"), await guest("b")];
  await ranOut(a.code);
  await ranOut(b.code);
  await a.look();
  await b.look();
  const { order_id } = await codeRow(b.code);
  assert.equal((await a.fix("new_code", "co_AAAAAAAAAAAAAAAA")).status, 404);
  const r = await a.post("/api/checkout/remedy", { checkout: a.checkout, choose: "new_code", order_id });
  assert.equal(r.status, 200);
  assert.equal((await b.look()).code.value, b.code);
  assert.equal((await a.fix("cash")).status, 400);
});

test("one replacement per order: two presses at once make one code, and there is no second one", async () => {
  const a = await guest("a");
  await ranOut(a.code);
  const lost = await a.look();
  assert.deepEqual([lost.code.state, lost.remedy.can_replace], ["expired", true]);
  const both = await Promise.all([a.fix("new_code"), a.fix("new_code")]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409], JSON.stringify(both.map((r) => r.body)));
  const next = (await a.look()).code.value;
  assert.notEqual(next, a.code);
  assert.equal(await remedies("replacement"), 1);
  assert.deepEqual(await zeroRows("reissue"), { n: 1, cents: 0 });
  await ranOut(next);
  assert.equal((await a.look()).remedy.can_replace, false);
  assert.equal((await a.fix("new_code")).status, 409);
});

test("the replacement closes 24 hours after the order, to the minute", async () => {
  const a = await guest("a");
  await ranOut(a.code);
  await a.look();
  await age(env, "orders", ["created_at"], 24 * 3600 - 60);
  assert.equal((await a.look()).remedy.can_replace, true);
  await age(env, "orders", ["created_at"], 120);
  assert.equal((await a.look()).remedy.can_replace, false);
  assert.equal((await a.fix("new_code")).body.error, "not_offered");
});

// The booth froze mid-turn: the session is closed by its time limit.
const timeOut = () => age(env, "sessions", ["started_at"], 3600);

test("a turn that ended with no song saved gets a new code that starts a new session; a saved song does not", async () => {
  const c = await customer(env);
  const lost = await c.enter({ email: "a@example.invalid" });
  await timeOut();
  const seen = await c.status(lost.checkout);
  assert.deepEqual([seen.code.state, seen.remedy.can_replace], ["used", true]);
  assert.equal((await c.post("/api/checkout/remedy", { checkout: lost.checkout, choose: "new_code" })).status, 200);
  const code = (await c.status(lost.checkout)).code.value;
  assert.equal((await c.unlock(code)).body.ok, true);
  const again = await c.post("/api/session/start", { booth: "sample" });
  assert.equal(again.body.ok, true, JSON.stringify(again.body));
  assert.notEqual(again.body.session, lost.session, "a new session, not the frozen one");
  assert.equal((await c.take({ session: again.body.session, beat_id: lost.beat_id })).status, 200);
  await timeOut();

  const d = await customer(env);
  const sang = await d.enter({ email: "b@example.invalid" });
  assert.ok(sang.session, "the booth is free and they are inside");
  const { take } = (await d.take(sang)).body;
  await d.upload(sang, take, "vocal");
  await d.upload(sang, take, "mix");
  await timeOut();
  const done = await d.status(sang.checkout);
  assert.deepEqual([done.code.state, done.remedy.can_replace], ["used", false]);
  assert.equal((await d.post("/api/checkout/remedy", { checkout: sang.checkout, choose: "new_code" })).status, 409);
});

test("a new code that happens to be taken is drawn again, never an error and never a shared code", async () => {
  const [a, b] = [await guest("a"), await guest("b")];
  await ranOut(a.code);
  await a.look();
  const { order_id } = await codeRow(a.code);
  const draws = [b.code, "ZZ0Z"];
  const made = await claimRemedy(env, { order_id, incident: "replacement", kind: "replacement", bound: "2000-01-01T00:00:00.000Z", now: new Date().toISOString(), draw: () => draws.shift() });
  assert.equal(made, true);
  assert.equal(draws.length, 0);
  assert.equal((await codeRow("ZZ0Z")).order_id, order_id);
  assert.equal(await remedies("replacement"), 1);
});

test("a guest who had been told it was their turn is told again, with the new code", async () => {
  const a = await guest("a");
  await age(env, "access_codes", ["created_at"], 1200);
  await env.DB.prepare("UPDATE access_codes SET turn_started_at = NULL, expires_at = NULL").run();
  await a.look();
  const turns = () => mail.filter((m) => JSON.stringify(m).includes(a.code) || /turn/i.test(m.subject));
  assert.equal(turns().length, 1);
  await silent();
  const fresh = (await a.look()).code.value;
  await pad.beat();
  await a.look();
  assert.equal(mail.filter((m) => m.text.includes(fresh) && /turn/i.test(m.subject)).length, 1, JSON.stringify(mail.map((m) => m.subject)));
});

test("a claim is taken once: the same outage cannot change a code twice, whoever asks", async () => {
  const a = await guest("a");
  const { order_id } = await codeRow(a.code);
  const claim = () => claimRemedy(env, { order_id, incident: "out_test", kind: "make_good", bound: "2000-01-01T00:00:00.000Z", now: new Date().toISOString() });
  assert.equal(await claim(), true);
  const code = (await a.look()).code.value;
  assert.equal(await claim(), false);
  assert.equal((await a.look()).code.value, code);
  assert.equal((await zeroRows("make_good")).n, 1);
});

test("a guest standing at the open door when the booth breaks is made good too", async () => {
  const a = await guest("a");
  assert.equal((await a.unlock(a.code)).body.ok, true);
  await silent();
  const seen = await a.look();
  assert.equal(seen.code.state, "unused");
  assert.notEqual(seen.code.value, a.code);
});
