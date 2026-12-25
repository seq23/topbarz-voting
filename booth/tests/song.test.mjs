import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { passCookie, send } from "./helpers.mjs";
import { count, customer, sharedEnv } from "./journey.mjs";
import { verifyPass } from "../functions/_lib/core/auth.js";
import { sessionById, songBySession } from "../functions/_lib/session/db.js";
import { deliverSong } from "../functions/_lib/session/deliver.js";
import { cleanTitle, maskEmail, songEmail } from "../functions/_lib/session/rules.js";

let ctx, env, me, mail, mails, mailStatus;
test.before(async () => { ctx = await sharedEnv(); });
test.after(async () => { await ctx.dispose(); });
test.beforeEach(async () => {
  mails = []; mailStatus = 200;
  mail = http.createServer((req, res) => { let b = ""; req.on("data", (d) => { b += d; }); req.on("end", () => { mails.push(JSON.parse(b)); res.writeHead(mailStatus); res.end("{}"); }); });
  await new Promise((r) => mail.listen(0, "127.0.0.1", r));
  env = await ctx.fresh({ RESEND_API_KEY: "k", BOOTH_EMAIL_FROM: "booth@example.com", BOOTH_EMAIL_ALLOW: "marcus@example.com", BOOTH_RESEND_ENDPOINT: `http://127.0.0.1:${mail.address().port}` });
  me = await customer(env);
});
test.afterEach(async () => { mail.close(); });

async function kept({ upload = true, ...extra } = {}) {
  const s = await me.enter(extra);
  const { take } = (await me.take(s)).body;
  if (upload) { await me.upload(s, take, "vocal"); await me.upload(s, take, "mix"); }
  const song = (await me.post("/api/session/song", { session: s.session, take, title: "Last Call" })).body;
  return { ...s, take, song };
}
const sendIt = async (s) => (await me.post("/api/session/send", { session: s.session })).body;

test("KEEP IT makes one private song with a 32-byte id; choosing again keeps the link", async () => {
  const s = await kept();
  assert.match(s.song.song, /^[0-9a-f]{64}$/);
  const again = (await me.post("/api/session/song", { session: s.session, take: s.take, title: "New Name" })).body;
  assert.deepEqual([again.song, again.title], [s.song.song, "New Name"]);
  assert.equal(await count(env, "songs"), 1);
  assert.equal((await env.DB.prepare("SELECT visibility FROM songs").first()).visibility, "private");
  assert.equal((await me.take(s)).status, 409, "no more takes once a song is kept");
  assert.equal((await me.post("/api/session/song", { session: s.session, take: s.take, title: "  " })).status, 400);
});

test("the emailed link opens the song and its audio with no password, and only that song", async () => {
  const s = await kept();
  assert.equal((await sendIt(s)).status, "accepted");
  assert.equal(mails.length, 1);
  assert.match(mails[0].subject, /^TEST: /);
  const url = new URL(mails[0].text.match(/https:\/\/\S+/)[0]);
  const opened = await send(env, { path: url.pathname + url.search });
  assert.equal(opened.status, 302);
  const booth_pass = opened.headers.get("set-cookie").match(/booth_pass=([^;]+)/)[1];
  const as = (path) => send(env, { path, cookies: { booth_pass } });
  assert.equal((await as(url.pathname)).status, 200);
  const info = (await as(`${url.pathname}/info`)).body;
  assert.deepEqual([info.title, info.name, info.ready], ["Last Call", "Marcus", true]);
  assert.ok(!JSON.stringify(info).includes("@"), "no email on the page");
  const audio = await as(`${url.pathname}/audio?download=1`);
  assert.equal(audio.status, 200);
  assert.equal(audio.bytes.length, 8864);
  assert.match(audio.headers.get("content-disposition"), /attachment; filename="Last-Call-top-barz\.wav"/);
  assert.equal((await as(`/s/${"0".repeat(64)}`)).status, 403, "another song");
  assert.equal((await send(env, { path: `${url.pathname}/audio` })).status, 401, "no pass, no song");
  // The link still opens a week later, and not after its 30 days.
  const at = (days) => passCookie(env, { s: s.song.song }, new Date(Date.now() - days * 86400000), 30 * 86400);
  assert.equal((await send(env, { path: url.pathname, cookies: { booth_pass: await at(7) } })).status, 200);
  assert.equal((await send(env, { path: url.pathname, cookies: { booth_pass: await at(31) } })).status, 401);
});

test("the link that is really sent ends when song_link_days says, and never downloads another person's song", async () => {
  const DAY = 86400000;
  const passOf = (song) => new URL(song.url).searchParams.get("pass");
  const first = await kept();
  assert.ok(await verifyPass(env, passOf(first.song), new Date(Date.now() + 29 * DAY)), "still open on day 29");
  assert.equal(await verifyPass(env, passOf(first.song), new Date(Date.now() + 30 * DAY + 60000)), null, "closed after 30 days");
  await me.leave(first.session);
  await env.DB.prepare("UPDATE settings SET value = '2' WHERE key = 'song_link_days'").run();
  const second = await kept();
  assert.equal(await verifyPass(env, passOf(second.song), new Date(Date.now() + 2 * DAY + 60000)), null, "the setting is the limit");
  const cookies = { booth_pass: passOf(first.song) };
  assert.equal((await send(env, { path: `/s/${first.song.song}/audio?download=1`, cookies })).status, 200);
  for (const part of ["", "/info", "/audio?download=1"]) assert.equal((await send(env, { path: `/s/${second.song.song}${part}`, cookies })).status, 403, part);
});

test("a door code never opens a song", async () => {
  const s = await kept();
  assert.equal((await me.get(`/s/${s.code}`)).status, 404);
  assert.equal((await me.get(`/s/${s.code}/audio`)).status, 404);
});

test("'sent' only when the mail service accepts it; a failure can be tried again; twice never sends two", async () => {
  mailStatus = 500;
  const s = await kept();
  const failed = await sendIt(s);
  assert.deepEqual([failed.status, failed.sent], ["failed", false]);
  assert.equal((await env.DB.prepare("SELECT delivered_at FROM songs").first()).delivered_at, null);
  mailStatus = 200;
  const both = await Promise.all([sendIt(s), sendIt(s)]);
  assert.equal(both.filter((r) => r.sent).length, 1);
  assert.equal((await sendIt(s)).sent, true);
  assert.equal(mails.length, 2, "one failed, one accepted");
  assert.ok((await env.DB.prepare("SELECT delivered_at FROM songs").first()).delivered_at);
});

test("an address off the team list gets no email and is told so; no mail key is not 'sent' either", async () => {
  const s = await kept({ email: "stranger@example.org" });
  assert.deepEqual(await sendIt(s), { ok: true, status: "team_only", sent: false });
  assert.equal(mails.length, 0);
  await me.leave(s.session);
  delete env.RESEND_API_KEY;
  assert.equal((await sendIt(await kept())).status, "unconfigured");
});

test("asked for before the upload arrived: it goes out when the file lands, even after they left", async () => {
  const s = await kept({ upload: false });
  assert.equal((await sendIt(s)).status, "waiting_upload");
  await me.leave(s.session);
  assert.equal(mails.length, 0);
  await me.upload(s, s.take, "vocal");
  await me.upload(s, s.take, "mix");
  assert.equal(mails.length, 1);
  assert.equal((await env.DB.prepare("SELECT email_status FROM songs").first()).email_status, "accepted");
});

test("the next customer sees nothing of the last one", async () => {
  const s = await kept();
  await me.leave(s.session);
  assert.deepEqual(await me.current(), { ok: true, phase: "none" });
  assert.equal((await me.leave("ses_AAAAAAAAAAAAAAAA")).body.ended, false);
  const next = await me.enter({ name: "Dee" });
  assert.equal((await me.leave(s.session)).body.ended, false, "an old page cannot end the next person's session");
  const now = await me.current();
  assert.deepEqual([now.name, now.takes, now.song], ["Dee", [], null]);
  assert.notEqual(next.session, s.session);
});

test("titles, masks and the email's words are safe", () => {
  assert.equal(cleanTitle("  a\n b\u0000  "), "a b");
  assert.equal(cleanTitle("x".repeat(80)).length, 60);
  assert.equal(maskEmail("marcus@example.com"), "m•••@example.com");
  const m = songEmail({ name: "<b>", title: "<img src=x>", venue_name: "A & B", url: "https://booth.test/s/1", days: 30 });
  assert.ok(!m.html.includes("<img") && m.html.includes("A &amp; B"));
});

test("the file landing while Send is being handled still sends it, and never twice", async () => {
  const s = await kept();
  const song = await songBySession(env, s.session);
  const session = await sessionById(env, s.session);
  const read_before_the_file = { ...song, mix_key: null, email_status: null };
  const send = () => deliverSong(env, { song: read_before_the_file, session, origin: "https://booth.example" });
  assert.equal(await send(), "accepted");
  assert.equal(mails.length, 1);
  assert.equal(await send(), "sending");
  assert.equal(mails.length, 1);
});

