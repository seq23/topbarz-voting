// Questions the team adds to the sign-up form on /join from /team (Scooter, 11 Dec 2026: "having a way I
// can add a new input field if we need to"). Each is one plain text box under the shipped ones (name,
// phone, email, city, Instagram), optional or required. The shipped boxes and the terms tick stay as
// they are: the booth, the texts and the songs depend on them.
// A removed question is no longer asked; what people already answered is kept and stays in the download.
import { HttpError } from "./http.js";
import { cleanWords } from "./words.js";

export const QUESTION_MAX = 120; // the question's own words
export const ANSWER_MAX = 300; // what a person may type
export const QUESTIONS_LIVE_MAX = 8; // a sign-up at a bar stays short

const LIVE_SQL = "SELECT id, label, required FROM join_questions WHERE removed_at IS NULL ORDER BY id";
const shape = (q) => ({ id: q.id, label: q.label, required: q.required === 1 });

// The questions /join asks now, [] when none or when the database does not answer: the sign-up never
// goes down over an extra question.
export async function liveQuestions(env) {
  try {
    return ((await env.DB.prepare(LIVE_SQL).all()).results ?? []).map(shape);
  } catch (err) {
    console.error("join questions unread", err?.message ?? String(err));
    return [];
  }
}
export async function questionsView(env) {
  return { questions: ((await env.DB.prepare(LIVE_SQL).all()).results ?? []).map(shape), max: QUESTIONS_LIVE_MAX };
}

// The answers in a sign-up ({ "<question id>": "<text>" }) against the questions asked now →
// { ok: true, value: [{ id, value }] } or the first problem, on the box it belongs to (field "q<id>").
// Answers to questions not asked are dropped.
export function parseAnswers(questions, raw) {
  const given = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const value = [];
  for (const q of questions) {
    const v = Object.hasOwn(given, String(q.id)) && typeof given[q.id] === "string" ? cleanWords(given[q.id]) : "";
    if (!v && q.required) return { ok: false, field: `q${q.id}`, error: "answer_required", message: `Answer "${q.label}".` };
    if (v.length > ANSWER_MAX) return { ok: false, field: `q${q.id}`, error: "answer_long", message: `"${q.label}": keep it to ${ANSWER_MAX} characters.` };
    if (v) value.push({ id: q.id, value: v });
  }
  return { ok: true, value };
}
// A new person's answers are written; a known email that comes back keeps what it already answered and
// only fills questions it never saw (the sign-up proves no email: a stranger must not change them).
export const answerSteps = (db, guestId, answers, at, known) => answers.map((a) => db.prepare(
  `INSERT INTO party_answers (guest_id, question_id, value, at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT (guest_id, question_id) DO ${known ? "NOTHING" : "UPDATE SET value = excluded.value, at = excluded.at"}`,
).bind(guestId, a.id, a.value, at));

// Every answer with its question's words, for the team (removed questions included).
export const ANSWERS_SQL = "SELECT a.guest_id, a.question_id, q.label, a.value FROM party_answers a JOIN join_questions q ON q.id = a.question_id ORDER BY a.question_id";
export const ASKED_SQL = "SELECT id, label FROM join_questions WHERE id IN (SELECT question_id FROM party_answers) OR removed_at IS NULL ORDER BY id";

const label = (raw) => {
  const t = typeof raw === "string" ? cleanWords(raw) : "";
  if (!t) throw new HttpError(400, "question_empty", "Type the question.", { field: "label" });
  if (t.length > QUESTION_MAX) throw new HttpError(400, "question_long", `Keep the question to ${QUESTION_MAX} characters (it is ${t.length}).`, { field: "label" });
  return t;
};
// POST /team/questions { label, required }: a new question, asked at once.
export async function addQuestion(env, member, body) {
  const live = (await env.DB.prepare("SELECT COUNT(*) AS n FROM join_questions WHERE removed_at IS NULL").first())?.n ?? 0;
  if (live >= QUESTIONS_LIVE_MAX) throw new HttpError(409, "questions_full", `The form already asks ${QUESTIONS_LIVE_MAX} extra questions. Remove one first.`);
  await env.DB.prepare("INSERT INTO join_questions (label, required, member_id, at) VALUES (?1, ?2, ?3, ?4)").bind(label(body?.label), body?.required === true ? 1 : 0, member.id, Date.now()).run();
  return questionsView(env);
}
// POST /team/questions/<id> { label, required } changes it; { remove: true } stops asking it.
export async function changeQuestion(env, member, id, body) {
  const q = await env.DB.prepare("SELECT id FROM join_questions WHERE id = ?1 AND removed_at IS NULL").bind(id).first();
  if (!q) throw new HttpError(404, "no_question", "That question is not on the form any more.");
  if (body?.remove === true) await env.DB.prepare("UPDATE join_questions SET removed_at = ?2 WHERE id = ?1").bind(id, Date.now()).run();
  else await env.DB.prepare("UPDATE join_questions SET label = ?2, required = ?3, member_id = ?4, at = ?5 WHERE id = ?1").bind(id, label(body?.label), body?.required === true ? 1 : 0, member.id, Date.now()).run();
  return questionsView(env);
}

// The questions as a data block /join's own script reads (never runs; "<" escaped).
export const questionsBlock = (qs) => `<script type="application/json" id="tbz-questions">${JSON.stringify(qs).replace(/</g, "\\u003c")}</script>`;
