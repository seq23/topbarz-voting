// On the NYE night the December 13 pages' own links go to where that night's pages are now: "Back to the
// vote" to /holiday-party, the privacy note to December's. The papers' words are untouched.
import { HOLIDAY_PATH, nyeOn } from "./party.js";

export function decemberLinks(env, response) {
  if (!nyeOn(env) || !(response.headers.get("content-type") ?? "").includes("text/html")) return response;
  const to = (href) => ({ element(el) { el.setAttribute("href", href); } });
  return new HTMLRewriter().on('main a[href="/"]', to(HOLIDAY_PATH)).on('a[href="/privacy"]', to("/privacy?holiday")).transform(response);
}
