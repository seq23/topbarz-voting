// One featured song per venue, pinned on its contest page (panel decision 26): public and consented songs only, decided at every read.
import test from "node:test";
import assert from "node:assert/strict";
import { passCookie, send } from "./helpers.mjs";
import { count, sharedEnv } from "./journey.mjs";
import { BAR, OTHER, account, as, entry, insert, song } from "./venue-facts.mjs";

const HQ = "hq-owner@booth.invalid";
const VIEWER = "hq-viewer@booth.invalid";
const MINE = "bar-owner@booth.invalid";
const STAFF = "bar-manager@booth.invalid";
const THEIRS = "lab-owner@booth.invalid";
const PAST = "2020-01-01T00:00:00.000Z";

let ctx, env, hq, viewer, bar, manager, lab;
test.before(async () => { ctx = await sharedEnv(); });
test.after(async () => { await ctx.dispose(); });
test.beforeEach(async () => {
  env = await ctx.fresh();
  await account(env, { email: HQ, role: "hq_owner", venue_id: null });
  await account(env, { email: VIEWER, role: "hq_viewer", venue_id: null });
  await account(env, { email: MINE, role: "venue_owner", venue_id: BAR });
  await account(env, { email: STAFF, role: "venue_manager", venue_id: BAR });
  await account(env, { email: THEIRS, role: "venue_owner", venue_id: OTHER });
  [hq, viewer, bar, manager, lab] = [await as(env, HQ), await as(env, VIEWER), await as(env, MINE), await as(env, STAFF), await as(env, THEIRS)];
});

let n = 0;
const cid = () => `cst${String(n += 1).padStart(32, "7")}`;
async function contest(over = {}) {
  const id = cid();
  await insert(env, "contests", { id, venue_id: BAR, kind: "bar", name: "Love Song", prompt: "Make a love song", prize_text: "Demo dinner", winner_method: "most_votes", status: "live", starts_at: PAST, ends_at: "2099-01-01T00:00:00.000Z", created_at: new Date().toISOString(), is_sample: 0, ...over });
  return id;
}
async function entered(contest_id, who, over = {}) {
  const s = await song(env, { name: who, title: `${who}'s song`, visibility: "public", ...over });
  await env.DB.prepare("UPDATE songs SET display_name = ?2 WHERE id = ?1").bind(s.id, who).run();
  return { ...s, entry: await entry(env, { contest_id, song_id: s.id, is_sample: over.is_sample ?? 0 }) };
}
const pin = (who, ref) => who.post("/api/venue/contest", { feature: ref });
const guest = async (id, path) => send(env, { path, cookies: { booth_pass: await passCookie(env, { c: id }) } });
const pinned = async (id) => (await guest(id, `/api/contest/state?contest=${id}`)).body.featured;
const sound = async (id) => (await guest(id, `/api/contest/audio?contest=${id}&featured=1`)).status;
const sql = (q, ...p) => env.DB.prepare(q).bind(...p).run();

test("the bar's owner pins one song to the contest page; it stays on the next contest and can be taken down", async () => {
  const first = await contest({ status: "ended" });
  const ava = await entered(first, "Ava");
  const next = await contest();
  const ben = await entered(next, "Ben");
  assert.equal(await pinned(next), null);
  assert.equal(await sound(next), 404);
  assert.equal((await pin(bar, ava.entry)).status, 200);
  assert.deepEqual(await pinned(next), { title: "Ava's song", name: "Ava" });
  assert.equal(await sound(next), 200);
  assert.equal((await pin(bar, ben.entry)).status, 200, "one song: the new one replaces it");
  assert.equal((await pinned(next)).name, "Ben");
  assert.equal((await pin(bar, null)).status, 200);
  assert.equal(await pinned(next), null);
  assert.equal(await sound(next), 404);
});

test("only the bar's owner or Top Barz marks it, and only a song of that bar", async () => {
  const id = await contest();
  const ava = await entered(id, "Ava");
  assert.equal((await pin(manager, ava.entry)).status, 403);
  assert.equal((await pin(lab, ava.entry)).status, 409, "another bar's song");
  assert.equal((await hq.post("/api/admin/song", { take: ava.take, action: "feature" })).status, 200);
  assert.equal((await pinned(id)).name, "Ava");
  assert.equal((await viewer.post("/api/admin/song", { take: ava.take, action: "unfeature" })).status, 403, "a viewer changes nothing");
  assert.equal((await pinned(id)).name, "Ava");
  assert.equal((await hq.post("/api/admin/song", { take: ava.take, action: "unfeature" })).status, 200);
  assert.equal(await pinned(id), null);
  assert.equal(await count(env, "venues", "id = ?1 AND featured_song_id IS NOT NULL", OTHER), 0);
});

test("a song that is private, deleted, or out of the running is never featured, and stops showing if it becomes so later", async () => {
  const id = await contest();
  const ava = await entered(id, "Ava");
  const changes = [
    ["made private", "UPDATE songs SET visibility = 'private' WHERE id = ?1", "UPDATE songs SET visibility = 'public' WHERE id = ?1", ava.id],
    ["deleted", `UPDATE songs SET deleted_at = '${PAST}' WHERE id = ?1`, "UPDATE songs SET deleted_at = NULL WHERE id = ?1", ava.id],
    ["no consent", "UPDATE contest_entries SET public_ok = 0 WHERE id = ?1", "UPDATE contest_entries SET public_ok = 1 WHERE id = ?1", ava.entry],
    ["disqualified", `UPDATE contest_entries SET disqualified_at = '${PAST}' WHERE id = ?1`, "UPDATE contest_entries SET disqualified_at = NULL WHERE id = ?1", ava.entry],
  ];
  for (const [what, take_away, give_back, key] of changes) {
    assert.equal((await pin(bar, ava.entry)).status, 200, what);
    await sql(take_away, key);
    assert.equal(await pinned(id), null, `${what}: gone from the page`);
    assert.equal(await sound(id), 404, `${what}: cannot be heard`);
    assert.equal((await bar.get("/api/venue/contest")).body.contest.featured, null, `${what}: gone from the bar`);
    await sql("UPDATE venues SET featured_song_id = NULL WHERE id = ?1", BAR);
    assert.equal((await pin(bar, ava.entry)).status, 409, `${what}: cannot be marked`);
    await sql(give_back, key);
  }
});

test("a made-up sample song is never featured on the real page", async () => {
  const real = await contest();
  const sample = await contest({ is_sample: 1 });
  const demo = await entered(sample, "Demo", { is_sample: 1 });
  assert.equal((await pin(bar, demo.entry)).status, 409);
  assert.equal(await pinned(real), null);
});

test("neither the guest nor the bar is told the song's private link or anyone's email", async () => {
  const id = await contest();
  const ava = await entered(id, "Ava");
  await pin(bar, ava.entry);
  const seen = JSON.stringify([(await guest(id, `/api/contest/state?contest=${id}`)).body, (await bar.get("/api/venue/contest")).body]);
  assert.ok(!seen.includes(ava.id), "the private link stays on the server");
  assert.ok(!seen.includes("@"), "no email");
});
