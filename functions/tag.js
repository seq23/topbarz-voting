// GET /tag: the empty page Google's tag runs in, inside a one-pixel frame that public/js/analytics.js puts
// on the public pages. Why a frame (measured 14 Dec 2026 against the property's live settings): on the page
// itself Google's tag reported the sign-up form being started, the address of the page with its song code,
// and the private download link of a song. Here there is no form, no link and no song to read: it can only
// send what public/js/tag.js hands it. And only this page's policy lets Google in; every other page keeps
// the one in public/_headers.
import { partsOf } from "./_lib/parts.js";

// Google's own list for its tag (Tag Manager / GA4 content security policy guide), and nothing else.
export const TAG_POLICY = "default-src 'none'; script-src 'self' https://*.googletagmanager.com; connect-src https://*.google-analytics.com https://*.analytics.google.com https://*.googletagmanager.com; img-src https://*.google-analytics.com https://*.googletagmanager.com; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";

export function onRequest({ env, request }) {
  const plain = { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" };
  if (!partsOf(env, request).has("analytics")) return new Response("Not found", { status: 404, headers: plain });
  return new Response('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex"><title>Top Barz</title><script type="module" src="/js/tag.js"></script></head><body></body></html>', {
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache", "x-content-type-options": "nosniff", "referrer-policy": "strict-origin-when-cross-origin", "content-security-policy": TAG_POLICY },
  });
}
