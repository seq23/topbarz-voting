// GET /select: the static page (public/select.html) with the parts that are on (functions/_lib/parts.js).
// On the NYE night the page is marked, as /join is, so its script shows the way into the booth line:
// the front page's "Hear the beats" lands here, and a guest must be able to go on to /join.
import { nyeOn } from "./_lib/party.js";
import { freshPage, withParts } from "./_lib/parts.js";

export const onRequest = async (context) => withParts(context, await selectPage(context));

async function selectPage(context) {
  const res = await freshPage(context);
  if (!nyeOn(context.env) || res.status !== 200 || !(res.headers.get("content-type") ?? "").includes("text/html")) return res;
  const headers = new Headers(res.headers);
  headers.delete("content-length");
  headers.delete("etag");
  headers.set("cache-control", "no-cache");
  return new HTMLRewriter()
    .on("html", { element(el) { el.setAttribute("data-night", "nye"); } })
    .transform(new Response(res.body, { status: res.status, headers }));
}
