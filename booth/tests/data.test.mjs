import test from "node:test";
import assert from "node:assert/strict";
import { makeEnv, seedExample } from "./helpers.mjs";
import { scopedDb, adminRead, audit, countAcceptedEmailsSince } from "../functions/_lib/core/db.js";
import { sendMail, allowed, DAILY_EMAIL_CAP } from "../functions/_lib/core/mail.js";
import { getSetting, requireIntSetting } from "../functions/_lib/core/settings.js";

let ctx;
test.before(async () => { ctx = await makeEnv(); });
test.after(async () => { await ctx.dispose(); });

const venueIds = async () => (await ctx.env.DB.prepare("SELECT id FROM venues ORDER BY id").all()).results.map((r) => r.id);

// ── scopedDb ──
test("scopedDb: a venue session reads only its own venue, whatever the caller asks", async () => {
  const ids = await venueIds();
  assert.ok(ids.length >= 2, "the example seed has two venues");
  const db = scopedDb(ctx.env, { venue_id: ids[0] });
  const rows = await db.all("SELECT id, venue_id FROM booths WHERE venue_id = ?1");
  assert.ok(rows.length >= 1);
  assert.ok(rows.every((r) => r.venue_id === ids[0]));
});

test("scopedDb: a second param can never replace the session's venue id", async () => {
  const ids = await venueIds();
  const db = scopedDb(ctx.env, { venue_id: ids[0] });
  const rows = await db.all("SELECT venue_id FROM booths WHERE venue_id = ?1 AND ?2 = ?2", ids[1]);
  assert.ok(rows.every((r) => r.venue_id === ids[0]));
});

test("scopedDb: unscoped, multi-statement or venue-less use throws before D1", async () => {
  const ids = await venueIds();
  const db = scopedDb(ctx.env, { venue_id: ids[0] });
  await assert.rejects(async () => db.all("SELECT * FROM booths"), /SCOPED_DB_UNSCOPED/);
  await assert.rejects(async () => db.all("SELECT * FROM booths WHERE venue_id = ?2"), /SCOPED_DB_UNSCOPED/);
  await assert.rejects(async () => db.all("SELECT * FROM booths WHERE venue_id = 'venue-x'"), /SCOPED_DB_UNSCOPED/);
  await assert.rejects(async () => db.run("DELETE FROM booths WHERE venue_id = ?1; DELETE FROM booths"), /SCOPED_DB_MULTI/);
  for (const bad of [null, undefined, {}, { venue_id: "" }, { venue_id: 5 }, { role: "hq_owner" }]) {
    assert.throws(() => scopedDb(ctx.env, bad), /SCOPED_DB_NO_VENUE/);
  }
});

// ── adminRead + audit_log ──
test("adminRead: writes the audit row first, needs hq and a reason, refuses a venue account", async () => {
  const hq = { id: "acct-hq-owner", role: "hq_owner" };
  const rows = await adminRead(ctx.env, hq, { action: "view_venue", target: "venue-x", reason: "support call", sql: "SELECT id FROM venues" });
  assert.ok(rows.length >= 2);
  const a = await ctx.env.DB.prepare("SELECT * FROM audit_log WHERE action = 'view_venue'").first();
  assert.equal(a.actor_account_id, "acct-hq-owner");
  assert.equal(a.reason, "support call");
  await assert.rejects(adminRead(ctx.env, { id: "x", role: "venue_owner" }, { action: "a", target: "t", reason: "why not", sql: "SELECT 1" }), /ADMIN_READ_NOT_HQ/);
  await assert.rejects(adminRead(ctx.env, null, { action: "a", target: "t", reason: "why not", sql: "SELECT 1" }), /ADMIN_READ_NOT_HQ/);
  for (const reason of [undefined, "", "  ", "no"]) {
    await assert.rejects(adminRead(ctx.env, hq, { action: "a", target: "t", reason, sql: "SELECT 1" }), /ADMIN_READ_NEEDS_REASON/);
  }
});

test("adminRead: if the audit write fails the read never happens", async () => {
  let read = false;
  const env = {
    DB: { prepare: (sql) => {
      if (/INSERT INTO audit_log/.test(sql)) throw new Error("audit down");
      read = true; return { bind: () => ({ all: async () => ({ results: [] }) }) };
    } },
  };
  await assert.rejects(adminRead(env, { id: "a", role: "hq_owner" }, { action: "a", target: "t", reason: "because", sql: "SELECT 1" }), /audit down/);
  assert.equal(read, false);
});

test("audit_log is insert-only: the database itself refuses UPDATE and DELETE", async () => {
  await audit(ctx.env, { action: "probe", target: "t" });
  await assert.rejects(ctx.env.DB.prepare("UPDATE audit_log SET action = 'x'").run(), /insert-only/);
  await assert.rejects(ctx.env.DB.prepare("DELETE FROM audit_log").run(), /insert-only/);
  const n = (await ctx.env.DB.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'probe'").first()).n;
  assert.equal(n, 1);
});

// ── schema ──
test("schema: is_sample has no default, so a row cannot forget to say what it is", async () => {
  await assert.rejects(ctx.env.DB.prepare("INSERT INTO email_log (id, to_hash, subject, status, created_at) VALUES ('e', 'h', 's', 'accepted', 'now')").run(), /NOT NULL/);
  await assert.rejects(ctx.env.DB.prepare("INSERT INTO email_log (id, to_hash, subject, status, created_at, is_sample) VALUES ('e', 'h', 's', 'accepted', 'now', 2)").run(), /CHECK/);
});

test("schema: venues refuse a share over 100%, an odd basis and a max below the min", async () => {
  const ins = (o) => {
    const v = { id: "v-" + Math.random(), name: "n", city: "c", state: "s", timezone: "UTC", venue_share_bps: 5000, share_basis: "gross_sale", fee_payer: "platform", platform_fee_cents: 0, min_price_cents: 0, max_price_cents: 100, is_sample: 1, created_at: "now", ...o };
    return ctx.env.DB.prepare("INSERT INTO venues (id,name,city,state,timezone,venue_share_bps,share_basis,fee_payer,platform_fee_cents,min_price_cents,max_price_cents,is_sample,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(v.id, v.name, v.city, v.state, v.timezone, v.venue_share_bps, v.share_basis, v.fee_payer, v.platform_fee_cents, v.min_price_cents, v.max_price_cents, v.is_sample, v.created_at).run();
  };
  await ins({});
  await assert.rejects(ins({ venue_share_bps: 10001 }), /CHECK/);
  await assert.rejects(ins({ share_basis: "weird" }), /CHECK/);
  await assert.rejects(ins({ max_price_cents: -1 }), /CHECK/);
});

test("schema: an hq account has no venue and a venue account always has one", async () => {
  const ins = (role, venue) => ctx.env.DB.prepare("INSERT INTO accounts (id,email,name,role,venue_id,pw_hash,pw_salt,pw_iterations,created_at) VALUES (?,?,?,?,?,?,?,?,?)")
    .bind("a-" + Math.random(), `${Math.random()}@booth.invalid`, "n", role, venue, "h", "s", 1, "now").run();
  const [v] = await venueIds();
  await assert.rejects(ins("hq_owner", v), /CHECK/);
  await assert.rejects(ins("venue_owner", null), /CHECK/);
});

test("schema: the migrations leave the database flag saying test", async () => {
  const mode = await ctx.env.DB.prepare("SELECT value FROM meta WHERE key = 'mode'").first();
  assert.equal(mode.value, "test");
});

// ── settings ──
test("settings: the narrowest scope wins and a missing number is an error, not a default", async () => {
  await ctx.env.DB.prepare("INSERT INTO settings (scope, key, value, updated_at) VALUES ('global', 'probe_n', '5', 'now'), ('venue:venue-sample-bar', 'probe_n', '7', 'now'), ('booth:booth-sample-1', 'probe_n', '9', 'now')").run();
  assert.equal(await getSetting(ctx.env, "probe_n", {}), "5");
  assert.equal(await getSetting(ctx.env, "probe_n", { venue_id: "venue-sample-bar" }), "7");
  assert.equal(await getSetting(ctx.env, "probe_n", { venue_id: "venue-sample-bar", booth_id: "booth-sample-1" }), "9");
  assert.equal(await requireIntSetting(ctx.env, "probe_n", { booth_id: "booth-sample-1" }), 9);
  await assert.rejects(requireIntSetting(ctx.env, "no_such_setting", {}));
  await ctx.env.DB.prepare("INSERT INTO settings (scope, key, value, updated_at) VALUES ('global', 'probe_bad', 'abc', 'now')").run();
  await assert.rejects(requireIntSetting(ctx.env, "probe_bad", {}));
});

// ── mail ──
const mailEnv = (extra = {}) => ({ ...ctx.env, BOOTH_MODE: "test", RESEND_API_KEY: "re_test_not_real", BOOTH_EMAIL_FROM: "booth@example.test", BOOTH_EMAIL_ALLOW: "team@example.test,@allowed.test", BOOTH_RESEND_ENDPOINT: "https://mail.test/send", ...extra });

async function withFetch(fn, impl) {
  const real = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => { calls.push({ url, init }); return impl(url, init); };
  try { return await fn(calls); } finally { globalThis.fetch = real; }
}
const countStatus = async (s) => (await ctx.env.DB.prepare("SELECT COUNT(*) AS n FROM email_log WHERE status = ?1").bind(s).first()).n;

test("mail: the allow-list takes addresses and @domains, and refuses everyone else", () => {
  assert.equal(allowed("team@example.test", "team@example.test"), true);
  assert.equal(allowed("TEAM@example.test", "team@example.test"), true);
  assert.equal(allowed("x@allowed.test", "@allowed.test"), true);
  assert.equal(allowed("x@evil-allowed.test", "@allowed.test"), false);
  assert.equal(allowed("x@allowed.test.invalid", "@allowed.test"), false);
  assert.equal(allowed("customer@gmail.test", "team@example.test"), false);
  assert.equal(allowed("team@example.test", ""), false);
  assert.equal(allowed("team@example.test", undefined), false);
  assert.equal(allowed("not an address", "@allowed.test"), false);
});

test("mail: an address off the list is not sent and is logged as team_only, only as a hash", async () => {
  await withFetch(async (calls) => {
    const r = await sendMail(mailEnv(), { to: "customer@gmail.test", subject: "Your song", text: "hi", is_sample: 1 });
    assert.equal(r.status, "team_only");
    assert.equal(calls.length, 0);
  }, async () => new Response("{}", { status: 200 }));
  const row = await ctx.env.DB.prepare("SELECT * FROM email_log WHERE status = 'team_only'").first();
  assert.ok(row.subject.startsWith("TEST: "));
  assert.match(row.to_hash, /^[0-9a-f]{64}$/);
  assert.ok(!JSON.stringify(row).includes("gmail"));
});

test("mail: a listed address is sent with the TEST: prefix and logged accepted", async () => {
  await withFetch(async (calls) => {
    const r = await sendMail(mailEnv(), { to: "team@example.test", subject: "Receipt", text: "thanks", is_sample: 1 });
    assert.equal(r.status, "accepted");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "https://mail.test/send");
    assert.equal(JSON.parse(calls[0].init.body).subject, "TEST: Receipt");
  }, async () => new Response("{}", { status: 200 }));
  assert.ok((await countStatus("accepted")) >= 1);
});

test("mail: no key, a refusing provider, a network error and a non-test mode never read as accepted", async () => {
  const before = await countStatus("accepted");
  await withFetch(async () => {
    assert.equal((await sendMail(mailEnv({ RESEND_API_KEY: undefined }), { to: "team@example.test", subject: "s", is_sample: 1 })).status, "unconfigured");
    assert.equal((await sendMail(mailEnv({ BOOTH_EMAIL_FROM: undefined }), { to: "team@example.test", subject: "s", is_sample: 1 })).status, "unconfigured");
    assert.equal((await sendMail(mailEnv(), { to: "team@example.test", subject: "s", is_sample: 1 })).status, "failed");
    assert.equal((await sendMail(mailEnv({ BOOTH_MODE: "closed" }), { to: "team@example.test", subject: "s", is_sample: 1 })).status, "failed");
    await assert.rejects(sendMail(mailEnv(), { to: "team@example.test", subject: "s" }), /MAIL_NEEDS_IS_SAMPLE/);
  }, async () => new Response("no", { status: 500 }));
  await withFetch(async () => {
    assert.equal((await sendMail(mailEnv(), { to: "team@example.test", subject: "s", is_sample: 1 })).status, "failed");
  }, async () => { throw new Error("network down"); });
  assert.equal(await countStatus("accepted"), before);
});

test("mail: an unreadable log means no send, because the cap cannot be proven", async () => {
  await withFetch(async (calls) => {
    const broken = { ...mailEnv(), DB: { prepare: () => { throw new Error("db down"); } } };
    const r = await sendMail(broken, { to: "team@example.test", subject: "s", is_sample: 1 });
    assert.equal(r.status, "failed");
    assert.equal(calls.length, 0);
  }, async () => new Response("{}", { status: 200 }));
});

test("mail: the 21st email of a day is refused (cap 20, counted from the log)", async () => {
  const fresh = await makeEnv({}, { seed: false });
  try {
    const env = { ...fresh.env, RESEND_API_KEY: "re_test_not_real", BOOTH_EMAIL_FROM: "booth@example.test", BOOTH_EMAIL_ALLOW: "team@example.test", BOOTH_RESEND_ENDPOINT: "https://mail.test/send" };
    const now = new Date("2026-12-22T15:00:00Z");
    await withFetch(async (calls) => {
      for (let i = 0; i < DAILY_EMAIL_CAP; i += 1) {
        assert.equal((await sendMail(env, { to: "team@example.test", subject: `n${i}`, is_sample: 1, now })).status, "accepted", `email ${i + 1}`);
      }
      assert.equal((await sendMail(env, { to: "team@example.test", subject: "one more", is_sample: 1, now })).status, "cap");
      assert.equal(calls.length, DAILY_EMAIL_CAP);
      // The next UTC day starts a fresh count.
      assert.equal((await sendMail(env, { to: "team@example.test", subject: "tomorrow", is_sample: 1, now: new Date("2026-12-23T00:00:01Z") })).status, "accepted");
    }, async () => new Response("{}", { status: 200 }));
    assert.equal(await countAcceptedEmailsSince(env, "2026-12-22T00:00:00.000Z"), DAILY_EMAIL_CAP + 1);
  } finally { await fresh.dispose(); }
});

test("seed is idempotent: running it twice leaves one row of each", async () => {
  const count = async (t) => (await ctx.env.DB.prepare(`SELECT COUNT(*) AS n FROM ${t}`).first()).n;
  const before = [await count("venues"), await count("booths"), await count("accounts"), await count("prices")];
  await seedExample(ctx.env);
  assert.deepEqual([await count("venues"), await count("booths"), await count("accounts"), await count("prices")], before);
});
