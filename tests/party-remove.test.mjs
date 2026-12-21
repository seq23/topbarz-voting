// "Remove from line" on /team (Scooter, 13 Dec 2026: "a red "Remove from line" button next to each guest
// who's waiting in the booth queue ... staff-only and let my team take someone out of the waiting line
// without marking them as done or changing the other queue actions"). Against a real local D1.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import * as party from "../functions/api/party/[[path]].js";
import { laneOf, lineOrder, parseStatusChange } from "../functions/_lib/party.js";
import { lineRows } from "../functions/_lib/party-export.js";
import { signTeamToken } from "../functions/_lib/team.js";
import { call, freshIp, makeEnv } from "./helpers.mjs";

let env, dispose;
before(async () => { ({ env, dispose } = await makeEnv({ HOLIDAY_EVENT: "on" })); });
after(async () => { await dispose(); });

const P = (p) => ({ path: p.split("/").filter(Boolean) });
const post = (route, body, { token } = {}) => call(party.onRequest, env, { method: "POST", path: `/api/party/${route}`, body, ip: freshIp(), token, params: P(route) });
const get = (route, { token } = {}) => call(party.onRequest, env, { path: `/api/party/${route}`, token, params: P(route) });
const guest = (name, email) => post("join", { name, phone: "(555) 010-2030", email, city: "Memphis", instagram: "", website: "", agree_terms: true });
async function teamToken(email = "crew@example.com") {
  const row = await env.DB.prepare("INSERT INTO team_members (email, added_at) VALUES (?1, ?2) ON CONFLICT (email) DO UPDATE SET removed_at = NULL RETURNING id").bind(email, Date.now()).first();
  return signTeamToken(env, row.id, Math.floor(Date.now() / 1000));
}
const sessionOf = async (email) => (await env.DB.prepare("SELECT session_id FROM party_guests WHERE email = ?1").bind(email).first()).session_id;
const move = async (email, from, status, token) => post(`team/sessions/${await sessionOf(email)}/status`, { status, from }, { token });
const lineOf = async (token) => (await get("team/line", { token })).body.sessions;
const placeOfEmail = async (token, email) => (await lineOf(token)).find((s) => s.guests.some((g) => g.email === email));

test("rules: removed is only ever to or from waiting; it is its own lane, never done, with no place", () => {
  assert.deepEqual(parseStatusChange({ status: "removed", from: "waiting" }), { ok: true, value: { status: "removed", from: "waiting" } });
  assert.deepEqual(parseStatusChange({ status: "waiting", from: "removed" }), { ok: true, value: { status: "waiting", from: "removed" } });
  for (const from of ["booth", "upload", "done"]) assert.equal(parseStatusChange({ status: "removed", from }).error, "remove_waiting_only", `never from ${from}`);
  for (const to of ["booth", "upload", "done"]) assert.equal(parseStatusChange({ status: to, from: "removed" }).error, "remove_waiting_only", `never straight to ${to}`);
  assert.equal(laneOf({ status: "waiting", done_at: null, removed_at: 5 }), "removed");
  assert.equal(laneOf({ status: "waiting", done_at: null, removed_at: null }), "waiting", "no removed_at: the four lanes exactly as before");
  assert.equal(laneOf({ status: "out", done_at: 9, removed_at: null }), "done");
  const g = [{ id: 1 }];
  const line = lineOrder([
    { id: 1, created_at: 1, status: "waiting", guests: g },
    { id: 2, created_at: 2, status: "waiting", removed_at: 10, guests: g },
    { id: 3, created_at: 3, status: "waiting", guests: g },
  ]);
  assert.deepEqual(line.map((s) => [s.id, s.lane, s.place]), [[1, "waiting", 1], [3, "waiting", 2], [2, "removed", null]], "the person behind moves up; the removed one has no place");
});

test("staff only: nobody without the team token can remove anyone (401 team_sign_in), and nothing changes", async () => {
  await guest("Nia Stone", "nia@example.com");
  const id = await sessionOf("nia@example.com");
  for (const token of [undefined, "v1.forged.token"]) {
    const res = await post(`team/sessions/${id}/status`, { status: "removed", from: "waiting" }, { token });
    assert.equal(res.status, 401);
    assert.equal(res.body.error, "team_sign_in");
  }
  const row = await env.DB.prepare("SELECT status, done_at, removed_at FROM party_sessions WHERE id = ?1").bind(id).first();
  assert.deepEqual({ ...row }, { status: "waiting", done_at: null, removed_at: null });
});

test("Remove from line: out of the waiting line, never done; everyone behind moves up; the guest's phone says so; Put back restores the place; every move a row", async () => {
  const token = await teamToken();
  await guest("Carla Diaz", "carla@example.com");
  await guest("Dee Park", "dee@example.com");
  await guest("Eli Moss", "eli@example.com");
  const keyOf = async (email) => (await env.DB.prepare("SELECT guest_key FROM party_guests WHERE email = ?1").bind(email).first()).guest_key;
  const before = { carla: (await placeOfEmail(token, "carla@example.com")).place, dee: (await placeOfEmail(token, "dee@example.com")).place, eli: (await placeOfEmail(token, "eli@example.com")).place };
  assert.deepEqual([before.dee - before.carla, before.eli - before.dee], [1, 1]);

  const res = await move("carla@example.com", "waiting", "removed", token);
  assert.equal(res.status, 200);
  assert.equal(res.body.session.status, "removed");
  const id = await sessionOf("carla@example.com");
  const row = await env.DB.prepare("SELECT status, done_at, removed_at, removed_by, take_id FROM party_sessions WHERE id = ?1").bind(id).first();
  assert.equal(row.status, "waiting", "the status column is untouched");
  assert.equal(row.done_at, null, "NOT marked done");
  assert.ok(row.removed_at > 0 && row.removed_by > 0, "who and when are kept");
  assert.equal(row.take_id, null, "on no recording");
  const carla = await placeOfEmail(token, "carla@example.com");
  assert.equal(carla.status, "removed");
  assert.equal(carla.place, null);
  assert.equal((await placeOfEmail(token, "dee@example.com")).place, before.carla, "the next person moves up into her place");
  assert.equal((await placeOfEmail(token, "eli@example.com")).place, before.dee);
  assert.ok(!(await lineOf(token)).some((s) => s.status === "done" && s.id === id), "not in Done");

  const me = await post("me", { guest_key: await keyOf("carla@example.com") });
  assert.equal(me.body.session.status, "removed", "her phone says she is not in line");
  assert.equal(me.body.session.place, null);

  // A removed person cannot be tapped into the booth (or anywhere) until put back, even by a stale phone.
  const stale = await move("carla@example.com", "waiting", "booth", token);
  assert.equal(stale.status, 409);
  assert.equal(stale.body.error, "changed");
  assert.equal(stale.body.status, "removed");
  assert.equal((await move("carla@example.com", "removed", "removed", token)).body.error, "same_status");
  assert.equal((await move("carla@example.com", "waiting", "removed", token)).status, 409, "a second remove from a stale phone is refused");

  const back = await move("carla@example.com", "removed", "waiting", token);
  assert.equal(back.status, 200);
  assert.equal(back.body.session.status, "waiting");
  assert.equal((await placeOfEmail(token, "carla@example.com")).place, before.carla, "Put back in line: her own place by sign-up time");
  assert.equal((await placeOfEmail(token, "dee@example.com")).place, before.dee);
  assert.equal((await move("carla@example.com", "removed", "waiting", token)).status, 409, "a stale put-back is refused");

  const events = (await env.DB.prepare("SELECT from_status, to_status, member_id FROM party_status_events WHERE session_id = ?1 ORDER BY id").bind(id).all()).results;
  assert.deepEqual(events.map((e) => `${e.from_status}>${e.to_status}`), ["waiting>removed", "removed>waiting"], "every remove and put-back is a row; refused taps write none");
  assert.ok(events.every((e) => e.member_id > 0));
});

test("Remove and Put back roll back when the audit write fails, and a retry records one event", async () => {
  const token = await teamToken();
  const email = "audit-test@example.com";
  assert.equal((await guest("Test Audit", email)).status, 201);
  const id = await sessionOf(email);
  const session = () => env.DB.prepare("SELECT status_at, removed_at, removed_by FROM party_sessions WHERE id = ?1").bind(id).first();
  const events = async () => (await env.DB.prepare("SELECT from_status, to_status FROM party_status_events WHERE session_id = ?1 ORDER BY id").bind(id).all()).results;
  const expected = [];

  for (const [from, to] of [["waiting", "removed"], ["removed", "waiting"]]) {
    const before = await session();
    await env.DB.prepare("CREATE TRIGGER reject_status_event BEFORE INSERT ON party_status_events BEGIN SELECT RAISE(ABORT, 'test audit failure'); END").run();
    try {
      assert.equal((await move(email, from, to, token)).status, 500);
      assert.deepEqual(await session(), before, `${from} to ${to} must roll back`);
      assert.deepEqual(await events(), expected);
    } finally {
      await env.DB.prepare("DROP TRIGGER reject_status_event").run();
    }

    assert.equal((await move(email, from, to, token)).status, 200);
    assert.equal((await move(email, from, to, token)).status, 409);
    expected.push({ from_status: from, to_status: to });
    assert.deepEqual(await events(), expected);
  }
});

test("only someone waiting: in the booth, at the upload station or done answers 409 remove_waiting_only and nothing changes", async () => {
  const token = await teamToken();
  await guest("Fay Lin", "fay@example.com");
  assert.equal((await move("fay@example.com", "waiting", "booth", token)).status, 200, "the other moves work as before");
  for (const from of ["booth"]) {
    const r = await move("fay@example.com", from, "removed", token);
    assert.equal(r.status, 409);
    assert.equal(r.body.error, "remove_waiting_only");
  }
  assert.equal((await move("fay@example.com", "booth", "upload", token)).status, 200);
  assert.equal((await move("fay@example.com", "upload", "removed", token)).body.error, "remove_waiting_only");
  assert.equal((await move("fay@example.com", "upload", "done", token)).status, 200);
  assert.equal((await move("fay@example.com", "done", "removed", token)).body.error, "remove_waiting_only");
  // A forged "from: waiting" for someone who is not waiting changes nothing either.
  const forged = await move("fay@example.com", "waiting", "removed", token);
  assert.equal(forged.status, 409);
  const row = await env.DB.prepare("SELECT status, removed_at FROM party_sessions WHERE id = ?1").bind(await sessionOf("fay@example.com")).first();
  assert.deepEqual({ ...row }, { status: "out", removed_at: null }, "still done, never removed");
});

test("a removed guest holds no place: Get back in line and a fresh sign-up both work, at the back; the download and directory say removed from line", async () => {
  const token = await teamToken();
  await guest("Gus Hale", "gus@example.com");
  await guest("Hana Cole", "hana@example.com");
  await guest("Ivy Ray", "ivy@example.com");
  const key = (await env.DB.prepare("SELECT guest_key FROM party_guests WHERE email = ?1").bind("gus@example.com").first()).guest_key;
  assert.equal((await post("rejoin", { guest_key: key })).status, 409, "while waiting, Get back in line is refused as before");
  assert.equal((await guest("Gus Hale", "gus@example.com")).status, 409, "while waiting, a second sign-up is refused as before");
  await move("gus@example.com", "waiting", "removed", token);

  const csv = await env.DB.prepare("SELECT g.name, s.status, s.done_at, s.removed_at FROM party_guests g JOIN party_sessions s ON s.id = g.session_id WHERE g.email = 'gus@example.com'").all();
  assert.equal(lineRows(csv.results)[0][8], "removed from line", "the line download's Now column");
  const file = await get("team/export/line.csv", { token });
  assert.match(String(file.text ?? file.body), /"Gus Hale".*"removed from line"/, "the real download says it too");

  const back = await post("rejoin", { guest_key: key });
  assert.equal(back.status, 201, "Get back in line works once removed");
  assert.equal(back.body.session.status, "waiting");
  const places = await lineOf(token);
  const waiting = places.filter((s) => s.status === "waiting");
  assert.equal(waiting[waiting.length - 1].guests[0].email, "gus@example.com", "at the back of the line");
  assert.ok(!places.some((s) => s.status === "removed" && s.guests.some((g) => g.email === "gus@example.com")), "no longer listed as removed");

  await move("hana@example.com", "waiting", "removed", token);
  const again = await guest("Hana Cole", "hana@example.com");
  assert.equal(again.status, 201, "a fresh sign-up with the same email works once removed");
  assert.equal(again.body.session.status, "waiting");
  const visits = (await env.DB.prepare("SELECT COUNT(*) AS n FROM party_visits v JOIN party_guests g ON g.id = v.guest_id WHERE g.email = 'hana@example.com'").first()).n;
  assert.equal(visits, 2, "the same record, the visit kept");
});
