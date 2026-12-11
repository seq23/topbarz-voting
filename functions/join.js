// GET /join — the QR sign-up page. While the party is on and someone has changed its words on /team
// (functions/_lib/words.js), the page carries them in a data block that public/js/join.js reads.
// Nothing changed, or the party off: the page is served untouched.
import { holidayOn } from "./_lib/party.js";
import { savedWords, wordsBlock } from "./_lib/words.js";

export async function onRequest(context) {
  const res = await context.next();
  if (!holidayOn(context.env) || res.status !== 200 || !(res.headers.get("content-type") ?? "").includes("text/html")) return res;
  const words = await savedWords(context.env, "join");
  const headers = new Headers(res.headers);
  headers.delete("content-length");
  headers.delete("etag");
  headers.set("cache-control", "no-cache");
  const page = new Response(res.body, { status: res.status, headers });
  if (!Object.keys(words).length) return page;
  return new HTMLRewriter().on("head", { element(el) { el.append(wordsBlock(words), { html: true }); } }).transform(page);
}
