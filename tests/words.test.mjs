// The words editor on /team (Scooter, 11 Dec 2026: "i can change the text and it reflect once i hit
// save", for the sign-up page and the voting page). Against a real local D1; what the pages show over
// HTTP is in tests/smoke.mjs.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import * as party from "../functions/api/party/[[path]].js";
import { signTeamToken } from "../functions/_lib/team.js";
import { WORDS, savedWords, wordsBlock } from "../functions/_lib/words.js";
import { COPY as JOIN } from "../public/js/join-copy.js";
import { HOLIDAY } from "../public/js/party-copy.js";
import { call, makeEnv } from "./helpers.mjs";

let env, dispose, editor, helper;
const member = async (email, may) => {
  const row = await env.DB.prepare("INSERT INTO team_members (email, added_at, words_editor) VALUES (?1, 1, ?2) RETURNING id").bind(email, may).first();
  return signTeamToken(env, row.id, Math.floor(Date.now() / 1000));
};
before(async () => { ({ env, dispose } = await makeEnv({ HOLIDAY_EVENT: "on" })); editor = await member("editor@example.com", 1); helper = await member("helper@example.com", 0); });
after(() => dispose());
const P = { path: ["team", "words"] };
const read = (token) => call(party.onRequest, env, { path: "/api/party/team/words", token, params: P });
const save = (words, token = editor) => call(party.onRequest, env, { method: "POST", path: "/api/party/team/words", token, params: P, body: { words } });
const value = (res, key) => res.body.words.find((w) => w.key === key);

test("every box starts as the page's own shipped words, and fits its own limit", async () => {
  const res = await read(editor);
  assert.equal(res.status, 200);
  assert.equal(res.body.words.length, WORDS.length);
  for (const w of res.body.words) {
    assert.equal(typeof w.shipped, "string", w.key);
    assert.ok(w.shipped && w.shipped.length <= w.max, `${w.key} fits its limit`);
    assert.equal(w.value, w.shipped);
    for (const need of w.needs) assert.ok(w.shipped.includes(need), w.key);
  }
  assert.deepEqual(await savedWords(env, "join"), {});
});

test("what must match the official papers is not editable: the recording terms, the prize, the rules, the dates", async () => {
  const locked = [JOIN.termsLead, JOIN.termsLink, JOIN.agreeBefore, JOIN.agreeLink, JOIN.agreeAfter, JOIN.needAgree, HOLIDAY.prize, ...HOLIDAY.home.rules];
  for (const w of WORDS) assert.ok(!locked.includes(w.shipped), w.key);
  for (const key of ["join.agreeAfter", "vote.prize", "vote.rules", "vote.constructor", "__proto__x"]) assert.equal((await save({ [key]: "x" })).body.error, "words_unknown", key);
});

test("a save is live at once, is kept with who and when, and can be put back", async () => {
  const res = await save({ "join.headline": "  Jump  in\nline ", "vote.lede": "New top line" });
  assert.equal(res.status, 200);
  assert.deepEqual(await savedWords(env, "join"), { headline: "Jump in line" });
  assert.deepEqual(await savedWords(env, "vote"), { lede: "New top line" });
  assert.equal(value(res, "join.headline").changed, true);
  const change = res.body.changes.find((c) => c.key === "join.headline");
  assert.deepEqual([change.before, change.after, change.by], [JOIN.headline, "Jump in line", "editor@example.com"]);
  const same = await save({ "join.headline": "Jump in line" });
  assert.equal(same.body.changes.length, 2, "saving the same words again is not a change");
  const back = await save({ "join.headline": null, "vote.lede": HOLIDAY.home.lede });
  assert.equal(value(back, "join.headline").value, JOIN.headline);
  assert.equal(value(back, "vote.lede").changed, false, "the shipped words typed back are the original");
  assert.deepEqual(await savedWords(env, "vote"), {});
  assert.equal(back.body.changes.length, 4, "the log keeps every step");
});

test("a bad box is refused in words and saves nothing, not even the good boxes beside it", async () => {
  const good = { "join.send": "Count me in" };
  for (const [words, error] of [
    [{ ...good, "join.headline": "   " }, "words_empty"],
    [{ ...good, "join.headline": "x".repeat(81) }, "words_long"],
    [{ ...good, "join.placeN": "You are in line." }, "words_need"],
    [{ ...good, "join.headline": 7 }, "words_bad"],
    [{}, "words_missing"],
  ]) {
    const res = await save(words);
    assert.equal(res.status, 400, error);
    assert.equal(res.body.error, error);
  }
  assert.deepEqual(await savedWords(env, "join"), {});
});

test("only a member who may edit reads or saves; nobody else, signed in or not", async () => {
  for (const [token, status] of [[helper, 403], [undefined, 401]]) {
    assert.equal((await read(token)).status, status);
    assert.equal((await call(party.onRequest, env, { method: "POST", path: "/api/party/team/words", token, params: P, body: { words: { "join.send": "Hi" } } })).status, status);
  }
  const added = await env.DB.prepare("INSERT INTO team_members (email, added_at) VALUES ('new@example.com', 1) RETURNING words_editor").first();
  assert.equal(added.words_editor, 0, "someone added later starts without it");
});

test("words can never break a page: the data block cannot be closed, and an unread database leaves the shipped words", async () => {
  const block = wordsBlock({ headline: "</script><script>alert(1)</script>" });
  assert.equal(block.match(/<\/script>/g).length, 1);
  assert.equal(JSON.parse(block.replace(/^<script[^>]*>|<\/script>$/g, "")).headline, "</script><script>alert(1)</script>");
  assert.deepEqual(await savedWords({ DB: { prepare() { throw new Error("down"); } } }, "join"), {});
});
