// A bar's own look: its name, logo and accent colour. Owner only, one bar at a time, and only a real picture is kept.
import test from "node:test";
import assert from "node:assert/strict";
import { acctCookie, gateCookie, send } from "./helpers.mjs";
import { customer, sharedEnv } from "./journey.mjs";
import { BAR, OTHER, OWNER, account, as } from "./venue-facts.mjs";
import { policyFor } from "../functions/_lib/core/auth.js";
import { readAccent } from "../functions/_lib/venue/look.js";

let ctx, env, me, bar;
test.before(async () => { ctx = await sharedEnv(); });
test.after(async () => { await ctx.dispose(); });
test.beforeEach(async () => {
  env = await ctx.fresh();
  me = await customer(env);
  bar = await as(env, await account(env, { email: OWNER, role: "venue_owner", venue_id: BAR }));
});

const png = (size = 64) => { const b = new Uint8Array(size); b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]); return b; };
const upload = async (email, bytes, length = bytes.length) => send(env, { method: "POST", path: "/api/venue/logo", body: bytes, headers: { "content-length": String(length) },
  cookies: { booth_gate: await gateCookie(env), booth_acct: await acctCookie(env, email) } });
const venue = (id) => env.DB.prepare("SELECT name, accent_color, logo_key FROM venues WHERE id = ?1").bind(id).first();

test("the owner's name and colour reach the guest's screen; a colour too dark to read is dropped and said so", async () => {
  const others = await venue(OTHER);
  const saved = await bar.post("/api/venue/look", { name: "The Corner", accent: "#33CCFF" });
  assert.deepEqual(saved.body, { ok: true, accent_used: true });
  const open = await me.open();
  assert.deepEqual([open.booth.venue_name, open.look], ["The Corner", { accent: "#33ccff", logo: null }]);
  assert.deepEqual((await me.door()).look, { accent: "#33ccff", logo: null });

  assert.deepEqual((await bar.post("/api/venue/look", { name: "The Corner", accent: "#222222" })).body, { ok: true, accent_used: false });
  assert.equal((await me.open()).look.accent, null);
  assert.equal(readAccent("red"), null);
  for (const bad of [{ name: "", accent: null }, { name: "x".repeat(41) }, { name: "The Corner", accent: "url(x)" }]) {
    assert.equal((await bar.post("/api/venue/look", bad)).status, 400, JSON.stringify(bad));
  }
  assert.deepEqual(await venue(OTHER), others, "the other bar is untouched");
});

test("only a real PNG or JPEG under the size limit is kept, only the owner can set it, and taking it off removes the file", async () => {
  const manager = await account(env, { email: "venue-manager@booth.invalid", role: "venue_manager", venue_id: BAR });
  assert.equal((await upload(manager, png())).status, 403);
  assert.equal((await (await as(env, manager)).post("/api/venue/look", { name: "Mine now" })).status, 403);
  const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>');
  assert.equal((await upload(OWNER, svg)).status, 415);
  assert.equal((await upload(OWNER, png(), 2 * 1024 * 1024)).status, 413);
  assert.equal((await upload(OWNER, png(1.5 * 1024 * 1024 + 1), 100)).status, 413, "the real size counts, not what the caller says");
  assert.equal((await venue(BAR)).logo_key, null);
  assert.equal((await me.get("/api/checkout/logo?booth=sample")).status, 404);

  assert.equal((await upload(OWNER, png())).status, 200);
  const open = await me.open();
  assert.equal(open.look.logo, "/api/checkout/logo?booth=sample");
  const shown = await me.get(open.look.logo);
  assert.deepEqual([shown.status, shown.headers.get("content-type"), shown.headers.get("x-content-type-options")], [200, "image/png", "nosniff"]);
  const otherBar = await as(env, await account(env, { email: "other-owner@booth.invalid", role: "venue_owner", venue_id: OTHER }));
  assert.equal((await otherBar.get("/api/venue/logo")).status, 404, "one bar never sees another's file as its own");

  const key = (await venue(BAR)).logo_key;
  assert.equal((await bar.post("/api/venue/look", { name: "The Corner", remove_logo: true })).status, 200);
  assert.equal((await me.get("/api/checkout/logo?booth=sample")).status, 404);
  assert.equal(await env.MEDIA.get(key), null);
});

test("a song page's logo is reachable by exactly the people who can reach the song page", () => {
  assert.deepEqual(policyFor("/s/abc123/logo"), policyFor("/s/abc123/info"));
});

test("while a brand challenge is live the booth and pay screens keep the brand's look, not the bar's", async () => {
  await bar.post("/api/venue/look", { name: "The Corner", accent: "#33CCFF" });
  const own = { accent: "#33ccff", logo: null }, none = { accent: null, logo: null };
  const before = await me.open();
  assert.deepEqual([before.look, (await me.status(before.checkout.id)).look, (await me.door()).look], [own, own, own]);
  const hq = await as(env, await account(env, { email: "hq-look@example.invalid", role: "hq_owner", venue_id: null }));
  const launched = await hq.post("/api/brand", { brand_name: "Test Sponsor", name: "Summer Jam", prompt: "A summer song", prize: "Demo prize", hours: 24, session_paid_by: "brand", brand_pays_cents: 300, venue_share_bps: 5000, booths: ["sample"] });
  assert.equal(launched.status, 200, JSON.stringify(launched.body));
  const during = await me.open();
  assert.deepEqual([during.look, (await me.status(during.checkout.id)).look, (await me.door()).look], [none, none, none]);
  // The brand pays for this one, so the door screen must not ask for money the pay page will not take.
  assert.ok(before.checkout.price_cents > 0);
  assert.deepEqual([during.checkout.price_cents, (await me.door()).price_cents], [0, 0]);
});
