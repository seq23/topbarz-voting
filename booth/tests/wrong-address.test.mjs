// A wrong booth, pay, song or vote address is read by a person: it must be a page, never a line of data. Who may see what is unchanged.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT, makeEnv, send, gateCookie, passCookie } from "./helpers.mjs";

const NOPE = [["/booth/nope", "Booth not found"], ["/pay/nope", "Booth not found"], ["/vote/nope", "Vote not found"], [`/s/${"0".repeat(64)}`, "Song not found"], ["/s/not-a-song", "Song not found"]];
const isPage = (r) => /^text\/html/.test(r.headers.get("content-type")) && !r.text.includes('"ok"') && /noindex/.test(r.headers.get("x-robots-tag"));

test("past the gate, a wrong address is a 404 page with the way back to the booth list", async () => {
  const { env, dispose } = await makeEnv();
  try {
    const cookies = { booth_gate: await gateCookie(env) };
    for (const [address, heading] of NOPE) {
      const r = await send(env, { path: address, cookies });
      assert.equal(r.status, 404, address);
      assert.ok(isPage(r), `${address}: ${r.text.slice(0, 80)}`);
      assert.match(r.text, new RegExp(`<h1>${heading}</h1>`), address);
      assert.match(r.text, /<a href="\/">Go to the booth list<\/a>/, address);
      assert.match(r.text, /TEST MODE/, address);
    }
  } finally { await dispose(); }
});

test("a guest's pass for something that is not there gets the page without the staff's link", async () => {
  const { env, dispose } = await makeEnv();
  try {
    for (const [address, claim] of [["/pay/nope", { b: "nope" }], ["/s/abc123", { s: "abc123" }], ["/vote/c1", { c: "c1" }]]) {
      const r = await send(env, { path: address, cookies: { booth_pass: await passCookie(env, claim) } });
      assert.equal(r.status, 404, address);
      assert.ok(isPage(r), address);
      assert.doesNotMatch(r.text, /<a /, `${address}: a guest is never pointed at the staff password`);
    }
  } finally { await dispose(); }
});

test("without the gate a wrong address opens nothing more than before", async () => {
  const { env, dispose } = await makeEnv();
  try {
    for (const address of ["/booth/nope", "/nope"]) {
      const r = await send(env, { path: address });
      assert.equal(r.status, 302, address);
      assert.match(r.headers.get("location"), /^\/login/, address);
    }
    for (const address of ["/pay/nope", "/vote/nope", "/s/nope"]) assert.equal((await send(env, { path: address })).status, 401, address);
  } finally { await dispose(); }
});

test("a lookup that fails is not called 'not found': a 503 page that asks again by itself", async () => {
  const { env, dispose } = await makeEnv();
  try {
    const cookies = { booth_gate: await gateCookie(env) };
    const real = env.DB;
    const broken = /WHERE b\.slug|FROM contests c|AND g\.id = \?1/;
    env.DB = new Proxy(real, { get: (db, key) => (key === "prepare" ? (sql) => { if (broken.test(sql)) throw new Error("D1 is down"); return db.prepare(sql); } : Reflect.get(db, key).bind(db)) });
    for (const address of ["/booth/sample", "/pay/sample", `/vote/cst${"0".repeat(32)}`, `/s/${"0".repeat(64)}`]) {
      const r = await send(env, { path: address, cookies });
      assert.equal(r.status, 503, address);
      assert.ok(isPage(r), address);
      assert.match(r.text, /http-equiv="refresh" content="15"/, address);
      assert.doesNotMatch(r.text, /not found/i, address);
    }
  } finally { await dispose(); }
});

test("an address nothing answers: a person gets public/404.html, an API caller gets JSON", async () => {
  const { env, dispose } = await makeEnv();
  try {
    const notFound = fs.readFileSync(path.join(ROOT, "public/404.html"), "utf8"); // the asset server serves this file with a 404
    assert.match(notFound, /Page not found/);
    env.ASSETS = { fetch: async () => new Response(notFound, { status: 404, headers: { "content-type": "text/html; charset=utf-8" } }) };
    const cookies = { booth_gate: await gateCookie(env) };
    const person = await send(env, { path: "/nope", cookies });
    assert.equal(person.status, 404);
    assert.match(person.text, /Page not found/);
    const caller = await send(env, { path: "/api/nope", cookies });
    assert.equal(caller.status, 404);
    assert.deepEqual(caller.body, { ok: false, error: "not_found" });
  } finally { await dispose(); }
});
