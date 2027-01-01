// /track on one shared phone (the fresh-eyes review, 31 Dec 2026): the page's own script, driven against
// the real claim routes, on a bare stand-in for the DOM. The friend gets an empty name and an unticked box.
import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import * as booth from "../functions/api/booth/[[path]].js";
import { NYE_PRIVACY } from "../functions/_lib/party-privacy.js";
import { signTeamToken } from "../functions/_lib/team.js";
import { call, freshIp, makeEnv } from "./helpers.mjs";

class El {
  constructor(id = "") {
    this.id = id; this.value = ""; this.textContent = ""; this.hidden = false; this.checked = false; this.disabled = false;
    this.dataset = {}; this.style = { setProperty() {} }; this.on = {}; this.attrs = {}; this.wraps = {};
    this.classList = { add() {}, remove() {}, toggle() {}, contains: () => false };
  }
  addEventListener(type, fn) { (this.on[type] ??= []).push(fn); }
  fire(type) { for (const fn of this.on[type] ?? []) fn({ preventDefault() {}, target: this }); }
  setAttribute(k, v) { this.attrs[k] = v; }
  getAttribute(k) { return this.attrs[k] ?? null; }
  removeAttribute(k) { delete this.attrs[k]; }
  // The field or row around an input: one stand-in each, so hiding it can be read.
  closest(sel) { return (this.wraps[sel] ??= new El()); }
  append() {} prepend() {} replaceChildren() {} remove() {} focus() {} scrollIntoView() {} load() {} pause() {}
  querySelector() { return new El(); }
  querySelectorAll() { return []; }
}

test("a friend on the same phone claims under their own name, with an empty name and an unticked box", async (t) => {
  const { env, dispose } = await makeEnv({ HOLIDAY_EVENT: "on", PARTY_EVENT: "nye", CLAIM_FIRST: "on" });
  const row = await env.DB.prepare("INSERT INTO team_members (email, added_at, words_editor) VALUES ('lead@example.com', ?1, 1) RETURNING id").bind(Date.now()).first();
  const team = await signTeamToken(env, row.id, Math.floor(Date.now() / 1000));
  const up = await booth.onRequest({ request: new Request("https://voting.test/api/booth/tracks", { method: "POST", headers: { "cf-connecting-ip": freshIp(), "x-file-name": "Test%20Phone.mp3", "content-type": "audio/mpeg", "content-length": "1024", "x-party-take": "none", authorization: `Bearer ${team}` }, body: new Uint8Array(1024).fill(7) }), env, params: { path: ["tracks"] }, waitUntil: () => {} });
  const { code } = await up.json();

  // The page: every id in track.html, hidden where the HTML hides it.
  const html = fs.readFileSync(new URL("../public/track.html", import.meta.url), "utf8");
  const els = new Map([...html.matchAll(/<[^>]*\bid="([^"]+)"[^>]*>/g)].map(([tag, id]) => [id, Object.assign(new El(id), { hidden: /\shidden(?=[\s>])/.test(tag) })]));
  const store = new Map();
  // These stand-ins stay for the life of this file's process: the page may still have a timer of its own.
  const define = (k, value) => Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
  define("document", { getElementById: (id) => els.get(id) ?? null, querySelector: () => new El(), querySelectorAll: () => [], createElement: () => new El(), createElementNS: () => new El(), addEventListener() {}, dispatchEvent() {}, documentElement: new El(), body: new El(), head: new El(), cookie: "" });
  define("localStorage", { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) });
  define("location", { search: "", href: "https://voting.test/track", origin: "https://voting.test", pathname: "/track" });
  define("Audio", class extends El {});
  define("window", globalThis);
  const ip = freshIp();
  let pending = 0;
  define("fetch", async (url, init = {}) => {
    const { pathname } = new URL(url, "https://voting.test");
    if (!pathname.startsWith("/api/booth/")) return Response.json({ on: false });
    const path = pathname.slice("/api/booth/".length).split("/");
    pending++;
    try {
      const res = await call(booth.onRequest, env, { method: init.method ?? "GET", path: pathname, body: init.body ? JSON.parse(init.body) : undefined, ip, params: { path } });
      return Response.json(res.body, { status: res.status });
    } finally { pending--; }
  });
  // Putting the song away stops the page's own refresh timer, so this file ends even when a step fails.
  t.after(async () => { els.get("tbz-another").fire("click"); await dispose(); });

  const $ = (id) => els.get(id);
  const settle = async () => { for (let quiet = 0; quiet < 5;) { await new Promise((r) => setTimeout(r, 20)); quiet = pending ? 0 : quiet + 1; } };
  const go = async () => { $("tbz-code-form").fire("submit"); await settle(); };
  const nameShown = () => !$("tbz-name").closest(".field").hidden;
  const claimAs = async (name, email) => { $("tbz-name").value = name; $("tbz-email").value = email; $("tbz-agree").checked = true; await go(); };
  const people = async () => (await env.DB.prepare("SELECT claim_name FROM booth_people ORDER BY id").all()).results.map((p) => p.claim_name);

  await import("../public/js/track.js");
  $("tbz-code").value = code;
  await go();
  assert.ok(nameShown(), "an empty song asks for a name");
  await claimAs("Ava First", "ava@example.com");
  assert.equal($("tbz-found").hidden, false);
  assert.equal($("tbz-name").value, "", "the first name does not stay in the box");
  assert.equal($("tbz-not-you").hidden, false, "the opened song offers the claim to the next person");

  // "Enter another code", the same code again: the first person's song, still with the way out.
  $("tbz-another").fire("click");
  $("tbz-code").value = code;
  await go();
  assert.equal($("tbz-found").hidden, false);
  assert.equal($("tbz-not-you").hidden, false);

  $("tbz-not-you").fire("click");
  assert.equal($("tbz-found").hidden, true, "the first person's song is put away");
  assert.ok(nameShown());
  assert.deepEqual([$("tbz-code").value, $("tbz-name").value, $("tbz-email").value, $("tbz-agree").checked], [code, "", "", false]);
  await go();
  assert.deepEqual(await people(), ["Ava First"], "nothing is claimed with an empty form");
  await claimAs("Bo Friend", "bo@example.com");
  assert.deepEqual(await people(), ["Ava First", "Bo Friend"]);
});

// The same review: the page now takes a name, an email and the terms tick, so it links the privacy note, and
// the NYE note says what a claim keeps.
test("/track links the privacy note, and the NYE note covers claiming", () => {
  const html = fs.readFileSync(new URL("../public/track.html", import.meta.url), "utf8");
  assert.match(html, /<p class="foot-links">(?:(?!<\/p>)[\s\S])*<a href="\/privacy">Privacy note<\/a>/);
  const claiming = /<h2>When you claim a song after recording<\/h2>([\s\S]*?)<h2>/.exec(NYE_PRIVACY.html)?.[1] ?? "";
  for (const word of [/your name, your email, when you ticked it and which terms/, /No code is emailed/, /Top Barz team can see them/]) assert.match(claiming, word);
  assert.doesNotMatch(NYE_PRIVACY.html, /after entering the 6-digit code/, "a claimed song opens with its code and email");
});
