// Where a sign-in may send a person: only a page of this same site, however the address is dressed up.
import test from "node:test";
import assert from "node:assert/strict";
import { makeEnv, send, gateCookie, GATE_PASSWORD, HQ_PASSWORD } from "./helpers.mjs";
import { safeNext } from "../functions/_lib/core/http.js";

const ORIGIN = "https://booth.test";
const LOGIN = `${ORIGIN}/login`;
const refused = (value) => assert.equal(safeNext(value, LOGIN), "/", JSON.stringify(value));

test("safeNext: a tab or any other control character is refused, wherever it sits", () => {
  refused("/\t/evil.example");
  refused("\t//evil.example");
  for (let c = 0; c < 0x20; c++) {
    refused(`/${String.fromCharCode(c)}/evil.example`);
    refused(`/booth/sample${String.fromCharCode(c)}`);
  }
  refused("/\x7f/evil.example");
});

test("safeNext: a backslash is refused", () => {
  for (const v of ["/\\evil.example", "\\\\evil.example", "/\\/evil.example", "/booth\\sample"]) refused(v);
});

test("safeNext: //host, a scheme, a relative path and a non-string are refused, also when dot segments hide the //", () => {
  for (const v of ["//evil.example", "///evil.example", "https://evil.example/", "javascript:alert(1)", "evil.example", "", " //evil.example",
    "/.//evil.example", "/..//evil.example", "/x/..//evil.example", "/%2e//evil.example", null, undefined, 7, `/${"a".repeat(300)}`]) refused(v);
});

test("safeNext: encoded forms are refused once decoded; still-encoded ones stay a path on this site", () => {
  for (const q of ["%2F%09%2Fevil.example", "%2F%0A%2Fevil.example", "%2F%0D%2Fevil.example", "%2F%00%2Fevil.example", "%2F%5Cevil.example", "%2F%2Fevil.example"]) {
    refused(new URLSearchParams(`next=${q}`).get("next"));
  }
  for (const v of ["/%09/evil.example", "/%2Fevil.example", "/%5Cevil.example", "/%252F%2509%252Fevil.example"]) {
    assert.equal(new URL(safeNext(v, LOGIN), LOGIN).origin, ORIGIN, v);
  }
});

test("safeNext: real pages keep their path, query and hash; an unreadable request address falls back", () => {
  for (const v of ["/", "/booth/sample", "/venue/songs?page=2&q=a%20b#top", "/pay/sample?next=//x", "/@evil.example"]) assert.equal(safeNext(v, LOGIN), v);
  assert.equal(safeNext("/booth/sample", "not a url"), "/");
});

test("login: a hostile next never leaves this site, at the gate, at the account step or after a wrong password", async () => {
  const { env, dispose } = await makeEnv();
  try {
    const cookies = { booth_gate: await gateCookie(env) };
    for (const next of ["/\t/evil.example", "/\\evil.example", "//evil.example", "/.//evil.example"]) {
      const label = JSON.stringify(next);
      const gate = await send(env, { method: "POST", path: "/login", form: { step: "gate", password: GATE_PASSWORD, next } });
      assert.equal(gate.status, 303, label);
      assert.equal(gate.headers.get("location"), "/booth/sample", label);
      const acct = await send(env, { method: "POST", path: "/login", cookies, form: { step: "account", email: "hq-owner@booth.invalid", password: HQ_PASSWORD, next } });
      assert.equal(acct.status, 303, label);
      assert.equal(acct.headers.get("location"), "/admin", label);
    }
    const wrong = await send(env, { method: "POST", path: "/login", form: { step: "gate", password: "nope", next: "/\t/evil.example" } });
    assert.equal(wrong.headers.get("location"), "/login?e=wrong&step=gate");
    const good = await send(env, { method: "POST", path: "/login", form: { step: "gate", password: GATE_PASSWORD, next: "/venue/songs?page=2" } });
    assert.equal(good.headers.get("location"), "/venue/songs?page=2");
  } finally { await dispose(); }
});
