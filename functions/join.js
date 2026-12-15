// GET /join — the QR sign-up page. While the party is on and someone has changed its words on /team
// (functions/_lib/words.js), the page carries them in a data block that public/js/join.js reads; the
// same for the team's extra sign-up questions (functions/_lib/questions.js).
// Nothing changed, or the party off: the page is served untouched.
import { holidayOn } from "./_lib/party.js";
import { freshPage, withParts } from "./_lib/parts.js";
import { liveQuestions, questionsBlock } from "./_lib/questions.js";
import { savedWords, wordsBlock } from "./_lib/words.js";

export const onRequest = async (context) => withParts(context, await joinPage(context));

async function joinPage(context) {
  const res = await freshPage(context);
  if (!holidayOn(context.env) || res.status !== 200 || !(res.headers.get("content-type") ?? "").includes("text/html")) return res;
  const [words, questions] = await Promise.all([savedWords(context.env, "join"), liveQuestions(context.env)]);
  const headers = new Headers(res.headers);
  headers.delete("content-length");
  headers.delete("etag");
  headers.set("cache-control", "no-cache");
  const page = new Response(res.body, { status: res.status, headers });
  const blocks = [Object.keys(words).length ? wordsBlock(words) : "", questions.length ? questionsBlock(questions) : ""].join("");
  if (!blocks) return page;
  return new HTMLRewriter().on("head", { element(el) { el.append(blocks, { html: true }); } }).transform(page);
}
