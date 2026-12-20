// voting.topbarz.xyz sends every visit to the same page on voting.topbarz.com (Sequoia, 20 Dec 2026:
// "redirect everything to .com so there is no break in usage and flow and experience ... while leaving the
// possibility for .xyz to be re turned on in the future").
import assert from "node:assert/strict";
import { test } from "node:test";
import { canonicalRedirect, onRequest } from "../functions/_middleware.js";
import { REDIRECT_HOSTS, SITE_HOST } from "../public/js/site.js";

test(".xyz: every path and query lands on the same page on .com, temporary, never cached", () => {
  for (const path of ["/", "/team", "/join?x=1", "/track", "/listen/0123456789abcdef", "/#song", "/api/state", "/media/booth/a.mp3"]) {
    const res = canonicalRedirect(new Request(`https://voting.topbarz.xyz${path}`));
    assert.equal(res.status, 302, path);
    assert.equal(res.headers.get("location"), `https://${SITE_HOST}${new URL(`https://x${path}`).pathname}${new URL(`https://x${path}`).search}`);
    assert.equal(res.headers.get("cache-control"), "no-store");
  }
  assert.equal(canonicalRedirect(new Request("https://VOTING.TOPBARZ.XYZ/team")).status, 302, "any case");
});
test(".xyz: a POST keeps its method and body (307)", () => {
  const res = canonicalRedirect(new Request("https://voting.topbarz.xyz/api/voters", { method: "POST", body: "{}" }));
  assert.equal(res.status, 307);
  assert.equal(res.headers.get("location"), `https://${SITE_HOST}/api/voters`);
});
test(".com, pages.dev and previews are served as before", async () => {
  for (const host of [SITE_HOST, "topbarz-voting.pages.dev", "staging.topbarz-voting.pages.dev", "localhost"]) {
    assert.equal(canonicalRedirect(new Request(`https://${host}/team`)), null, host);
    let nexted = false;
    await onRequest({ request: new Request(`https://${host}/`), next: () => { nexted = true; return new Response("ok"); } });
    assert.ok(nexted, host);
  }
});
test("the switch: .xyz is the only redirected host, and .com never is", () => {
  assert.deepEqual(REDIRECT_HOSTS, ["voting.topbarz.xyz"]);
  assert.ok(!REDIRECT_HOSTS.includes(SITE_HOST));
});
