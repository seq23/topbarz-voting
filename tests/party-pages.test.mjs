// The holiday party's pages (Scooter, 17 Nov 2026, and his consolidated revision list of 18 Nov
// 2026): /join (one person each), /team (four lanes, the takes, the re-point), the song on /track
// (access for everyone with the code, the controls for everyone on the song, who last changed the entry, the three square buttons), the upload station on /booth, the gallery GIFs, the festive look with the partners' logos, the QR sign and the draft rules.
// Their pure rules (public/js/party-rules.js, imported as the browser imports it) and what the
// shipped files keep, show and refuse.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { joinQrSvg, JOIN_URL } from "../scripts/make-join-qr.mjs";
import {
  GUEST_KEY, LINE_POLL_MS, STATUS, TEAM_KEY, UNDO_MS, accessLine, andList, cleanContest, contestLine, flagWords, groupLabel, groupSmsHref, isTeamToken, joinPayload, moves, nextTwo, placeWords, recordings, TEAM_TABS, tabFromHash, dashboardCounts, directory, zoneLocalToMs, msToZoneLocal,
} from "../public/js/party-rules.js";
import { LANES, REMOVED } from "../functions/_lib/party.js";
import { COPY as JOIN } from "../public/js/join-copy.js";
import { COPY as TEAM } from "../public/js/team-copy.js";
import { COPY as TRACK } from "../public/js/track-copy.js";
import { HOLIDAY, notOpenWords } from "../public/js/party-copy.js";
import { CONTACT_INBOX, SITE_HOST } from "../public/js/site.js";
import { ROOT } from "./helpers.mjs";

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
// A paper's words as a reader sees them: the article's text without its own footer links, with the
// HTML entities and typographic quotes made plain, every run of space one space.
const plain = (t) => t.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/[●\u200b]/g, " ").replace(/\s+/g, " ").trim();
function paperText(rel) {
  const html = read(rel);
  const article = html.slice(html.indexOf('<article class="rules">'), html.indexOf("</article>")).replace(/<p class="foot-links">[\s\S]*?<\/p>/, "");
  // A link inside a sentence is part of the sentence (no space); every other tag is a break.
  return plain(article.replace(/<!--[\s\S]*?-->/g, "").replace(/<\/?a\b[^>]*>/g, "").replace(/<[^>]+>/g, " "));
}


test("individual sign-up (Scooter, 18 Nov 2026): one person, on their own phone, no codes, no group setup; every field checked; back in line with one tap once their song is up", () => {
  const ok = { name: " Jay ", phone: "555 010 2030", email: " Jay@Example.com ", city: "Brooklyn", instagram: "", agree: true };
  const one = joinPayload(ok);
  assert.equal(one.problem, null);
  assert.deepEqual(one.body, { name: "Jay", phone: "555 010 2030", email: "jay@example.com", city: "Brooklyn", instagram: "", agree_terms: true, website: "" });
  // The terms box (Scooter's final Guest Recording Terms, 9 Dec 2026: 18 or older, and the terms):
  // unticked, or anything but a real tick, stops the form on that box.
  for (const [field, patch] of [["name", { name: "" }], ["phone", { phone: "12" }], ["email", { email: "jay" }], ["city", { city: "" }], ["agree_terms", { agree: false }], ["agree_terms", { agree: "on" }]]) {
    const { problem } = joinPayload({ ...ok, ...patch });
    assert.equal(problem.field, field);
    assert.ok(JOIN[problem.key], `${problem.key} has words`);
  }
  assert.equal(joinPayload(ok, "bot.example").body.website, "bot.example", "the honeypot goes to the server");
  const join = read("public/js/join.js");
  const html = read("public/join.html");
  assert.match(html, /<input type="checkbox" id="tbz-join-agree" required[^>]*><label for="tbz-join-agree" id="tbz-join-agree-label"><\/label>/, "the terms box is on the form with its label");
  assert.match(join, /agree: els\.agree\.checked/, "and its tick is what the form sends");
  // The box's words are the terms' own sign-up text, word for word, with the terms one tap away.
  assert.equal(JOIN.agreeBefore + JOIN.agreeLink + JOIN.agreeAfter, "I am 18 or older. I have read and agree to the Top Barz guest recording terms, including the recording, photo/video and marketing permissions described above.");
  assert.ok(read("public/holiday-terms.html").includes(`“${JOIN.agreeBefore + JOIN.agreeLink + JOIN.agreeAfter}”`), "the same words the terms page quotes");
  assert.match(join, /const termsLink = \(text\) => h\("a", \{ href: "\/holiday-terms", target: "_blank", rel: "noopener", text \}\);/, "the terms open in a new tab, the form keeps what was typed");
  assert.match(join, /\$\("tbz-join-agree-label"\)\.replaceChildren\(COPY\.agreeBefore, termsLink\(COPY\.agreeLink\), COPY\.agreeAfter\);/);
  assert.match(join, /els\.termsLead\.replaceChildren\(`\$\{COPY\.termsLead\} `, termsLink\(COPY\.termsLink\)\);/, "and are linked above the box");
  assert.ok(!/21 or older|over_21|over21/.test(join + html + JSON.stringify(JOIN) + read("public/js/party-rules.js")), "the draft's 21+ is gone from the sign-up");
  for (const href of ["/holiday-rules", "/holiday-terms", "/privacy"]) assert.ok(html.includes(`<a href="${href}">`), `the sign-up's footer links ${href}`);
  assert.ok(!/session_code|group code|\?group=|tbz-join-code|tbz-join-move|tbz-join-size|Pass the phone/i.test(join + html + JSON.stringify(JOIN)), "no group codes and no group setup anywhere on the sign-up");
  for (const [f, ac] of [["name", "name"], ["phone", "tel"], ["email", "email"], ["city", "address-level2"]]) assert.match(html, new RegExp(`id="tbz-join-${f}"[^>]*autocomplete="${ac}"`), `${f}: the person's own phone fills in their own details`);
  // After a session ends, one tap puts the same person back in line, and the page says so.
  assert.match(html, /<button type="button" id="tbz-join-again" class="btn" hidden><\/button>/);
  assert.match(join, /els\.again\.hidden = s\.status !== "done" && s\.status !== "removed";/, "Get back in line shows once their song is done, or once the team took them out of the line");
  assert.match(join, /api\("\/api\/party\/rejoin", \{ method: "POST", body: \{ guest_key: app\.key \}/);
  assert.equal(JOIN.again, "Get back in line");
});

test("the group's place, the team's four lanes and the two at the top of the line", () => {
  assert.deepEqual(Object.keys(STATUS), [...LANES, REMOVED], "the page and the server have the same lanes, and the removed one (Scooter, 13 Dec 2026)");
  assert.equal(placeWords(JOIN, { status: "booth" }), JOIN.placeNow);
  assert.equal(placeWords(JOIN, { status: "waiting", place: 1 }), "You're next. Stay close.");
  assert.equal(placeWords(JOIN, { status: "waiting", place: 4 }), "You're number 4 in line.");
  assert.equal(placeWords(JOIN, { status: "upload" }), JOIN.placeUpload);
  assert.equal(placeWords(JOIN, { status: "done" }), JOIN.placeDone);
  assert.deepEqual(moves("waiting"), ["booth", "removed"], "waiting: into the booth, or Remove from line (Scooter, 13 Dec 2026)");
  assert.deepEqual(moves("removed"), ["waiting"], "removed: only Put back in line");
  assert.equal(placeWords(JOIN, { status: "removed" }), JOIN.placeRemoved, "a removed guest is told they are not in line");
  assert.match(read("public/js/join.js"), /els\.doneTitle\.textContent = s\.status === "removed" \? COPY\.removedTitle : COPY\.doneTitle;/, "and the heading above it never says they are in line");
  assert.equal(STATUS.removed.tone, "stop", "Remove from line is the red button");
  assert.deepEqual(moves("booth"), ["upload", "waiting"], "red takes a person out of the booth to the upload station");
  assert.deepEqual(moves("upload"), ["done", "booth"]);
  assert.deepEqual(moves("done"), ["upload"], "a group marked done by mistake goes back to the upload station");
  const s = (id, status) => ({ id, status });
  const { next, after, inBooth } = nextTwo([s(1, "booth"), s(5, "upload"), s(2, "waiting"), s(3, "waiting"), s(4, "waiting")]);
  assert.deepEqual([next.id, after.id, inBooth.map((x) => x.id)], [2, 3, [1]], "a group at the upload station is not in the booth");
  assert.equal(groupLabel(["Jay", "Mo", "Kim"]), "Jay, Mo & Kim");
  assert.ok(LINE_POLL_MS <= 5000, "the line refreshes at least every 5 s");
  assert.equal(UNDO_MS, 10000, "Undo stays for 10 s");
  const team = read("public/js/team.js");
  assert.match(team, /els\.upload\.replaceChildren\(\s*\.\.\.station\.map\(\(x, i\) => takeCard\(x\.t, x\.people, \{ title: i === 0 \? COPY\.nextUpload : COPY\.laterUpload, contact: true \}\)\),/, "the upload station shows each recording whole, the engineer's next one first, with contacts to check");
  // The recordings (Scooter, 19 Nov 2026: one after another is still one song) and the green tap's question.
  const g = (first_name) => ({ first_name });
  const sess = (id, status, take_id, name) => ({ id, status, take_id, guests: [g(name)] });
  const takes = [{ id: 7, opened_at: "2026-12-14T02:00:00Z", closed: false, uploaded: false }, { id: 6, opened_at: "2026-12-14T01:00:00Z", closed: true, uploaded: false }, { id: 5, opened_at: "2026-12-14T00:00:00Z", closed: true, uploaded: true }];
  const line = [sess(1, "upload", 7, "Carlos"), sess(2, "booth", 7, "Scooter"), sess(3, "upload", 6, "Ana"), sess(4, "done", 5, "Old"), sess(9, "waiting", null, "Next")];
  assert.deepEqual(recordings(takes, line).map((r) => [r.t.id, r.people.map((x) => x.id), r.inBooth]), [[6, [3], false], [7, [1, 2], true]], "oldest first; one being recorded (someone in the booth), one at the station; uploaded ones are gone");
  // No "same song?" question any more (Sequoia, 9 Dec 2026): the page has no such helper and never asks.
  assert.ok(!/songQuestion|which_song|sameSong/.test(read("public/js/team.js") + read("public/js/party-rules.js")), "the green tap never asks about the previous song");
  // The dashboard (Sequoia, 9 Dec 2026: "a dashboard with quick links and directory").
  assert.deepEqual(TEAM_TABS, ["dashboard", "line", "songs", "gallery", "more"]);
  assert.deepEqual(["", "#line", "#LINE", "#window", "#downloads", "#nope", null].map((h) => tabFromHash(h)), [{ tab: "dashboard", section: null }, { tab: "line", section: null }, { tab: "line", section: null }, { tab: "more", section: "window" }, { tab: "more", section: "downloads" }, { tab: "dashboard", section: null }, { tab: "dashboard", section: null }], "a quick link opens its tab; anything else is the dashboard");
  const nowMs = Date.parse("2026-12-14T02:30:00Z");
  const counts = dashboardCounts({ sessions: line, takes, songs: [{ uploaded_at: new Date(nowMs - 60_000).toISOString(), entered: true }, { uploaded_at: "2026-12-01T00:00:00Z", entered: false }], now: nowMs });
  assert.deepEqual(counts, { waiting: 1, booth: 1, station: 1, songsToday: 1, inVote: 1 }, "waiting, in the booth, recordings at the upload station, songs today, songs in the vote");
  assert.deepEqual(dashboardCounts(), { waiting: 0, booth: 0, station: 0, songsToday: 0, inVote: 0 }, "empty is zeros, never a crash");
  assert.equal(dashboardCounts({ sessions: [...line, { id: 99, status: "removed", guests: [] }], takes, now: nowMs }).waiting, 1, "someone removed from the line is not counted as waiting");
  assert.equal(TEAM.dirWhere.removed, "removed from line", "the directory says where a removed person is");
  const guests = [{ id: 1, name: "Jeff Beats", email: "jeff@gmail.com", phone: "(404) 555-0101" }, { id: 2, name: "Scooter Taylor", email: "s@x.co", phone: "" }];
  const dir = { guests, sessions: [{ status: "booth", guests: [{ id: 1 }] }], songs: [{ code: "TBZ1", members: [{ guest_id: 1 }, { guest_id: 2 }] }] };
  assert.deepEqual(directory(dir, "jef").map((x) => [x.name, x.status, x.codes]), [["Jeff Beats", "booth", ["TBZ1"]]], "part of a name finds them, with where they are and their song's code");
  assert.deepEqual(directory(dir, "555-01").map((x) => x.id), [1], "part of a phone number");
  assert.deepEqual(directory(dir, "S@X").map((x) => x.id), [2], "part of an email, any case");
  assert.deepEqual(directory(dir, "55").map((x) => x.id), [], "two digits are too few to search phones");
  assert.equal(directory(dir, "").length, 2, "an empty search lists everyone");
  // The voting window is typed as the official rules say it: the opening in Eastern time, the close in Pacific time.
  assert.equal(new Date(zoneLocalToMs("2026-12-13T12:00", "America/New_York")).toISOString(), "2026-12-13T17:00:00.000Z", "12 PM EST is 17:00 UTC");
  const PT = "America/Los_Angeles";
  assert.equal(new Date(zoneLocalToMs("2026-12-13T12:00", PT)).toISOString(), "2026-12-13T20:00:00.000Z", "12 PM PST is 20:00 UTC");
  assert.equal(new Date(zoneLocalToMs("2026-12-17T23:59", PT)).toISOString(), "2026-12-18T07:59:00.000Z", "11:59 PM PST on 17 Dec is 07:59 UTC on 18 Dec");
  assert.equal(new Date(zoneLocalToMs("2026-07-01T12:00", PT)).toISOString(), "2026-07-01T19:00:00.000Z", "summer is PDT");
  assert.equal(new Date(zoneLocalToMs("2026-11-01T03:00", PT)).toISOString(), "2026-11-01T11:00:00.000Z", "the morning the clocks go back");
  assert.equal(msToZoneLocal(Date.parse("2026-12-18T07:59:00Z"), PT), "2026-12-17T23:59", "and back again for the form");
  assert.ok(Number.isNaN(zoneLocalToMs("17 Dec", PT)) && msToZoneLocal(NaN, PT) === "", "a bad value is nothing, never a date");
  assert.match(read("public/team.html"), /<ol id="tbz-team-upload" class="line"><\/ol>/);
  assert.match(read("public/team.html"), /<ol id="tbz-team-booth" class="line"><\/ol>/, "the booth is its own lane");
  assert.equal(andList(["Jeff", "John", "Scooter"]), "Jeff, John and Scooter");
  assert.equal(flagWords(TEAM, ["test", "stale"]), `${TEAM.flagTest} · ${TEAM.flagStale}`);
  assert.equal(flagWords(TEAM, []), "");
});

test("Text them: every number in the group, the words filled in, Messages on the team's own phone; a computer gets none", () => {
  const phones = ["+1 (555) 010-2030", "5550104050"];
  const ios = groupSmsHref("ios", phones, TEAM.textMessage);
  assert.equal(ios, `sms:/open?addresses=+15550102030,5550104050&body=${encodeURIComponent(TEAM.textMessage)}`);
  assert.equal(groupSmsHref("ios", [phones[0]], "Hi"), "sms:+15550102030&body=Hi");
  assert.equal(groupSmsHref("android", phones, "Hi"), "sms:+15550102030,5550104050?body=Hi");
  assert.equal(groupSmsHref("desktop", phones, "Hi"), null);
  assert.equal(groupSmsHref("ios", ["call me"], "Hi"), null);
  assert.equal(TEAM.textMessage, "You're up at the Top Barz booth! Come on in.");
});

test("the song on /track (Scooter, 18 and 19 Nov 2026): everyone with the code sees who has access; everyone on the song has the controls; the line says who last entered or withdrew it; no group confirmation; a song that cannot go in says so in neutral words", () => {
  const c = cleanContest({ on: true, rules_url: "https://evil.example", title: "Sleigh", entered: false, closed: false, ticked: false, ticked_by: null, step: "not_entered", manager: "Jeff", you: { performer: true, manager: false, can_manage: true, signed_up: true }, access: ["Jeff", "John", "Scooter"], people: [{ first_name: "Jeff", email: "x@y.co" }, { first_name: "John", you: true }], blocked: "nope", vote_url: "https://evil.example/" });
  assert.equal(c.rules_url, "/holiday-rules", "the rules link is always our own page");
  assert.equal(c.vote_url, "/", "View Contest only ever opens this site's voting page");
  assert.equal(cleanContest({ on: true, vote_url: "/#sleigh-bars" }).vote_url, "/#sleigh-bars", "at the song, when it is in");
  assert.equal(cleanContest({ on: true, vote_url: "//evil.example" }).vote_url, "/");
  assert.equal(c.blocked, null);
  assert.ok(!("manager" in c) && !("manager" in c.you), "no manager: the controls are everyone's on the song");
  assert.ok(!JSON.stringify(c).includes("@"), "no email gets through");
  assert.ok(!("confirmed" in c) && !("group" in c), "no group confirmation any more");
  assert.equal(accessLine(TRACK, c.access), "Jeff, John and Scooter have access to this song.");
  assert.equal(accessLine(TRACK, ["Jeff"]), "Jeff has access to this song.");
  assert.equal(accessLine(TRACK, []), TRACK.accessNobody);
  // Who last changed it, with the time in the phone's own clock.
  const clock = () => "9:42 PM";
  const at = "2026-12-14T02:42:00.000Z";
  assert.equal(contestLine(TRACK, cleanContest({ on: true, entered: true, ticked: true, ticked_by: "Carlos", changed: { action: "entered", by: "Carlos", at } }), clock), "Entered by Carlos at 9:42 PM: it's in the vote.");
  assert.equal(contestLine(TRACK, cleanContest({ on: true, changed: { action: "withdrawn", by: "Ken", at } }), clock), "Withdrawn by Ken at 9:42 PM. Anyone on the song can enter it again, and its votes are kept.");
  assert.equal(contestLine(TRACK, cleanContest({ on: true, changed: { action: "sideways", by: "Ken", at } }), clock), TRACK.contestNotYet, "an unknown change is not shown");
  assert.equal(contestLine(TRACK, c), TRACK.contestNotYet);
  assert.equal(contestLine(TRACK, { ...c, entered: true, ticked: true, ticked_by: "Jeff" }), "Entered by Jeff: it's in the vote.");
  // Neutral words, never policy framing (Scooter, 18 Nov 2026).
  assert.equal(contestLine(TRACK, cleanContest({ on: true, blocked: "scooter_taylor" })), "This song was recorded as a test entry for this preview, so it is not eligible for the vote.");
  assert.equal(contestLine(TRACK, cleanContest({ on: true, blocked: "test_file_in_production", production: true })), TRACK.notEligible);
  assert.equal(contestLine(TRACK, { ...c, blocked: "pulled_by_team" }), TRACK.contestPulled);
  for (const v of Object.values(TRACK)) assert.ok(!/standing|rule says|policy|Scooter Taylor/i.test(String(v)), `no policy framing: ${v}`);
  assert.equal(cleanContest({ on: false }), null, "no contest, no box");
  assert.equal(cleanContest(undefined), null);
  const html = read("public/track.html");
  assert.match(html, /<input type="checkbox" id="tbz-contest-box">/);
  assert.ok(!/id="tbz-contest-box"[^>]*checked/.test(html), "unticked by default");
  assert.ok(!/tbz-confirm-(row|box)/.test(html), "the confirmed-with-your-group box is gone");
  assert.match(html, /id="tbz-access"/);
  assert.match(html, /id="tbz-on-song"/);
  assert.match(html, /<a id="tbz-view-contest" class="btn" href="\/" hidden><\/a>/, "View Contest, hidden until the party is on");
  const js = read("public/js/track.js");
  assert.match(js, /h\("a", \{ href: "\/holiday-rules", target: "_blank", rel: "noopener", text: COPY\.contestRules \}\)/);
  assert.match(js, /els\.access\.textContent = c \? accessLine\(COPY, c\.access\) : "";/, "the access list is shown to everyone with the code");
  assert.match(js, /els\.contestBox\.closest\("\.contest-check"\)\.hidden = !manages;/, "everyone on the song gets the box (a listener does not)");
  // The three buttons (Scooter, 19 Nov 2026): small and square while the party is on; off, the page as before.
  assert.match(js, /els\.actions\.classList\.toggle\("is-square", Boolean\(c\)\);/);
  assert.match(js, /els\.download\.textContent = c \? COPY\.downloadSong : COPY\.download;/);
  assert.match(js, /els\.share\.textContent = c \? COPY\.shareSong : COPY\.share;/);
  assert.match(js, /els\.viewContest\.hidden = !c;\s*if \(c\) els\.viewContest\.href = c\.vote_url;/);
  assert.deepEqual([TRACK.downloadSong, TRACK.shareSong, TRACK.viewContest], ["Download Song", "Share Song", "View Contest"], "his labels");
  assert.match(read("public/css/site.css"), /\.found-actions\.is-square \.btn \{[^}]*border-radius: 0;/, "square, not ovals");
  assert.match(js, /els\.artRow\.hidden = Boolean\(c\) && !manages;/, "and the artwork");
  assert.match(js, /els\.titleForm\.hidden = !\(manages && c\.ticked\);/, "the title comes up once Enter is ticked");
  assert.match(js, /const flipContest = \(\) => sendContest\(els\.contestBox\.checked \? \{ enter: true, agree: true \} : \{ enter: false \}, els\.contestBox\);/, "a tick sends the rules agreement");
  assert.ok(!/group_confirmed|confirmBox/.test(js));
  assert.match(js, /for \(const el of \[els\.publicRow, els\.publicNote, els\.publicGroup, els\.voteRow, els\.voteNote\]\) el\.hidden = Boolean\(c\);/, "while the party is on, no Make public switch and no vote switch");
  assert.match(js, /els\.listenOnly\.hidden = !c \|\| performer \|\| Boolean\(app\.track\?\.locked\) \|\| !app\.track\?\.you\.verified;/, "a verified listener of a song they can hear is told they can hear and download; never on a locked song or before the code (9 Dec 2026)");
  assert.ok(!/guest_key|GUEST_KEY|ownKey/.test(js), "the entry does not need the sign-up phone's key");
  assert.match(js, /app\.contestTimer = setTimeout\(refreshContest, LINE_POLL_MS\);/, "and the status refreshes by itself");
});

test("what each page keeps on the phone: the guest's key, the team's token and its own email; never a guest's details", () => {
  assert.equal(GUEST_KEY, "tbz.party.guest");
  assert.equal(TEAM_KEY, "tbz.team");
  const join = read("public/js/join.js");
  assert.deepEqual([...join.matchAll(/localStorage\.(\w+)\(([^)]*)\)/g)].map((m) => `${m[1]}(${m[2]})`), ["getItem(GUEST_KEY)", "setItem(GUEST_KEY, k)", "removeItem(GUEST_KEY)"]);
  const team = read("public/js/team.js");
  assert.deepEqual([...team.matchAll(/localStorage\.(\w+)\(([^)]*?)\)(?=[;) ,])/g)].map((m) => m[1]), ["getItem", "setItem", "removeItem"]);
  assert.match(team, /localStorage\.setItem\(TEAM_KEY, JSON\.stringify\(\{ token, email: me \}\)\)/, "the token and the member's own email");
  for (const js of [join, team]) assert.ok(!/sessionStorage|document\.cookie|indexedDB/.test(js));
  assert.ok(isTeamToken(`t1.12.${"1".repeat(10)}.${"a".repeat(64)}`) && !isTeamToken("v1.12.abc"));
});

test("the team's page: every change asks first and can be undone; no swipe can change anything; the upload goes to the recording the ambassador's taps made", () => {
  const team = read("public/js/team.js");
  assert.ok(!/touchstart|touchend|touchmove|pointerdown|swipe/i.test(team), "no gestures on the team's page");
  assert.match(team, /onclick: \(\) => ask\(s, to\)/, "a status button only asks");
  assert.match(team, /els\.confirmYes\.addEventListener\("click", \(\) => \{\s*const p = app\.pending;\s*closeModal\(els\.confirm\);\s*if \(p\?\.act\) \{ app\.pending = null; p\.act\(\); \}\s*else if \(p\?\.song\) pullSong\(p\.song, p\.pulled, \{ undoable: true \}\);\s*else if \(p\) change\(p\.s, p\.s\.status, p\.to, \{ undoable: true \}\);\s*\}\);/, "Yes makes the change (a person's status with no song question, or a song in or out of the vote with Undo)");
  assert.ok(!/confirmAlt|confirm-alt/.test(team + read("public/team.html")), "no second button: the green tap never offers \"same song\" (Sequoia, 9 Dec 2026)");
  assert.ok(!/which_song/.test(team), "the server never asks which song, so the page has nothing to ask (Sequoia, 9 Dec 2026)");
  assert.match(team, /els\.confirmNote\.textContent = \[to === "removed" \? COPY\.confirmRemoveNote : null, \.\.\.flagged\.map\(\(g\) => COPY\.confirmFlagged/, "a flagged sign-up is named with its email and phone before it moves, and Remove from line says they are not marked done");
  assert.match(team, /onclick: \(\) => openRepoint\(s\)/, "Change who's on it opens the re-point, which asks for a note");
  assert.ok(!/askAssign|askRemove|assignGroup|removePerson/.test(team), "no picking a group at upload and no per-person remove: the re-point replaces them");
  // The booth sends the recording it showed; a page that went stale is refused, never mis-attached.
  const boothJs = read("public/js/booth.js");
  // The engineer confirms the names first (Scooter, 19 Nov 2026), and the upload carries what was confirmed.
  assert.match(boothJs, /if \(party\) xhr\.setRequestHeader\("x-party-take", confirmed\);/);
  assert.match(boothJs, /if \(party && !confirmed\) \{ askFirst\(file\); return; \}/, "nothing goes up before the engineer answers on the page");
  assert.match(boothJs, /app\.asking = next \? \{ key: next\.key, sig: stationSig\(next\) \} : \{ key: "none", sig: "" \};/, "the key as it was when asked");
  // A stale page is refused by the server and the file is HELD, never sent again by itself.
  assert.match(boothJs, /else if \(body\.error === "take_changed"\) \{ app\.busy = false; hold\(file, null, COPY\.sessionGone\); loadGroups\(\); \}/);
  // "Wait for the names" / "Not them" hold the file (Scooter, 20 Nov 2026), and a held file is only ever ASKED about again.
  assert.match(boothJs, /if \(file\) hold\(file, refused, notThem \? COPY\.confirmGroupHeld : COPY\.walkUpHeld\);/);
  assert.match(boothJs, /if \(askAboutHeld\(app\.held, next, \{ busy: app\.busy, asking: app\.state === "walkup" \}\)\) askFirst\(app\.held\.file, \{ again: true \}\);/);
  assert.equal((boothJs.match(/upload\(file, \{ confirmed: key \}\)/g) ?? []).length, 1, "one place sends a confirmed upload: the Yes button");
  assert.ok(!/upload\(app\.held/.test(boothJs), "a held file is never uploaded without the engineer's Yes");
  assert.match(boothJs, /els\.walkupText\.textContent = next \? `\$\{lead\}\$\{COPY\.confirmGroup\.replace\("\{file\}", file\.name\)\.replace\("\{names\}", next\.names\)\} \$\{COPY\.confirmGroupNote\}` : COPY\.walkUpConfirm;/, "the names to confirm, or with nobody at the station the walk-up question, on the page");
  assert.match(boothJs, /els\.walkupGo\.addEventListener\("click", \(\) => \{ const file = app\.lastFile; const key = app\.asking\?\.key \?\? "none"; app\.asking = null; app\.lastFile = null; upload\(file, \{ confirmed: key \}\); \}\);/);
  assert.match(read("public/upload.html"), /<div id="tbz-walkup" class="walkup" role="alert" hidden>[\s\S]*id="tbz-walkup-pick"[\s\S]*id="tbz-walkup-go"/);
  for (const f of ["booth.js", "track.js", "team.js", "join.js", "app.js"]) assert.ok(!/window\.(confirm|alert|prompt)\(/.test(read(`public/js/${f}`)), `${f}: no browser pop-up`);
  assert.match(team, /els\.undo\.addEventListener\("click", \(\) => \{\s*const u = app\.undo;\s*els\.toast\.hidden = true;\s*app\.undo = null;\s*if \(u\?\.act\) u\.act\(\);\s*else if \(u\?\.song\) pullSong\(u\.song, u\.pulled, \{ undoable: false \}\);\s*else if \(u\) change\(u\.s, u\.from, u\.to, \{ undoable: false \}\);\s*\}\);/);
  assert.match(team, /onclick: \(\) => askSong\(s, true\)/, "Take out of the vote only asks");
  assert.match(team, /onclick: \(\) => askSong\(s, false\)/, "Put back only asks");
  assert.match(team, /els\.confirmNo\.focus\(\);/, "the keyboard lands on Cancel, so Enter never changes a status by mistake");
  for (const k of ["empty", "unreachable", "loading", "firstRun", "headline"]) assert.ok(TEAM[k], k);
  assert.equal(TEAM.empty, "Nobody in line yet. Put the QR sign up and the first sign-up shows here.");
  assert.match(read("public/team.html"), /<meta name="robots" content="noindex">/);
});

test("the partners: white marks made from the files Scooter sent, named with \"&\", one row under the Top Barz logo, each sized by weight within 20 to 46 px; the prize and the papers are Scooter's final ones; preview only", async () => {
  assert.deepEqual(HOLIDAY.partners.map((p) => p.name), ["Google Flow Music", "Dick & Jane's", "Blitz & Bubbles"], "each mark's alt text is its name");
  for (const p of HOLIDAY.partners) {
    assert.ok(p.desktop >= 20 && p.desktop <= 46 && p.mobile >= 20 && p.mobile <= 46, `${p.name}: ${p.mobile}/${p.desktop} px`);
    assert.ok(fs.existsSync(path.join(ROOT, "public", p.src)), p.src);
  }
  assert.ok(new Set(HOLIDAY.partners.map((p) => p.desktop)).size > 1, "by visual weight, not one matching height");
  // White marks: every pixel white (no inverted image), the mark carried by transparency.
  const sharp = (await import("sharp")).default;
  const { LOGOS } = await import("../scripts/make-partner-logos.mjs");
  for (const l of LOGOS) {
    const file = path.join(ROOT, "public/img/partners", `${l.name}.png`);
    const { data, info } = await sharp(file).raw().toBuffer({ resolveWithObject: true });
    assert.equal(info.channels, 4);
    let opaque = 0;
    for (let i = 0; i < data.length; i += 4) { assert.ok(data[i] === 255 && data[i + 1] === 255 && data[i + 2] === 255, `${l.name}: white only`); if (data[i + 3] > 128) opaque++; }
    assert.ok(opaque > 1000, `${l.name}: the mark is there`);
    const shown = HOLIDAY.partners.find((p) => p.src === `/img/partners/${l.name}.png`);
    assert.deepEqual([shown.width, shown.height], [info.width, info.height], `${l.name}: the page reserves the mark's real size`);
  }
  // Scooter, 19:44Z 17 Nov 2026: "use this Blitz & Bubbles logo instead of the one in my last email.
  // It's already white". The committed mark is that file (wide, 782 x 270), never the first one.
  assert.equal(LOGOS.find((l) => l.name === "blitz-and-bubbles").ink, "white");
  const { checkSource, REPLACED } = await import("../scripts/make-partner-logos.mjs");
  const blitz = LOGOS.find((l) => l.name === "blitz-and-bubbles");
  assert.equal(blitz.sha1, "0007630642b891488423bb0b4d39a8a686cd16fc", "made from the 19:44Z file");
  assert.ok(REPLACED["blitz-and-bubbles"].includes("a11f567a4d9634309c8499162b06c1abf80e7a19"), "the first file is named as replaced");
  for (const l of LOGOS) assert.match(l.sha1, /^[0-9a-f]{40}$/, `${l.name}: its source is pinned`);
  assert.throws(() => checkSource(blitz, Buffer.from("not his file")), /REFUSED blitz-and-bubbles/, "any other bytes are refused");
  assert.deepEqual((({ width, height }) => [width, height])(await sharp(path.join(ROOT, "public/img/partners/blitz-and-bubbles.png")).metadata()), [782, 270]);
  const festive = read("public/js/festive.js");
  assert.match(festive, /top\.querySelector\("\.logo"\)\?\.after\(partnerRow\(\)\);/, "the row sits under the Top Barz logo");
  assert.match(festive, /if \(on\) dressUp\(\);/, "off, the page is exactly as it was");
  const css = read("public/css/site.css");
  assert.match(css, /\.partners-row img \{ display: block; height: var\(--h-phone\); width: auto; opacity: 0\.9; \}/);
  assert.match(css, /\.logo img \{ width: 116px; \}/, "the Top Barz logo keeps its size (116 px wide, about 102 px tall)");
  assert.ok(!/culturecon/i.test(JSON.stringify(HOLIDAY)), "no CultureCon in the party's words");
  assert.match(HOLIDAY.home.lede, /JUMP IN THE BOOTH/);
  // The site's prize line: Sequoia's first email's words ("prize is discounted brunch at dick & jane courtesy
  // of Blitz & Bubbles"; her ruling of 10 Dec 2026), the same as Scooter's terms, section 6.
  assert.equal(HOLIDAY.prize, "Prize: a discounted brunch at Dick & Jane's, courtesy of Blitz & Bubbles.");
  // The papers are left as he wrote them: the next Blitz & Bubbles event IS at Dick & Jane's (her ruling of 10 Dec).
  assert.ok(paperText("public/holiday-terms.html").includes("a discounted brunch at Dick & Jane's, courtesy of Blitz & Bubbles"), "his terms: the same prize");
  assert.ok(paperText("public/holiday-rules.html").includes("The prize is a discounted brunch at the next Blitz & Bubbles event"), "his rules: the prize as he wrote it");
  assert.ok(paperText("public/holiday-rules.html").includes("will announce the winner by Monday, December 21, 2026."), "the winner is announced by Mon 21 Dec (her ruling)");
  assert.ok(!/December 17, 2026\./.test(paperText("public/holiday-rules.html").replace("closes Thursday, December 17, 2026, at 11:59 p.m.", "")), "no announcement on the closing day left");
  assert.ok(!/bar tab/i.test(JSON.stringify(HOLIDAY)), "no promised prize anywhere");
  assert.match(festive, /prize\.textContent = HOLIDAY\.prize;/, "the page writes it in place of CultureCon's prize");
  assert.match(read("functions/index.js"), /\.on\('section\[aria-labelledby="tbz-prize-title"\] p', text\(HOLIDAY\.prize\)\)/, "and so does the server, before any script runs");
  assert.ok(!/Dick and Jane|Blitz and Bubbles/.test(JSON.stringify(HOLIDAY) + read("public/holiday-rules.html") + read("functions/_lib/party-privacy.js")), "the names are written with \"&\"");
  for (const page of ["public/holiday-rules.html", "public/holiday-terms.html"]) {
    assert.match(read(page), /<meta name="robots" content="noindex">/, page);
    assert.ok(!/DRAFT|\[Open:/i.test(read(page)), `${page}: no draft words left`);
  }
  assert.match(read("functions/holiday-terms.js"), /if \(holidayOn\(context\.env\)\) return withParts\(context, await freshPage\(context\)\);/, "the terms too");
  // CultureCon's own rules and entry page (another prize) send people to the holiday rules while the party is on.
  for (const f of ["functions/rules.js", "functions/entry.js"]) {
    assert.match(read(f), /if \(!holidayOn\(context\.env\)\) return (?:context\.next\(\)|withParts\(context, await freshPage\(context\)\));\n  return new Response\(null, \{ status: 302, headers: \{ location: "\/holiday-rules"/, `${f}: off as before; on, to /holiday-rules`);
  }
  assert.match(read("functions/holiday-rules.js"), /if \(holidayOn\(context\.env\)\) return withParts\(context, await freshPage\(context\)\);/, "served only where the party is on");
});

test("Scooter's final Official Rules and Guest Recording Terms (9 Dec 2026) are on the site word for word", () => {
  // The two changes to his rules, both in section 5, Sequoia's rulings of 10 Dec 2026: the winner
  // announcement date ("make the winner announcement Mon Dec 21") and the tie-break sentence ("yes add the
  // tie-break line"). Every other word is his.
  // The third, the domain move of 18 Dec 2026 (topbarz.xyz expired and is parked; topbarz.com is live): the voting
  // website and the contact address in his two papers are the ones in public/js/site.js. His .txt files keep his
  // words; the pages say where the site and the inbox are now. Nothing else of his changes.
  const moved = (t, hosts, inboxes) => {
    assert.equal(t.split("voting.topbarz.xyz").length - 1, hosts, "his paper names the voting website this many times");
    assert.equal(t.split("info@topbarz.xyz").length - 1, inboxes, "his paper names the contact address this many times");
    return t.replaceAll("voting.topbarz.xyz", SITE_HOST).replaceAll("info@topbarz.xyz", CONTACT_INBOX);
  };
  const ruling = (rel, t) => {
    if (!rel.endsWith("official-rules.txt")) return moved(t, 0, 1);
    const parts = t.split("announce the winner by Thursday, December 17, 2026.");
    assert.equal(parts.length, 2, "his rules name the announcement date once (section 5)");
    const tie = "No unpublished tie-break or replacement-winner rule will be introduced after voting begins.";
    assert.equal(t.split(tie).length, 2, "his section 5 sentence the tie-break follows");
    return moved(parts.join("announce the winner by Monday, December 21, 2026.").replace(tie, `${tie} If two or more eligible tracks tie for the most valid votes, the tied track that was entered first wins.`), 2, 1);
  };
  for (const [page, source] of [["public/holiday-rules.html", "docs/holiday-papers/official-rules.txt"], ["public/holiday-terms.html", "docs/holiday-papers/guest-recording-terms.txt"]]) {
    const want = ruling(source, plain(read(source)));
    const got = paperText(page);
    if (got !== want) {
      let i = 0;
      while (i < want.length && got[i] === want[i]) i++;
      assert.fail(`${page} differs from ${source} at character ${i}: page "${got.slice(i, i + 60)}" vs his "${want.slice(i, i + 60)}"`);
    }
  }
  // What the site says elsewhere agrees with them: 18 or older, the window, the prize.
  const rules = paperText("public/holiday-rules.html");
  assert.ok(rules.includes("Entrants must be 18 or older."));
  assert.ok(rules.includes("Voting opens Sunday, December 13, 2026, at 12:00 p.m. Eastern Time and closes Thursday, December 17, 2026, at 11:59 p.m. Pacific Time."));
});

test("the QR sign encodes exactly the sign-up address, and the committed SVG is what the generator makes", async () => {
  assert.equal(JOIN_URL, `https://${SITE_HOST}/join`);
  assert.equal(JOIN_URL, "https://voting.topbarz.com/join", "the printed sign is the .com address");
  assert.equal(read("public/img/join-qr.svg"), await joinQrSvg());
  assert.match(read("public/join-qr.html"), /<img class="qr-code" src="\/img\/join-qr\.svg"/);
});

test("contrast: the team's green, red and waiting buttons carry dark text that passes; the lights are decoration", () => {
  const css = read("public/css/site.css");
  const tok = (name) => new RegExp(`--${name}: ([^;]+);`).exec(css)[1];
  const lum = (v) => {
    const m = /hsl\(([\d.]+) ([\d.]+)% ([\d.]+)%/.exec(v);
    const [h, sat, l] = [Number(m[1]), Number(m[2]) / 100, Number(m[3]) / 100];
    const k = (n) => (n + h / 30) % 12;
    const a = sat * Math.min(l, 1 - l);
    const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
    const lin = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    return 0.2126 * lin(f(0)) + 0.7152 * lin(f(8)) + 0.0722 * lin(f(4));
  };
  const ratio = (a, b) => { const [x, y] = [lum(tok(a)), lum(tok(b))].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  for (const bg of ["color-go", "color-stop", "color-wait"]) assert.ok(ratio("color-status-ink", bg) >= 4.5, `text on ${bg}: ${ratio("color-status-ink", bg).toFixed(2)}`);
  assert.match(css, /\.bulb \{[^}]*animation: twinkle/, "the lights twinkle…");
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\*, \*::before, \*::after \{ animation: none !important;/, "…and stand still for anyone who turns motion off");
  assert.match(read("public/js/festive.js"), /h\("div", \{ class: "lights", "aria-hidden": "true" \}/, "screen readers skip them");
});

test("the gallery: the team's GIFs replace the photos while there are any, with Giphy's mark", () => {
  const gallery = read("public/js/gallery.js");
  assert.match(gallery, /const list = \[\.\.\.photoList, \.\.\.gifList\];/, "the team's event photos first, then the GIFs (Sequoia, 9 Dec 2026: keep the GIFs, add photos)");
  assert.match(gallery, /url: safeGifUrl\(g\?\.url\)/, "a GIF is shown only from Giphy's own https address");
  assert.match(gallery, /by\.hidden = gifList\.length === 0;/);
  assert.match(read("public/index.html"), /<p id="tbz-gallery-by" class="gif-by gallery-by" hidden>Powered by GIPHY<\/p>/);
  assert.match(read("public/js/app.js"), /gallery\.update\(state\.photos, state\.gifs\);/);
  // Scooter, 18 Nov 2026: "The front-page GIFs scroll slowly and continuously". A seamless loop that
  // holds for a finger, the pointer or the keyboard, and never moves with motion turned off.
  assert.match(gallery, /const DRIFT_PX_PER_S = \d+;/);
  assert.match(gallery, /strip\.addEventListener\("pointerenter", hold\);/);
  assert.match(gallery, /strip\.addEventListener\("touchstart", hold, \{ passive: true \}\);/);
  assert.match(gallery, /strip\.addEventListener\("focusin", hold\);/);
  assert.match(gallery, /if \(!held && !document\.hidden\)/);
  assert.match(read("public/css/site.css"), /\.strip\.is-drifting/);
});

test("the party's dates: Sunday, December 13 (18 Nov 2026); voting opens 12:00 PM Eastern 13 Dec and closes 11:59 PM Pacific 17 Dec (Scooter's final rules, section 3), each said in its own zone, shown with the countdown", async () => {
  assert.deepEqual(HOLIDAY.dates, { party: "Sunday, December 13", opensZone: "America/New_York", closesZone: "America/Los_Angeles" });
  const all = JSON.stringify(HOLIDAY) + read("public/holiday-rules.html") + read("functions/index.js") + read("public/js/app.js") + read("public/js/festive.js");
  assert.ok(!/December 18|Dec(ember)?\.? 18|2026-12-1[89]/.test(all), "the December 18 placeholder is gone everywhere");
  assert.ok(HOLIDAY.home.lede.includes(HOLIDAY.dates.party), "the party's day is on the voting page");
  assert.equal(notOpenWords("Sunday, December 13 at 12:00 PM PST"), "Voting opens Sunday, December 13 at 12:00 PM PST.", "before voting opens, the page names the real start, which the team can move");
  const { PARTY_VOTING_STARTS_AT, PARTY_VOTING_ENDS_AT } = await import("../functions/_lib/config.js");
  const { formatEndsLine } = await import("../public/js/logic.js");
  assert.equal(formatEndsLine(Date.parse(PARTY_VOTING_STARTS_AT), HOLIDAY.dates.opensZone), "Sunday, December 13 at 12:00 PM EST", "the moment in code is 12:00 PM Eastern on the 13th");
  assert.equal(formatEndsLine(Date.parse(PARTY_VOTING_ENDS_AT), HOLIDAY.dates.closesZone), "Thursday, December 17 at 11:59 PM PST", "and 11:59 PM Pacific on the 17th");
  const app = read("public/js/app.js");
  assert.match(app, /const endsWords = \(\) => formatEndsLine\(app\.endMs, app\.holiday \? HOLIDAY\.dates\.closesZone : undefined\);/, "the page says the close in Pacific time while the party is on");
  assert.match(app, /notOpenWords\(formatEndsLine\(Date\.parse\(state\.voting_starts_at\), HOLIDAY\.dates\.opensZone\)/, "and the opening in Eastern time");
  assert.match(read("functions/index.js"), /const opens = Number\.isFinite\(startsAt\) \? formatEndsLine\(startsAt, HOLIDAY\.dates\.opensZone\)/, "so does the server, before any script runs");
  for (const api of ["functions/api/likes.js", "functions/api/comments.js"]) assert.match(read(api), /notOpenWords\(formatEndsLine\(phase\.startsAt, HOLIDAY\.dates\.opensZone\)/, `${api}: a too-early like or comment is told the opening in Eastern time`);
  const index = read("functions/index.js");
  assert.match(index, /\.on\("#tbz-ends", text\(ends\)\)/, "the server writes the end line before any script runs");
  assert.match(index, /\.on\("#tbz-countdown-row", ends \? \{\} : hide\)/, "and keeps the countdown row");
});

test("the papers are one tap from every guest page while the party is on; the team types the window in the rules' zones; the privacy note agrees with the final papers", async () => {
  assert.deepEqual(HOLIDAY.papers.map((p) => p.href), ["/holiday-rules", "/holiday-terms"]);
  const festive = read("public/js/festive.js");
  // dressUp adds them to the footer's links on any guest page that does not link the rules already.
  assert.match(festive, /export function dressUp\(\) \{[\s\S]*?footLinks\(\);[\s\S]*?\n\}/, "dressing a page up adds the papers to its footer");
  assert.match(festive, /if \(!links \|\| doc\.querySelector\('\.foot a\[href="\/holiday-rules"\]'\)\) return;/, "never twice");
  assert.match(festive, /links\.append\(\.\.\.HOLIDAY\.papers\.map\(/);
  for (const page of ["track.html", "listen.html"]) assert.match(read(`public/${page}`), /<footer class="foot">[\s\S]*<p class="foot-links">/, `${page} has the footer links the papers join`);
  for (const page of ["track.js", "listen.js"]) assert.match(read(`public/js/${page}`), /festive\(\)/, `${page} dresses its page up while the party is on`);
  // The team's window form: the opening in Eastern time, the close in Pacific time.
  const team = read("public/js/team.js");
  assert.match(team, /const OPENS_ZONE = HOLIDAY\.dates\.opensZone;/);
  assert.match(team, /els\.windowOpens\.value = msToZoneLocal\(Date\.parse\(w\.starts_at\), OPENS_ZONE\);/);
  assert.match(team, /askWindow\(zoneLocalToMs\(els\.windowOpens\.value, OPENS_ZONE\), zoneLocalToMs\(els\.windowCloses\.value, ZONE\)\)/);
  assert.match(TEAM.windowOpens, /Eastern/);
  assert.match(TEAM.windowCloses, /Pacific/);
  assert.match(TEAM.windowRules, /12:00 PM Eastern[\s\S]*11:59 PM Pacific/, "the team is told the rules fix the window");
  // The privacy note: final, and true to the rules (section 8) and the terms (sections 3, 4, 7).
  const { PARTY_PRIVACY } = await import("../functions/_lib/party-privacy.js");
  const note = PARTY_PRIVACY.html + PARTY_PRIVACY.pageTitle;
  assert.ok(!/DRAFT/i.test(note), "no draft banner");
  assert.ok(!/not sold, shared/.test(note), "never 'not shared': the winner's prize is arranged with Blitz & Bubbles");
  assert.match(note, /film, photograph and record your session/, "the booth's filming, as the terms say");
  assert.match(note, /href="\/holiday-terms"/);
  assert.ok(note.includes(`href="mailto:${CONTACT_INBOX}">${CONTACT_INBOX}</a>`), "the contact the rules name");
  assert.ok(!note.includes("info@topbarz.xyz"), "never the parked address");
  assert.match(note, /18 or older/);
  assert.match(note, /answers to any extra questions/, "the team can add its own sign-up questions (#34): the note covers the answers");
  // Share and the entry are separate choices (rules section 2): the note never says a song stays private until entered.
  assert.match(note, /switch on Share, which gives it a link that anyone who has it can open, in the contest or not/, "a shared song is heard by anyone with its link");
});

test("the tie-break the rules publish (section 5, Sequoia's ruling of 10 Dec 2026): of tracks tied for the most valid votes, the one entered first wins; the party's export uses it", async () => {
  const { computeTally } = await import("../functions/_lib/tally.js");
  // B was entered first (its vote track row is older) but A reached 2 likes first.
  const tracks = [
    { id: 2, slug: "a", label: "A", created_at: "2026-12-13T20:00:00.000Z" },
    { id: 1, slug: "b", label: "B", created_at: "2026-12-13T19:00:00.000Z" },
    { id: 3, slug: "c", label: "C", created_at: "2026-12-13T18:00:00.000Z" },
  ];
  const ev = (id, track_id) => ({ id, track_id, action: "like", created_at: `2026-12-14T00:00:${String(id).padStart(2, "0")}.000Z` });
  const events = [ev(1, 2), ev(2, 2), ev(3, 1), ev(4, 1), ev(5, 3)];
  assert.deepEqual(computeTally(tracks, events, {}, { tieBreak: "entered" }).map((r) => r.slug), ["b", "a", "c"], "tied on 2: B, entered first, wins; fewer votes never win");
  assert.deepEqual(computeTally(tracks, events).map((r) => r.slug), ["a", "b", "c"], "the old CultureCon order (first to reach the count) is unchanged");
  const tieTracks = [{ id: 7, slug: "x", label: "X", created_at: "2026-12-13T19:00:00.000Z" }, { id: 5, slug: "y", label: "Y", created_at: "2026-12-13T19:00:00.000Z" }];
  assert.deepEqual(computeTally(tieTracks, [ev(1, 7), ev(2, 5)], {}, { tieBreak: "entered" }).map((r) => r.slug), ["y", "x"], "the same second: the lower id was made first");
  const exp = read("scripts/export.mjs");
  assert.match(exp, /\{ tieBreak: args\.party \? "entered" : "reached" \}/, "npm run export -- --party ranks by the published rule");
  assert.match(exp, /SELECT id, slug, label, source_name, created_at FROM tracks WHERE active = 1/);
  assert.ok(paperText("public/holiday-rules.html").includes("If two or more eligible tracks tie for the most valid votes, the tied track that was entered first wins."));
});

test("/team with the party off: the sign-in shows (for booth uploads), and a signed-in member is pointed to /upload, never the party dashboard", () => {
  const team = read("public/js/team.js");
  assert.match(team, /if \(!app\.partyOn\) \{\n  const kept = saved\(\);\n  if \(kept\) \{ [^\n]*showSignedOff\(\); \} else \{ els\.signinIntro\.textContent = COPY\.offSignIn; view\("signin"\); \}/, "off: sign in, or already signed in");
  assert.match(team, /if \(app\.partyOn\) openBoard\(\); else showSignedOff\(\);/, "after the code: the dashboard only while the party is on");
  assert.match(read("public/team.html"), /<a class="btn btn-small" href="\/upload" id="tbz-team-off-upload-link"><\/a>/);
  for (const k of ["offSignIn", "offSignedIn", "offUpload"]) assert.ok(TEAM[k], k);
});
