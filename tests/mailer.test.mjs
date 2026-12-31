// Code mail through Cloudflare first, Resend second (workers/topbarz-mailer + sendMail in
// functions/_lib/verify.js). The Worker is run for real with a fake EMAIL binding; sendMail is run for
// real with a fake MAILER service binding that calls the real Worker, and the Resend stub.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { VERIFICATION } from "../functions/_lib/config.js";
import worker, { FROM, NOT_SENT_CODES } from "../workers/topbarz-mailer/src/index.js";
import { sendMail, sendCode, FALLBACK_CODES, codeEmail } from "../functions/_lib/verify.js";
import { stubMail, VERIFY_ENV, RESEND_STUB, TEST_MAIL_KEY } from "./verify-helpers.mjs";
import { verificationStatus } from "../functions/_lib/config.js";
import { PARTY_PRIVACY } from "../functions/_lib/party-privacy.js";

const MAIL = codeEmail("123456");
const post = (body) => new Request("https://topbarz-mailer.internal/send", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) });
const good = { to: "voter@example.com", subject: "s", text: "t", html: "<p>h</p>" };
const cfError = (code) => Object.assign(new Error(code), { code });

// A fake Cloudflare send_email binding that records what it was given.
function fakeEmail(behaviour) {
  const sent = [];
  return { sent, send: async (m) => { sent.push(m); return behaviour(m); } };
}
// The MAILER service binding: calls the real Worker, as the Pages binding does.
function mailerFor(email, calls = []) {
  return { calls, fetch: async (url, init) => { calls.push({ url, init }); return worker.fetch(new Request(url, init), { EMAIL: email }); } };
}
const env = (mailer, extra = {}) => ({ ...VERIFY_ENV, MAILER: mailer, ...extra });

test("worker: sends one email from the one allowed address and says ok", async () => {
  const email = fakeEmail(() => ({ messageId: "m1" }));
  const res = await worker.fetch(post(good), { EMAIL: email });
  assert.deepEqual(await res.json(), { ok: true, messageId: "m1" });
  assert.equal(email.sent.length, 1);
  assert.deepEqual(email.sent[0].from, FROM);
  assert.equal(email.sent[0].to, "voter@example.com");
});

test("the codes are sent as Top Barz, by both senders, and the release puts that Worker up", () => {
  const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
  assert.equal(FROM.name, "Top Barz");
  assert.match(VERIFICATION.from, /^Top Barz </);
  const worker = /^name = "([^"]+)"/m.exec(read("workers/topbarz-mailer/wrangler.toml"))[1];
  const bound = [...read("wrangler.toml").matchAll(/^service = "([^"]+)"/gm)].map((m) => m[1]);
  assert.deepEqual(bound, [worker, worker], "production and preview reach the Worker this folder deploys");
  assert.equal(JSON.parse(read("package.json")).scripts["deploy:mailer"], "node scripts/deploy-mailer.mjs");
  const deploy = read(".github/workflows/deploy.yml");
  const live = deploy.indexOf("run: npm run smoke:production");
  assert.ok(live > 0 && deploy.indexOf("run: npm run deploy:mailer") > live, "the sender ships with the release, after the site is proven live");
});

test("worker: FROM is the address wrangler.toml lets it send as, and nothing else", () => {
  const toml = readFileSync(new URL("../workers/topbarz-mailer/wrangler.toml", import.meta.url), "utf8");
  assert.match(toml, new RegExp(`allowed_sender_addresses\\s*=\\s*\\[\\s*"${FROM.email.replace(/\./g, "\\.")}"\\s*\\]`));
  assert.match(toml, /workers_dev\s*=\s*false/);
  assert.match(toml, /preview_urls\s*=\s*false/);
  assert.doesNotMatch(toml, /\[\[routes?\]\]|^routes?\s*=/m, "no route: only the service binding reaches it");
});

test("worker: refuses what is not exactly one code email, and sends nothing", async () => {
  const email = fakeEmail(() => ({ messageId: "x" }));
  const bad = [
    { ...good, to: ["a@example.com", "b@example.com"] }, { ...good, to: "a@example.com,b@example.com" },
    { ...good, to: "a@example.com b@example.com" }, { ...good, to: "nobody" }, { ...good, to: 5 },
    { ...good, subject: "" }, { ...good, subject: "x".repeat(201) }, { ...good, text: "" }, { ...good, html: 1 },
    { ...good, text: "x".repeat(20_001) }, null, [], "not json",
  ];
  for (const b of bad) {
    const res = await worker.fetch(post(b === "not json" ? "{nope" : b), { EMAIL: email });
    assert.equal(res.status, 400, JSON.stringify(b)?.slice(0, 60));
    assert.equal((await res.json()).sent, "no");
  }
  assert.equal((await worker.fetch(new Request("https://x/send"), { EMAIL: email })).status, 405);
  assert.equal(email.sent.length, 0);
});

test("worker: a missing binding is a refusal (sent no), never ok", async () => {
  for (const e of [{}, { EMAIL: {} }, undefined]) {
    const res = await worker.fetch(post(good), e);
    const body = await res.json();
    assert.equal(res.status, 503);
    assert.deepEqual([body.ok, body.sent, body.code], [false, "no", "no_binding"]);
  }
});

test("worker: a refusal Cloudflare documents as 'not sent' says no; anything else says unknown", async () => {
  for (const code of ["E_DAILY_LIMIT_EXCEEDED", "E_RECIPIENT_SUPPRESSED", "E_VALIDATION_ERROR"]) {
    const res = await worker.fetch(post(good), { EMAIL: fakeEmail(() => { throw cfError(code); }) });
    assert.deepEqual(await res.json(), { ok: false, code, sent: "no" });
  }
  for (const err of [cfError("E_INTERNAL_SERVER_ERROR"), cfError("E_SOMETHING_NEW"), new Error("boom"), "str"]) {
    const res = await worker.fetch(post(good), { EMAIL: fakeEmail(() => { throw err; }) });
    const body = await res.json();
    assert.equal(res.status, 502);
    assert.equal(body.ok, false);
    assert.equal(body.sent, "unknown", String(err));
  }
  assert.ok(!NOT_SENT_CODES.has("E_INTERNAL_SERVER_ERROR"));
});

test("fallback codes are all codes the Worker calls 'not sent' (or its own no_binding)", () => {
  for (const c of FALLBACK_CODES) assert.ok(NOT_SENT_CODES.has(c) || c === "no_binding", c);
  for (const c of ["E_RECIPIENT_SUPPRESSED", "E_VALIDATION_ERROR", "E_INTERNAL_SERVER_ERROR"]) assert.ok(!FALLBACK_CODES.has(c), c);
});

test("sendMail: Cloudflare is first and Resend is never called when it worked", async (t) => {
  const mail = stubMail(t);
  const email = fakeEmail(() => ({ messageId: "m2" }));
  const calls = [];
  const out = await sendMail(env(mailerFor(email, calls)), "voter@example.com", MAIL);
  assert.deepEqual(out, { ok: true, via: "cloudflare" });
  assert.equal(email.sent.length, 1);
  assert.equal(mail.attempts.length, 0, "no second email");
  assert.equal(calls.length, 1);
});

test("sendMail: the Worker is told exactly the recipient and message (code is in the text)", async (t) => {
  stubMail(t);
  const email = fakeEmail(() => ({ messageId: "m" }));
  await sendCode(env(mailerFor(email)), "voter@example.com", "654321");
  assert.equal(email.sent[0].to, "voter@example.com");
  assert.match(email.sent[0].text, /654321/);
});

test("sendMail: Cloudflare says nothing went out for a reason Resend can fix: Resend sends it once", async (t) => {
  for (const code of FALLBACK_CODES) {
    const mail = stubMail(t);
    // no_binding is the Worker's own answer when its EMAIL binding is missing; the rest come from Cloudflare
    const email = code === "no_binding" ? undefined : fakeEmail(() => { throw cfError(code); });
    const out = await sendMail(env(mailerFor(email)), "voter@example.com", MAIL);
    assert.deepEqual(out, { ok: true, via: "resend" }, code);
    assert.equal(mail.sent.length, 1, code);
    assert.equal(mail.sent[0].to, "voter@example.com");
  }
});

test("sendMail: a refusal Resend would repeat (suppressed or invalid address) is not retried", async (t) => {
  for (const code of ["E_RECIPIENT_SUPPRESSED", "E_VALIDATION_ERROR", "E_RECIPIENT_NOT_ALLOWED"]) {
    const mail = stubMail(t);
    const out = await sendMail(env(mailerFor(fakeEmail(() => { throw cfError(code); }))), "voter@example.com", MAIL);
    assert.deepEqual(out, { ok: false, sent: "no" }, code);
    assert.equal(mail.attempts.length, 0, code);
  }
});

test("sendMail: unknown outcomes are never sent again (nobody gets two)", async (t) => {
  const cases = {
    "Cloudflare internal error": mailerFor(fakeEmail(() => { throw cfError("E_INTERNAL_SERVER_ERROR"); })),
    "unlisted error": mailerFor(fakeEmail(() => { throw new Error("?"); })),
    "service binding throws": { fetch: async () => { throw new Error("network"); } },
    "5xx with a page": { fetch: async () => new Response("<html>bad gateway</html>", { status: 502 }) },
    "200 that is not JSON": { fetch: async () => new Response("ok", { status: 200 }) },
    "200 that does not say ok": { fetch: async () => Response.json({ hello: 1 }) },
    "a fallback code but the Worker said unknown": { fetch: async () => Response.json({ ok: false, sent: "unknown", code: "E_DAILY_LIMIT_EXCEEDED" }, { status: 502 }) },
  };
  for (const [name, mailer] of Object.entries(cases)) {
    const mail = stubMail(t);
    const out = await sendMail(env(mailer), "voter@example.com", MAIL);
    assert.deepEqual(out, { ok: false, sent: "unknown" }, name);
    assert.equal(mail.attempts.length, 0, name);
  }
});

test("sendMail: a Cloudflare timeout is unknown and Resend is not tried", async (t) => {
  const mail = stubMail(t);
  // What AbortSignal.timeout() rejects with after sendTimeoutMs. The real timer is unref'd, so a
  // never-settling fetch would end this test process early on a quiet runner; the answer is the same.
  const slow = { fetch: async (url, init) => { assert.ok(init.signal, "the call carries a timeout signal"); throw new DOMException("The operation timed out.", "TimeoutError"); } };
  const out = await sendMail(env(slow), "voter@example.com", MAIL);
  assert.deepEqual(out, { ok: false, sent: "unknown" });
  assert.equal(mail.attempts.length, 0);
});

test("sendMail: a not-sent answer that does not name a fallback code is not retried", async (t) => {
  const mail = stubMail(t);
  const mailer = { fetch: async () => Response.json({ ok: false, sent: "no" }, { status: 400 }) };
  assert.deepEqual(await sendMail(env(mailer), "voter@example.com", MAIL), { ok: false, sent: "no" });
  assert.equal(mail.attempts.length, 0);
});

test("sendMail: Cloudflare out of quota and no Resend key: refused (sent no), never ok", async (t) => {
  const mail = stubMail(t);
  const e = env(mailerFor(fakeEmail(() => { throw cfError("E_DAILY_LIMIT_EXCEEDED"); })));
  delete e.RESEND_API_KEY;
  assert.deepEqual(await sendMail(e, "voter@example.com", MAIL), { ok: false, sent: "no" });
  assert.equal(mail.attempts.length, 0);
});

test("sendMail: both senders refusing is refused or unknown, never ok", async (t) => {
  const mail = stubMail(t, { resend: () => new Response("{}", { status: 422 }) });
  const e = env(mailerFor(fakeEmail(() => { throw cfError("E_DAILY_LIMIT_EXCEEDED"); })));
  assert.deepEqual(await sendMail(e, "voter@example.com", MAIL), { ok: false, sent: "no" });
  assert.equal(mail.attempts.length, 1);
  const mail2 = stubMail(t, { resend: () => new Response("{}", { status: 503 }) });
  assert.deepEqual(await sendMail(e, "voter@example.com", MAIL), { ok: false, sent: "unknown" });
  assert.equal(mail2.attempts.length, 1);
});

test("sendMail: no MAILER binding is Resend alone, as before", async (t) => {
  const mail = stubMail(t);
  const out = await sendMail({ ...VERIFY_ENV }, "voter@example.com", MAIL);
  assert.deepEqual(out, { ok: true, via: "resend" });
  assert.equal(mail.sent.length, 1);
  assert.equal(mail.attempts[0].headers.get("authorization"), `Bearer ${TEST_MAIL_KEY}`);
  assert.equal(RESEND_STUB, "https://resend.stub.test/emails");
});

test("the code step is on with the Cloudflare binding alone, with a Resend key alone, and off with neither", () => {
  const on = { EMAIL_VERIFICATION: "on" };
  assert.deepEqual(verificationStatus({ ...on, MAILER: {} }), { available: true });
  assert.deepEqual(verificationStatus({ ...on, RESEND_API_KEY: "k" }), { available: true });
  assert.deepEqual(verificationStatus(on), { available: false, reason: "no_key" });
  assert.equal(verificationStatus({ MAILER: {}, RESEND_API_KEY: "k" }).available, false, "the switch still wins");
});

test("the party privacy note names the sender that gets the address, Cloudflare and Resend", () => {
  const text = JSON.stringify(PARTY_PRIVACY);
  assert.match(text, /Cloudflare Email Service/);
  assert.match(text, /Resend/);
});
