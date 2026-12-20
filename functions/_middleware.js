// Every visit to a host in REDIRECT_HOSTS (voting.topbarz.xyz) goes to the same path and query on the
// canonical address (Sequoia, 20 Dec 2026). GET and HEAD get 302; anything else gets 307, so a form or an
// upload keeps its method and body. Temporary on purpose: emptying REDIRECT_HOSTS in public/js/site.js turns
// .xyz back on as a twin, and no browser has kept the redirect. Every other host is served as before.
import { REDIRECT_HOSTS, SITE_ORIGIN } from "../public/js/site.js";

export function canonicalRedirect(request) {
  const url = new URL(request.url);
  if (!REDIRECT_HOSTS.includes(url.hostname.toLowerCase())) return null;
  const status = request.method === "GET" || request.method === "HEAD" ? 302 : 307;
  return new Response(null, { status, headers: { location: `${SITE_ORIGIN}${url.pathname}${url.search}`, "cache-control": "no-store" } });
}

export async function onRequest(context) {
  return canonicalRedirect(context.request) ?? context.next();
}
