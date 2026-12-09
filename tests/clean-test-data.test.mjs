// scripts/clean-test-data.mjs (Scooter, 18 Nov 2026): test records only; the kept song, its group
// and its people are never touched; production is refused.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { NEVER_DELETE, selectTestRows, cleanTestData } from "../scripts/clean-test-data.mjs";
import { DEMO_CODE, DEMO_FILE } from "../scripts/demo-song.mjs";

const rows = {
  guests: [
    { id: 1, session_id: 10, name: "Test Ava k1", email: "first-run-ava-k1@example.com" },
    { id: 2, session_id: 10, name: "Test Bo k1", email: "first-run-bo-k1@example.com" },
    { id: 3, session_id: 11, name: "Jeff Gordon", email: "jeff@example.com" },
    { id: 4, session_id: 12, name: "E2E Demo", email: "demo@example.com" },
    { id: 5, session_id: 12, name: "Test Kim", email: "kim@example.com" }, // on the kept song's group: kept
    { id: 6, session_id: 13, name: "Real Person", email: "real@example.com" },
    { id: 7, session_id: 13, name: "Test Mo", email: "mo@example.com" }, // shares a group with a real person
  ],
  visits: [{ guest_id: 1, session_id: 10 }, { guest_id: 2, session_id: 10 }, { guest_id: 3, session_id: 11 }, { guest_id: 4, session_id: 12 }, { guest_id: 5, session_id: 12 }, { guest_id: 6, session_id: 13 }, { guest_id: 7, session_id: 13 }],
  tracks: [
    { id: 100, code: "4380", file_name: "Test - E2E Demo.mp3", party_session_id: 12 },
    { id: 101, code: "1111", file_name: "Test - Walk up k1.mp3", party_session_id: null },
    { id: 102, code: "2222", file_name: "Jingle.mp3", party_session_id: 10 },
    { id: 103, code: "3333", file_name: "Jeff.mp3", party_session_id: null },
    { id: 104, code: "4444", file_name: "Real song.mp3", party_session_id: 13 },
    { id: 105, code: "5555", file_name: "Odd one.mp3", party_session_id: null },
  ],
  people: [{ track_id: 100, email: "demo@example.com" }, { track_id: 100, email: "kim@example.com" }, { track_id: 103, email: "jeff@example.com" }, { track_id: 104, email: "real@example.com" }],
};

test("clean-test-data picks TEST-named records only (9 Dec 2026), and never the kept song, a song that stays or anyone on it", () => {
  const lone = { id: 8, session_id: 14, name: "Test Solo", email: "solo@example.com" };
  const p = selectTestRows({ ...rows, guests: [...rows.guests, lone], visits: [...rows.visits, { guest_id: 8, session_id: 14 }] }, { keep: ["4380"] });
  assert.deepEqual(p.missing, []);
  assert.deepEqual(p.guests.map((g) => g.id).sort(), [8], "a Test … sign-up no song keeps; never Jeff Gordon (not named Test), Test Kim (the kept group), Test Mo (a real group's song) or Test Ava and Bo (their song 2222 is not Test-named, so it stays, and they with it)");
  assert.deepEqual(p.sessionIds.sort(), [14], "a group goes only when every sign-up in it goes");
  assert.deepEqual(p.tracks.map((t) => t.code).sort(), ["1111"], "only the \"Test …\" file; never 4380 (kept, though Test-named), and never a song for its group's or its people's names (2222 is Test Ava's and Test Bo's, 3333 Jeff's)");
  assert.deepEqual(selectTestRows(rows, { keep: ["9999"] }).missing, ["9999"], "a kept song that is not there is reported, so nothing is written");
  // first-run's own run: only its tag (its files are "Test - … <tag>.mp3").
  const own = selectTestRows(rows, { tag: "k1" });
  assert.deepEqual([own.guests.map((g) => g.id).sort(), own.tracks.map((t) => t.code).sort()], [[], ["1111"]], "its walk-up goes; Test Ava and Bo stay while their song 2222 (not Test-named) stays");
  // Zero test records: nothing picked (and the script says so rather than pretend).
  const none = selectTestRows({ ...rows, guests: rows.guests.filter((g) => g.id === 6), visits: [], tracks: [rows.tracks[4]], people: [] }, { keep: [] });
  assert.deepEqual([none.guests.length, none.sessionIds.length, none.tracks.length], [0, 0, 0]);
});

// The three uploads a dry run on 9 Dec 2026 would have deleted for their group's names: never, even when
// their file is named "Test …" and everyone on them is a test sign-up.
test("clean-test-data never deletes uploads 494219264608, 556374617812 or 743729306987, nor their people or groups", () => {
  assert.deepEqual(NEVER_DELETE, ["494219264608", "556374617812", "743729306987"]);
  const g = [{ id: 60, session_id: 70, name: "Test Beat One", email: "b1@example.com" }, { id: 61, session_id: 71, name: "Test Beat Two", email: "b2@example.com" }];
  const t = NEVER_DELETE.map((code, i) => ({ id: 600 + i, code, file_name: i === 0 ? "Test - first-run beat.mp3" : `Beat ${i}.mp3`, party_session_id: i === 0 ? 70 : null }));
  const people = [{ track_id: 600, email: "b1@example.com", guest_id: 60 }, { track_id: 601, email: "b2@example.com", guest_id: 61 }];
  const p = selectTestRows({ guests: g, visits: [], tracks: [...t, { id: 699, code: "6999", file_name: "Test - Gone.mp3", party_session_id: null }], people }, { keep: [] });
  assert.deepEqual(p.tracks.map((x) => x.code), ["6999"], "only the other Test upload goes");
  assert.deepEqual([p.guests.length, p.sessionIds.length], [0, 0], "their Test-named people and groups stay with them");
});

test("clean-test-data refuses production, and a run with no kept song named", async () => {
  await assert.rejects(cleanTestData({ env: "production", db: "topbarz-voting" }, { keep: [] }), /REFUSED/);
  for (const argv of [["--env", "production", "--keep", "4380"], ["--env", "preview"]]) {
    let code = 0;
    try { execFileSync(process.execPath, ["scripts/clean-test-data.mjs", ...argv], { stdio: "pipe" }); } catch (err) { code = err.status; }
    assert.equal(code, 2, argv.join(" "));
  }
});

// first-run's self-clean failure read `failed: "error": {` (18 Nov 2026): the reason wrangler gave was lost.
test("a wrangler --json failure is reported by its own words, not its first line", async () => {
  const { wranglerJsonError } = await import("../scripts/lib/cf.mjs");
  const out = '\n{\n  "error": {\n    "text": "Authentication error [code: 10000]",\n    "notes": [{ "text": "Check the API token." }]\n  }\n}\n';
  assert.equal(wranglerJsonError(out), "Authentication error [code: 10000] | Check the API token.");
  assert.equal(wranglerJsonError("not json"), "");
  assert.equal(wranglerJsonError('[{"results":[]}]'), "");
});

// The permanent demo (Scooter, 1 Dec 2026: "Marked as a permanent demo so it isn't removed in the
// test-data cleanup"): its fixed code with its own file is kept with no --keep, and its singer with it.
// A "Test …" file on that code is no demo and goes as ever.
test("clean-test-data never removes the permanent demo song or its singer", () => {
  const demo = {
    guests: [{ id: 40, session_id: 50, name: "Test Demo Singer", email: "jingle.demo@example.com" }, { id: 41, session_id: 51, name: "Test Zed", email: "zed@example.com" }],
    visits: [],
    tracks: [
      { id: 300, code: DEMO_CODE, file_name: DEMO_FILE, party_session_id: 50 },
      { id: 301, code: "2734", file_name: "Test - Other.wav", party_session_id: null },
    ],
    people: [{ track_id: 300, email: "jingle.demo@example.com", guest_id: 40 }],
  };
  const p = selectTestRows(demo, { keep: [] });
  assert.deepEqual(p.tracks.map((t) => t.code), ["2734"], "the demo song stays");
  assert.deepEqual(p.guests.map((g) => g.id), [41], "its singer stays though Test-named");
  assert.deepEqual(p.kept.map((t) => t.code), [DEMO_CODE], "and the run reports it as kept");
  const impostor = { ...demo, tracks: [{ ...demo.tracks[0], file_name: "Test - Holiday Demo.wav" }, demo.tracks[1]] };
  assert.deepEqual(selectTestRows(impostor, { keep: [] }).tracks.map((t) => t.code).sort(), [DEMO_CODE, "2734"], "a test file on the fixed code is not the demo: it goes");
});
