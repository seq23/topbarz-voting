// Reactions under comments (Scooter, 14 Dec 2026): 😂 🔥 🙌, one of each per person per comment, a count
// each and never who, and apart from the vote: never in /api/state, the hearts, the tally or the exports.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import * as comments from "../functions/api/comments.js";
import * as likes from "../functions/api/likes.js";
import * as reactions from "../functions/api/reactions.js";
import * as state from "../functions/api/state.js";
import * as voters from "../functions/api/voters.js";
import { LIMITS } from "../functions/_lib/config.js";
import { REACTIONS } from "../public/js/reactions.js";
import { _resetStateMemo } from "../functions/api/state.js";
import { ROOT, acceptedBeforeLimit, addTrack, call, freshIp, makeEnv, signUp } from "./helpers.mjs";

let env, dispose, jane, omar, ann, commentId;
before(async () => {
  ({ env, dispose } = await makeEnv({ PARTS_ON: "reactions" }));
  await addTrack(env, "brian");
  jane = await signUp(env, voters, { name: "Jane Doe", email: "jane.react@example.com" });
  omar = await signUp(env, voters, { name: "Omar Lee", email: "omar.react@example.com" });
  ann = await signUp(env, voters, { name: "Ann Bell", email: "ann.react@example.com" });
  const posted = await call(comments.onRequest, env, { method: "POST", path: "/api/comments", token: jane.token, body: { track: "brian", text: "so good" } });
  commentId = posted.body.comment.id;
  assert.deepEqual(posted.body.comment.reactions, { laugh: 0, fire: 0, hands: 0 });
  assert.deepEqual(posted.body.comment.mine, []);
});
after(() => dispose());

const react = (who, body, ip = freshIp(), e = env) => call(reactions.onRequest, e, { method: "POST", path: "/api/reactions", token: who?.token, ip, body });
const read = (who, e = env) => call(comments.onRequest, e, { path: "/api/comments?track=brian", token: who?.token });

test("the three reactions, in their order, are the only ones the server takes", async () => {
  assert.deepEqual(REACTIONS.map((r) => r.emoji), ["😂", "🔥", "🙌"]);
  const bad = await react(omar, { comment: commentId, reaction: "heart", on: true });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error, "bad_reaction");
  const emoji = await react(omar, { comment: commentId, reaction: "🔥", on: true });
  assert.equal(emoji.status, 400);
});

test("a reaction is saved, counted, read back, and taken back; one of each per person", async () => {
  const one = await react(omar, { comment: commentId, reaction: "fire", on: true });
  assert.equal(one.status, 200);
  assert.deepEqual(one.body, { comment: commentId, reactions: { laugh: 0, fire: 1, hands: 0 }, mine: ["fire"] });
  // Again: still one (the state wanted, so a retry changes nothing).
  const again = await react(omar, { comment: commentId, reaction: "fire", on: true });
  assert.equal(again.body.reactions.fire, 1);
  await react(ann, { comment: commentId, reaction: "fire", on: true });
  await react(ann, { comment: commentId, reaction: "laugh", on: true });
  // Read back, as a reload would: the counts, and only the reader's own marked.
  const asOmar = await read(omar);
  assert.deepEqual(asOmar.body.comments[0].reactions, { laugh: 1, fire: 2, hands: 0 });
  assert.deepEqual(asOmar.body.comments[0].mine, ["fire"]);
  const asAnn = await read(ann);
  assert.deepEqual([...asAnn.body.comments[0].mine].sort(), ["fire", "laugh"]);
  const anon = await read(null);
  assert.deepEqual(anon.body.comments[0].mine, []);
  assert.equal(anon.headers.get("cache-control"), "no-store");
  // Taken back.
  const off = await react(omar, { comment: commentId, reaction: "fire", on: false });
  assert.deepEqual(off.body.reactions, { laugh: 1, fire: 1, hands: 0 });
  assert.deepEqual(off.body.mine, []);
  const offAgain = await react(omar, { comment: commentId, reaction: "fire", on: false });
  assert.equal(offAgain.body.reactions.fire, 1);
});

test("never who: no name, email, voter id or list of people in any reaction answer", async () => {
  const answers = [await react(omar, { comment: commentId, reaction: "hands", on: true }), await read(omar), await read(null)];
  for (const a of answers) {
    assert.doesNotMatch(a.text, /Ann|Omar|react@example|voter_id|"voters?"/);
  }
  const keys = Object.keys(answers[1].body.comments[0]).sort();
  assert.deepEqual(keys, ["created_at", "first_name", "gif", "id", "mine", "reactions", "text"]);
  // A forged token is nobody: no `mine`.
  const forged = await call(comments.onRequest, env, { path: "/api/comments?track=brian", token: "v2.2.9999999999.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" });
  assert.deepEqual(forged.body.comments[0].mine, []);
});

test("signing in is required, as for comments; a forged token is refused", async () => {
  const none = await react(null, { comment: commentId, reaction: "fire", on: true });
  assert.equal(none.status, 401);
  const forged = await react({ token: "v2.1.9999999999.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" }, { comment: commentId, reaction: "fire", on: true });
  assert.equal(forged.status, 401);
});

test("a hidden comment, an unknown one or a bad body takes no reaction", async () => {
  const hidden = await call(comments.onRequest, env, { method: "POST", path: "/api/comments", token: omar.token, body: { track: "brian", text: "to be hidden" } });
  await env.DB.prepare("UPDATE comments SET hidden = 1 WHERE id = ?1").bind(hidden.body.comment.id).run();
  assert.equal((await react(ann, { comment: hidden.body.comment.id, reaction: "fire", on: true })).body.error, "unknown_comment");
  assert.equal((await react(ann, { comment: 999999, reaction: "fire", on: true })).status, 404);
  assert.equal((await react(ann, { comment: "1", reaction: "fire", on: true })).body.error, "comment_required");
  assert.equal((await react(ann, { comment: commentId, reaction: "fire" })).body.error, "bad_on");
});

test("a flagged voter's reactions do not count", async () => {
  const before = (await read(null)).body.comments[0].reactions.laugh;
  await env.DB.prepare("UPDATE voters SET flagged = 1 WHERE email = 'ann.react@example.com'").run();
  assert.equal((await read(null)).body.comments[0].reactions.laugh, before - 1);
  await env.DB.prepare("UPDATE voters SET flagged = 0 WHERE email = 'ann.react@example.com'").run();
});

test("apart from the vote: reactions never change likes, /api/state or the ranking, and nothing that counts votes reads them", async () => {
  await call(likes.onRequest, env, { method: "POST", path: "/api/likes", token: jane.token, body: { track: "brian", liked: true } });
  _resetStateMemo();
  const s1 = await call(state.onRequest, env, { path: "/api/state" });
  await react(jane, { comment: commentId, reaction: "laugh", on: true });
  await react(omar, { comment: commentId, reaction: "laugh", on: true });
  _resetStateMemo();
  const s2 = await call(state.onRequest, env, { path: "/api/state" });
  const pick = (s) => s.body.tracks.map((t) => ({ slug: t.slug, likes: t.likes, comments: t.comments }));
  assert.deepEqual(pick(s2), pick(s1));
  assert.doesNotMatch(s2.text, /reaction|laugh|"fire"|"hands"/);
  // Nothing that counts votes or exports them names the table.
  const counters = ["functions/_lib/tally.js", "functions/api/state.js", "functions/api/likes.js", "scripts/export.mjs", "functions/api/party/[[path]].js"];
  for (const f of counters) {
    const file = path.join(ROOT, f);
    if (!fs.existsSync(file)) continue;
    assert.doesNotMatch(fs.readFileSync(file, "utf8"), /comment_reactions/, `${f} reads reactions`);
  }
});

test("the voting window: closed, the counts still show and nothing changes", async () => {
  const closedEnv = { ...env, VOTING_ENDS_AT: "2020-06-01T00:00:00Z" };
  const res = await react(omar, { comment: commentId, reaction: "hands", on: false }, freshIp(), closedEnv);
  assert.equal(res.status, 403);
  assert.equal(res.body.error, "voting_closed");
  const shown = await read(omar, closedEnv);
  assert.equal(shown.status, 200);
  assert.equal(shown.body.comments[0].reactions.hands, 1);
});

test("switched off, the route refuses by name and comments carry no reactions", async () => {
  const off = { ...env, PARTS_ON: "search analytics" };
  const res = await react(omar, { comment: commentId, reaction: "fire", on: true }, freshIp(), off);
  assert.equal(res.status, 404);
  assert.equal(res.body.error, "reactions_off");
  const list = await read(omar, off);
  assert.equal(list.body.comments[0].reactions, undefined);
  assert.equal(list.body.comments[0].mine, undefined);
});

test("taps are rate-limited per person, like likes", async () => {
  const ip = freshIp();
  const rae = await signUp(env, voters, { name: "Rae Fox", email: "rae.react@example.com" });
  const n = await acceptedBeforeLimit((i) => react(rae, { comment: commentId, reaction: "hands", on: i % 2 === 0 }, ip), LIMITS.reactionsPerVoter.max);
  assert.ok(n >= LIMITS.reactionsPerVoter.max && n <= 2 * LIMITS.reactionsPerVoter.max + 1, `accepted ${n}`);
});
