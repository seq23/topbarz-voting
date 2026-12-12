// The sign-up's extra questions, added from /team (Scooter, 11 Dec 2026: "having a way I can add a new
// input field if we need to"). Against a real local D1; how /join carries them is checked over HTTP too.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import * as party from "../functions/api/party/[[path]].js";
import { signTeamToken } from "../functions/_lib/team.js";
import { QUESTIONS_LIVE_MAX, liveQuestions, questionsBlock } from "../functions/_lib/questions.js";
import { call, freshIp, makeEnv } from "./helpers.mjs";

let env, dispose, editor, helper;
const member = async (email, may) => {
  const row = await env.DB.prepare("INSERT INTO team_members (email, added_at, words_editor) VALUES (?1, 1, ?2) RETURNING id").bind(email, may).first();
  return signTeamToken(env, row.id, Math.floor(Date.now() / 1000));
};
before(async () => { ({ env, dispose } = await makeEnv({ HOLIDAY_EVENT: "on" })); editor = await member("editor@example.com", 1); helper = await member("helper@example.com", 0); });
after(() => dispose());
const P = (p) => ({ path: p.split("/").filter(Boolean) });
const post = (route, body, token) => call(party.onRequest, env, { method: "POST", path: `/api/party/${route}`, body, token, ip: freshIp(), params: P(route) });
const get = (route, token) => call(party.onRequest, env, { path: `/api/party/${route}`, token, params: P(route) });
const signUp = (email, answers) => post("join", { name: "Ann Lee", phone: "(555) 010-2030", email, city: "Atlanta", instagram: "", website: "", agree_terms: true, answers });

test("only a words editor can see or change the questions", async () => {
  assert.equal((await get("team/questions", helper)).body.error, "words_not_yours");
  assert.equal((await post("team/questions", { label: "x" }, helper)).body.error, "words_not_yours");
  assert.equal((await get("team/questions")).status, 401);
  assert.deepEqual((await get("team/questions", editor)).body.questions, []);
});

test("an added question is asked on /join at once; a required one stops a sign-up without an answer", async () => {
  assert.equal((await post("team/questions", { label: "   " }, editor)).body.error, "question_empty");
  const a = await post("team/questions", { label: "  What song   are you\nsinging? ", required: true }, editor);
  assert.equal(a.status, 200);
  const q = a.body.questions[0];
  assert.deepEqual([q.label, q.required], ["What song are you singing?", true]);
  assert.match(questionsBlock(await liveQuestions(env)), /<script type="application\/json" id="tbz-questions">\[\{"id":\d+,"label":"What song are you singing\?","required":true\}\]<\/script>/);
  const none = await signUp("ann@example.com", {});
  assert.equal(none.status, 400);
  assert.deepEqual([none.body.error, none.body.field], ["answer_required", `q${q.id}`]);
  const long = await signUp("ann@example.com", { [q.id]: "x".repeat(301) });
  assert.equal(long.body.error, "answer_long");
  assert.equal((await signUp("ann@example.com", { [q.id]: "Jingle Bells", 9999: "ignored" })).status, 201);
  const line = await get("team/line", editor);
  const ann = line.body.sessions.flatMap((s) => s.guests).find((g) => g.email === "ann@example.com");
  assert.deepEqual(ann.answers, [{ label: "What song are you singing?", value: "Jingle Bells" }]);
});

test("a known email coming back keeps its answers: a stranger cannot change them", async () => {
  const q = (await get("team/questions", editor)).body.questions[0];
  await env.DB.prepare("UPDATE party_sessions SET status = 'out', done_at = 1 WHERE id IN (SELECT session_id FROM party_guests WHERE email = 'ann@example.com')").run();
  assert.equal((await signUp("ann@example.com", { [q.id]: "Changed by someone" })).status, 201);
  const row = await env.DB.prepare("SELECT value FROM party_answers WHERE question_id = ?1").bind(q.id).first();
  assert.equal(row.value, "Jingle Bells");
});

test("reworded, made optional, removed: removed is no longer asked, its answers stay in the download", async () => {
  const q = (await get("team/questions", editor)).body.questions[0];
  const b = await post(`team/questions/${q.id}`, { label: "Your song", required: false }, editor);
  assert.deepEqual([b.body.questions[0].label, b.body.questions[0].required], ["Your song", false]);
  assert.equal((await signUp("bo@example.com", {})).status, 201, "optional now");
  assert.equal((await post(`team/questions/${q.id}`, { remove: true }, editor)).body.questions.length, 0);
  assert.deepEqual(await liveQuestions(env), []);
  assert.equal((await post(`team/questions/${q.id}`, { remove: true }, editor)).body.error, "no_question");
  const csv = await get("team/export/line.csv", editor);
  const [head, ...rows] = String(csv.text ?? csv.body).trim().split("\r\n");
  assert.ok(head.endsWith(',"Your song"'), head);
  assert.ok(rows.some((r) => /,"?Jingle Bells"?$/.test(r)), "the answer is in the download");
});

test("the form stays short: no more than the limit of extra questions at once", async () => {
  for (let i = 0; i < QUESTIONS_LIVE_MAX; i++) assert.equal((await post("team/questions", { label: `Q${i}` }, editor)).status, 200);
  assert.equal((await post("team/questions", { label: "one too many" }, editor)).body.error, "questions_full");
});
