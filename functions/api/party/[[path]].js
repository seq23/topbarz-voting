// The holiday party (Scooter, 17 Nov 2026): the QR sign-up, the booth sessions, the team's line.
// Every route answers 404 party_off while HOLIDAY_EVENT is not "on" (production, until go-live),
// except GET /api/party, which says whether it is on.
//
// Guests (open routes, kept safe by what they answer: first names and places, never a phone or an email):
//   GET  /api/party                  → { on }
//   POST /api/party/join             { name, phone, email, city, instagram?, answers?, website } → 201 { guest_key, you, session }
//                                    ONE person (Scooter, 18 Nov 2026: everyone signs up on their own). One active place
//                                    per email: 409 already_in_line, saying where they are, while that person is waiting, in
//                                    the booth or at the upload station; once their song is uploaded (done) the same email
//                                    signs up again, on the same record.
//   POST /api/party/me               { guest_key } → { you, session }   the sign-up phone's page refreshes this
//   POST /api/party/rejoin           { guest_key } → 201 { guest_key, you, session }   "Get back in line": one tap, the same
//                                    person and details, once their last place is done (409 already_in_line otherwise)
// The team (a team token from the emailed code; functions/_lib/team.js):
//   POST /api/party/team/code        { email } → { sent, email, resend_in_seconds }   only an email on the team list; party on or off
//   POST /api/party/team/verify      { email, code } → { token, member: { email } }   party on or off (booth uploads need it)
//   GET  /api/party/team/line        → { now, sessions: [{ id, status, place, take_id, …, guests: [{ id, name, phone, email, city, instagram, joined_at, flags }] }], takes: [{ id, closed, uploaded }] }
//   POST /api/party/team/sessions/<id>/status  { status, from } → { session }   one person: waiting | booth (green:
//                                    onto the recording someone is still in the booth for, else a new one: no question,
//                                    Sequoia 9 Dec 2026) | upload (red: out; the recording waits at the upload station once
//                                    nobody of it is in the booth) | done; undo is the same call back. removed (Scooter,
//                                    13 Dec 2026, "Remove from line"): only from waiting, and back to waiting ("Put back in
//                                    line", their place by sign-up time); never Done; 409 remove_waiting_only otherwise.
//   POST /api/party/team/sessions/<id>/texted  → { texted_at }
//   GET  /api/party/team/members     → { members: [{ id, email, you }] };  POST { email } adds;  POST …/members/<id>/remove
//   GET  /api/party/team/gifs        → { gifs, shown };  POST { id, url, width, height, title } adds;  POST …/gifs/<giphy id>/remove
//   POST /api/party/team/gifs/shown  { shown: true|false } → { gifs, shown }   the Show GIFs switch (off: photos only)
//   POST /api/party/team/gifs/remove-all → { gifs, shown, batch };  POST …/gifs/restore { batch } → { gifs, shown }   (Undo)
//   GET  /api/party/team/photos      → { photos };  POST (multipart: full, thumb, width, height, thumb_width, thumb_height) adds one;
//                                    POST …/photos/<id>/remove, …/photos/<id>/restore   the team's event photos in the gallery
//   GET  /api/party/team/window      → { starts_at, ends_at, default: { starts_at, ends_at }, saved, changes: [{ by, at, before, after }] }
//   POST /api/party/team/window      { starts_at, ends_at } → the same   the voting window, kept in party_window_changes
//   POST /api/party/team/members/<id>/invite → { members, invite: { sent, reason } }   the invitation email (adding sends one too)
//   GET  /api/party/team/songs       → { songs: [{ code, label, entered, pulled, changed, members, repoints, … }], guests: [{ id, name, email, phone, flags }] }
//   GET  /api/party/team/export/line.csv    everyone who signed up (name, phone, email, city, Instagram, when, times in line, now)
//   GET  /api/party/team/export/songs.csv   every song (code, title, who is on it, in the vote, likes, comments, last change)
//   GET  /api/party/team/export/votes.csv   one row per confirmed vote (track id, song code, time, voter number, city; no names, emails or phones)
//   GET  /api/party/team/export/voters.csv  one row per person who voted (name, email, city, wants updates, vote counted, first vote)
//   GET  /api/party/team/words       → { words: [{ key, page, label, value, shipped, changed, … }], changes }   403 words_not_yours
//                                    for a member who may not edit (team_members.words_editor)
//   GET  /api/party/team/questions   → { questions: [{ id, label, required }], max }   the sign-up's extra questions (words editors)
//   POST /api/party/team/questions   { label, required } → the same   asked on /join at once
//   POST /api/party/team/questions/<id> { label, required } | { remove: true } → the same
//   POST /api/party/team/words       { words: { "<key>": "<text>" | null } } → the same   live at once; null = the shipped words
//   POST /api/party/team/songs/<booth code>/pull  { pulled: true|false } → { song }   "Take out of the vote" / "Put back"
//   POST /api/party/team/songs/<booth code>/people  { guest_ids: [id, …], note } → { song }   re-points the song to exactly
//                                    those people (Scooter, 18 Nov 2026: "staff can re-point it with a note of who changed what
//                                    and when"); kept in booth_repoints with the team member, the time, before, after and the note
import { cleanEmail, codeFrom, isCode } from "../../_lib/booth.js";
import { ALL_GUESTS_SQL, ATTACH_PERSON_SQL, CONTEST_PEOPLE_SQL, CONTEST_TRACK_SQL, DETACH_ALL_SQL, GUESTS_BY_ID_SQL, PULL_SQL, REPOINT_LOG_SQL, contestClosed, readSong, syncEntry, teamSongs } from "../../_lib/contest.js";
import { END_SETTING_SQL, LIMITS, PARTY_END_KEY, PARTY_START_KEY, PARTY_VOTING_ENDS_AT, PARTY_VOTING_STARTS_AT, START_SETTING_SQL, VERIFICATION, verificationStatus, votingPhase } from "../../_lib/config.js";
import { HttpError, fail, ipHash, json, readJson, route } from "../../_lib/http.js";
import {
  ADD_GIF_SQL, ADD_PHOTO_SQL, GIFS_SHOWN_SQL, PHOTOS_SQL, PHOTO_MAX_BYTES, REMOVE_ALL_GIFS_SQL, REMOVE_PHOTO_SQL, RESTORE_GIFS_SQL, RESTORE_PHOTO_SQL, SET_GIFS_SHOWN_SQL, THUMB_MAX_BYTES, gifsShown, isJpeg, parsePhotoSizes, parseWindow, toPhoto,
  CLOSE_TAKE_SQL, END_TAKE_SQL, GIFS_SQL, GUEST_BY_EMAIL_SQL, GUEST_BY_KEY_SQL, INSERT_GUEST_SQL, LANE_COLUMNS, LINE_GUESTS_SQL, LINE_SESSIONS_SQL, NEW_SESSION_SQL, NEW_TAKE_SQL, OPEN_TAKE_SQL, REJOIN_GUEST_SQL, REMOVAL_EVENT_SQL, REMOVE_GIF_SQL, REMOVE_SQL, PUT_BACK_SQL, REMOVED, REOPEN_TAKE_SQL, SESSION_CODE_TRIES, SESSION_NAMES_SQL, SET_STATUS_SQL, SET_TAKE_SQL, STATUS_EVENT_SQL, TAKE_OF_SQL, TEXTED_SQL, VISIT_SQL,
  firstOf, guestFlags, guestKey, holidayOn, isGuestKey, laneOf, lineOrder, nyeOn, sinceCleared, termsVersionFor, LINE_CLEARED_SQL, NYE_TERMS_VERSION, parsePartyGif, parseSignUp, parseStatusChange, randomSessionCode, toGif,
} from "../../_lib/party.js";
import { lineCsv, songsCsv, votersCsv, votesCsv } from "../../_lib/party-export.js";
import { assertUnderLimit, limitStatement, maybePrune } from "../../_lib/ratelimit.js";
import { MEMBER_BY_EMAIL_SQL, STORE_TEAM_CODE_SQL, newCode, releaseTeamSlot, requireMember, signTeamToken, takeTeamSlot, teamCodeEmail, teamCodeHmac, teamCodeLive, teamCodeMatchesAny, teamInviteEmail } from "../../_lib/team.js";
import { sendMail } from "../../_lib/verify.js";
import { requireEditor, saveWords, wordsView } from "../../_lib/words.js";
import { ANSWERS_SQL, addQuestion, answerSteps, changeQuestion, liveQuestions, parseAnswers, questionsView } from "../../_lib/questions.js";

const segments = (params) => (Array.isArray(params?.path) ? params.path : [params?.path]).filter((s) => typeof s === "string" && s !== "");
const off = () => { throw new HttpError(404, "party_off", "Nothing on right now."); };
const noContest = () => { throw new HttpError(404, "contest_off", "There is no vote tonight."); };
const limited = async (db, key, limit, what) => assertUnderLimit(await limitStatement(db, key, limit).all(), limit, what);

// ── Guests ─────────────────────────────────────────────────────────────────────────────────────
// A new session with a fresh 4-letter code (kept as the group's id on the team's line; nobody types
// it). The UNIQUE constraint settles a collision; retried.
async function newSession(db, now) {
  for (let i = 0; i < SESSION_CODE_TRIES; i++) {
    const row = await db.prepare(NEW_SESSION_SQL).bind(randomSessionCode(), now).first();
    if (row) return row;
  }
  throw new HttpError(503, "no_code_free", "Could not start a place in line right now. Try again in a moment.");
}
// What the sign-up phone sees of its group: first names and the place.
async function guestView(db, guest) {
  const [names, sessions, guests] = await db.batch([db.prepare(SESSION_NAMES_SQL).bind(guest.session_id), db.prepare(LINE_SESSIONS_SQL), db.prepare("SELECT session_id FROM party_guests")]);
  const bySession = new Map();
  for (const g of guests.results ?? []) bySession.set(g.session_id, [...(bySession.get(g.session_id) ?? []), g]);
  const line = lineOrder((sessions.results ?? []).map((s) => ({ ...s, guests: bySession.get(s.id) ?? [] })));
  const mine = line.find((s) => s.id === guest.session_id);
  return {
    you: { first_name: firstOf(guest.name) },
    session: { status: mine?.lane ?? laneOf(guest) ?? "waiting", place: mine?.place ?? null, names: (names.results ?? []).map((r) => firstOf(r.name)), size: (names.results ?? []).length },
  };
}

// The sign-up: one person, on their own phone. An email already holding an active place is refused
// with what is happening (never a silent block); an email whose last place is done comes back in
// line: its one record moves to the new place (the same person, the same id, the details it already
// holds), and the visit is kept in party_visits.
async function join(context) {
  const { request, env } = context;
  const body = await readJson(request);
  const parsed = parseSignUp(body);
  if (!parsed.ok) throw new HttpError(400, parsed.error, parsed.message, { field: parsed.field, slot: parsed.slot ?? 0 });
  // The team's own extra questions (functions/_lib/questions.js), checked before anyone gets a place.
  const answers = parseAnswers(await liveQuestions(env), body?.answers);
  if (!answers.ok) throw new HttpError(400, answers.error, answers.message, { field: answers.field, slot: 0 });
  const { guests } = parsed.value;
  const db = env.DB;
  const now = Date.now();
  const ip = await ipHash(request, env);
  await limited(db, `party:join:ip:${ip}`, LIMITS.partyJoinsPerIp, "sign-ups");
  const found = await db.batch(guests.map((g) => db.prepare(GUEST_BY_EMAIL_SQL).bind(g.email)));
  const existing = found.map((r) => r.results?.[0] ?? null);
  const busy = existing.findIndex((row) => row && !FREE_LANES.includes(laneOf(row)));
  if (busy >= 0) {
    const lane = laneOf(existing[busy]);
    const where = lane === "booth" ? "You're in the booth right now with this email" : lane === "upload" ? "You're just out of the booth with this email: the engineer is saving your song" : "This email already has a place in line";
    throw new HttpError(409, "already_in_line", `${where}. One place at a time: as soon as your song is uploaded you can get back in line here. If that is wrong, ask the team at the booth.`, { field: "email", slot: busy, lane });
  }
  const session = await newSession(db, now);
  const keys = guests.map(() => guestKey());
  // A known email comes back in line with the details it already holds (engineering check on #21): the sign-up proves
  // no email, so a stranger who knows it must never change the name on that person's songs or the phone the team
  // texts. Changing details is the team's job at the booth.
  await db.batch(guests.map((g, i) => existing[i]
    ? db.prepare(REJOIN_GUEST_SQL).bind(existing[i].id, session.id, existing[i].name, existing[i].phone, existing[i].city, existing[i].instagram, keys[i], now + i, ip, now + i, termsVersionFor(env))
    : db.prepare(INSERT_GUEST_SQL).bind(session.id, g.name, g.phone, g.email, g.city, g.instagram, keys[i], now + i, ip, termsVersionFor(env))));
  const ids = await db.batch(guests.map((g) => db.prepare("SELECT id FROM party_guests WHERE email = ?1").bind(g.email)));
  await db.batch([...ids.map((r, i) => db.prepare(VISIT_SQL).bind(r.results[0].id, session.id, now + i)), ...answerSteps(db, ids[0].results[0].id, answers.value, now, Boolean(existing[0]))]);
  maybePrune(context);
  return json({ guest_key: keys[0], ...(await guestView(db, { name: existing[0]?.name ?? guests[0].name, session_id: session.id, status: "waiting", done_at: null })) }, 201);
}
// A person holds no place once their song is uploaded (done) or the team took them out of the line
// (removed): they can sign up again or tap Get back in line, at the back.
const FREE_LANES = ["done", REMOVED];
async function guestFrom(context, rawKey) {
  const { request, env } = context;
  await limited(env.DB, `party:read:ip:${await ipHash(request, env)}`, LIMITS.partyReadsPerIp, "requests");
  const guest = isGuestKey(rawKey) ? await env.DB.prepare(GUEST_BY_KEY_SQL).bind(rawKey).first() : null;
  if (!guest) throw new HttpError(404, "no_guest", "We could not find your sign-up on this phone. Sign up again.");
  return guest;
}
// Back in line in one tap: the same record, with the details they gave, in a new place. Only once
// their last place is done; otherwise they are told where they are.
async function rejoin(context) {
  const { request, env } = context;
  const body = await readJson(request);
  const db = env.DB;
  const found = await guestFrom(context, body.guest_key);
  const lane = laneOf(found);
  if (!FREE_LANES.includes(lane)) throw new HttpError(409, "already_in_line", lane === "booth" ? "You're in the booth right now." : lane === "upload" ? "You're just out of the booth: the engineer is saving your song. You can get back in line once it is uploaded." : "You already have a place in line.", { lane });
  // New recording terms for NYE: one tap would skip them, so someone who last agreed to other terms
  // signs up again and ticks the new box.
  if (needsTerms(env, found)) throw new HttpError(409, "terms_required", "New night, new recording terms: fill in the sign-up again and tick the box.");
  const g = await db.prepare("SELECT id, name, phone, city, instagram FROM party_guests WHERE id = ?1").bind(found.id).first();
  const now = Date.now();
  const ip = await ipHash(request, env);
  await limited(db, `party:join:ip:${ip}`, LIMITS.partyJoinsPerIp, "sign-ups");
  const session = await newSession(db, now);
  const key = guestKey();
  await db.batch([db.prepare(REJOIN_GUEST_SQL).bind(g.id, session.id, g.name, g.phone, g.city, g.instagram, key, now, ip, null, null), db.prepare(VISIT_SQL).bind(g.id, session.id, now)]);
  return json({ guest_key: key, ...(await guestView(db, { name: g.name, session_id: session.id, status: "waiting", done_at: null })) }, 201);
}
// NYE: a guest out of the line who last agreed to other terms.
const needsTerms = (env, guest) => nyeOn(env) && FREE_LANES.includes(laneOf(guest)) && guest.terms_version !== NYE_TERMS_VERSION;
async function me(context) {
  const body = await readJson(context.request);
  const guest = await guestFrom(context, body.guest_key);
  const view = await guestView(context.env.DB, guest);
  return json(needsTerms(context.env, guest) ? { ...view, needs_terms: true } : view);
}

// ── The team's sign-in ───────────────────────────────────────────────────────────────────────
async function teamCode(context) {
  const { request, env } = context;
  const body = await readJson(request);
  const email = cleanEmail(body.email);
  if (!email) throw new HttpError(400, "bad_email", "Enter your email.", { field: "email" });
  const db = env.DB;
  const nowS = Math.floor(Date.now() / 1000);
  await limited(db, `team:code:ip:${await ipHash(request, env)}`, LIMITS.teamCodesPerIp, "codes");
  const member = await db.prepare(MEMBER_BY_EMAIL_SQL).bind(email).first();
  if (!member) throw new HttpError(403, "not_team", "That email is not on the team list. Ask a team member to add you.", { field: "email" });
  if (!verificationStatus(env).available) throw new HttpError(503, "code_unavailable", "We could not send your code right now. Try again in a little while.");
  const slot = await takeTeamSlot(env, member.id, nowS);
  if (slot.refused === "cooldown") return json({ sent: false, email, resend_in_seconds: slot.wait });
  if (slot.refused === "hourly") throw new HttpError(429, "code_limit", "That is 3 codes this hour. Use the last one, or try again later.", { retry_after_seconds: slot.wait });
  if (slot.refused === "budget") {
    const hours = Math.max(1, Math.round(slot.wait / 3600));
    throw new HttpError(429, "code_budget", `Today's sign-in emails are used up. Try again in about ${hours} hour${hours === 1 ? "" : "s"}, or use a phone that is already signed in.`, { retry_after_seconds: slot.wait });
  }
  if (slot.refused) throw new HttpError(503, "code_unavailable", "We could not send your code right now. Try again in a little while.");
  const code = newCode();
  await db.prepare(STORE_TEAM_CODE_SQL).bind(member.id, await teamCodeHmac(env, member.id, code), nowS + VERIFICATION.codeTtl, nowS).run();
  const sent = await sendMail(env, email, teamCodeEmail(code));
  if (!sent.ok) {
    if (sent.sent === "no") await releaseTeamSlot(db, slot.slot);
    throw new HttpError(503, "code_unavailable", "We could not send your code right now. Try again in a little while.");
  }
  return json({ sent: true, email, resend_in_seconds: VERIFICATION.resendCooldown, expires_in_seconds: VERIFICATION.codeTtl });
}
async function teamVerify(context) {
  const { request, env } = context;
  const body = await readJson(request);
  const email = cleanEmail(body.email);
  const code = String(body.code ?? "").replace(/[\s-]/g, "");
  if (!email || !/^\d{6}$/.test(code)) throw new HttpError(400, "invalid_code", "Enter the 6 digits from the email.");
  const db = env.DB;
  const nowS = Math.floor(Date.now() / 1000);
  await limited(db, `team:verify:ip:${await ipHash(request, env)}`, LIMITS.teamVerifyPerIp, "tries");
  const member = await db.prepare(MEMBER_BY_EMAIL_SQL).bind(email).first();
  const stored = member ? await db.prepare("UPDATE team_codes SET attempts = attempts + 1 WHERE member_id = ?1 RETURNING code_hmac, expires_at, prev_code_hmac, prev_expires_at, attempts").bind(member.id).first() : null;
  if (!teamCodeLive(stored, nowS)) throw new HttpError(410, "code_expired", "That code has run out. Send a new one.");
  if (stored.attempts > VERIFICATION.maxTries) throw new HttpError(410, "code_exhausted", "Too many wrong tries for that code. Send a new one.");
  if (!(await teamCodeMatchesAny(env, member.id, code, stored, nowS))) throw new HttpError(400, "wrong_code", `That code is not right. ${VERIFICATION.maxTries - stored.attempts} tries left.`, { tries_left: VERIFICATION.maxTries - stored.attempts });
  await db.prepare("DELETE FROM team_codes WHERE member_id = ?1").bind(member.id).run();
  return json({ token: await signTeamToken(env, member.id, nowS), member: { email: member.email } });
}

// ── The team's line ──────────────────────────────────────────────────────────────────────────
async function member(context) {
  const m = await requireMember(context.request, context.env);
  await limited(context.env.DB, `team:member:${m.id}`, LIMITS.teamPerMember, "requests");
  return m;
}
async function line(context) {
  const db = context.env.DB;
  const now = Date.now();
  const [sessions, guests, takes, said, cleared] = await db.batch([db.prepare(LINE_SESSIONS_SQL), db.prepare(LINE_GUESTS_SQL), db.prepare("SELECT id, opened_at, closed_at, track_id FROM party_takes WHERE id IN (SELECT take_id FROM party_sessions WHERE take_id IS NOT NULL AND done_at IS NULL)"), db.prepare(ANSWERS_SQL), db.prepare(LINE_CLEARED_SQL)]);
  const answersOf = new Map();
  for (const a of said.results ?? []) answersOf.set(a.guest_id, [...(answersOf.get(a.guest_id) ?? []), { label: a.label, value: a.value }]);
  const bySession = new Map();
  for (const g of guests.results ?? []) bySession.set(g.session_id, [...(bySession.get(g.session_id) ?? []), { id: g.id, name: g.name, first_name: firstOf(g.name), phone: g.phone, email: g.email, city: g.city, instagram: g.instagram, answers: answersOf.get(g.id) ?? [], joined_at: new Date(g.joined_at).toISOString(), flags: guestFlags(g, now) }]);
  const iso = (ms) => (ms ? new Date(ms).toISOString() : null);
  return json({
    now: new Date(now).toISOString(),
    sessions: lineOrder(sinceCleared(sessions.results ?? [], cleared.results?.[0]).map((s) => ({ ...s, guests: bySession.get(s.id) ?? [] }))).map((s) => ({ id: s.id, code: s.code, status: s.lane, place: s.place, take_id: s.take_id ?? null, created_at: iso(s.created_at), status_at: iso(s.status_at), texted_at: iso(s.texted_at), guests: s.guests })),
    takes: (takes.results ?? []).map((t) => ({ id: t.id, opened_at: iso(t.opened_at), closed: t.closed_at !== null, closed_at: iso(t.closed_at), uploaded: t.track_id !== null })),
  });
}
async function setStatus(context, id, m) {
  const parsed = parseStatusChange(await readJson(context.request));
  if (!parsed.ok) throw new HttpError(parsed.error === "remove_waiting_only" ? 409 : 400, parsed.error, parsed.message);
  const db = context.env.DB;
  const now = Date.now();
  const { from, status: to } = parsed.value;
  // Back to the upload station from Done: only while the take's song is not uploaded yet (an undo of
  // "Done, no song"); a song already uploaded is re-pointed from Contest songs instead.
  if (from === "done" && to === "upload") {
    const take = await db.prepare(TAKE_OF_SQL).bind(id).first();
    if (!take || take.track_id) throw new HttpError(409, "already_uploaded", "This person's song is already uploaded. To put them on a different song, use Change who's on it under Songs.");
  }
  // NYE: nobody is recorded without the NYE terms (a place left open from December, before new-night ran).
  if (to === "booth" && nyeOn(context.env)) {
    const other = await db.prepare("SELECT name FROM party_guests WHERE session_id = ?1 AND (terms_version IS NULL OR terms_version != ?2) LIMIT 1").bind(id, NYE_TERMS_VERSION).first();
    if (other) throw new HttpError(409, "terms_required", `${firstOf(other.name)} has not agreed to the New Year's Eve recording terms. Ask them to sign up again on their phone.`);
  }
  const joining = to === "booth" && from === "waiting" ? await whichTake(db) : null;
  const removal = to === REMOVED || from === REMOVED;
  let row;
  if (removal) {
    const update = to === REMOVED ? db.prepare(REMOVE_SQL).bind(id, now, m.id) : db.prepare(PUT_BACK_SQL).bind(id, now);
    const [updated] = await db.batch([update, db.prepare(REMOVAL_EVENT_SQL).bind(id, from, to, m.id, now)]);
    row = updated.results[0];
  } else {
    const [toStatus, toDone] = LANE_COLUMNS[parsed.value.status];
    const [fromStatus, fromDone] = LANE_COLUMNS[parsed.value.from];
    row = await db.prepare(SET_STATUS_SQL).bind(id, toStatus, toDone ? now : null, now, fromStatus, fromDone ? 0 : 1).first();
  }
  if (!row) {
    const current = await db.prepare("SELECT status, done_at, removed_at FROM party_sessions WHERE id = ?1").bind(id).first();
    if (!current) throw new HttpError(404, "no_session", "That group is not in the line.");
    throw new HttpError(409, "changed", "Someone else changed this group a moment ago. The line has been refreshed.", { status: laneOf(current) });
  }
  if (!removal) {
    await db.prepare(STATUS_EVENT_SQL).bind(id, from, to, m.id, now).run();
    if (joining) await joinTake(db, id, joining, now);
    else await moveTake(db, id, to, now);
  }
  return json({ session: { id, status: laneOf(row), status_at: new Date(row.status_at).toISOString() } });
}
// Into the booth: which recording this person is on. Someone of the open recording still in the
// booth → that one (a group in the booth together is one song, one code). Everyone of it out, or
// none open → a new one, and the recording waiting on its upload takes nobody else in (Sequoia,
// 9 Dec 2026: "we dont need the popup after moving someone else in the booth ... never a use case
// where the next person is on the previous song"; this replaced the 409 which_song question).
// → { join: <take id> } or { fresh: true, end: <take id to end> | null }.
async function whichTake(db) {
  const open = await db.prepare(OPEN_TAKE_SQL).first();
  if (!open) return { fresh: true, end: null };
  if (open.in_booth > 0 || open.out_waiting === 0) return { join: open.id };
  return { fresh: true, end: open.id };
}
async function joinTake(db, id, joining, now) {
  if (joining.join) { await db.prepare(SET_TAKE_SQL).bind(id, joining.join).run(); return; }
  if (joining.end) await db.prepare(END_TAKE_SQL).bind(joining.end, now).run();
  await db.prepare(NEW_TAKE_SQL).bind(now).run();
  await db.prepare(SET_TAKE_SQL).bind(id, (await db.prepare(OPEN_TAKE_SQL).first()).id).run();
}
// The other taps: out → still on the recording (it waits at the upload station once nobody of it
// is in the booth, and is still open to the rest of the group); back to waiting → off it; back in
// the booth → it opens again until its song is uploaded; done with no song → if nobody of it is
// left waiting, it takes nobody else in.
async function moveTake(db, id, to, now) {
  const take = await db.prepare(TAKE_OF_SQL).bind(id).first();
  if (!take) return;
  if (to === "booth") await db.prepare(REOPEN_TAKE_SQL).bind(take.id).run();
  if (to === "waiting") await db.prepare(SET_TAKE_SQL).bind(id, null).run();
  if (to === "done") await db.prepare(CLOSE_TAKE_SQL).bind(take.id, now).run();
}
async function texted(context, id) {
  const row = await context.env.DB.prepare(TEXTED_SQL).bind(id, Date.now()).first();
  if (!row) throw new HttpError(404, "no_session", "That group is not in the line.");
  return json({ texted_at: new Date(row.texted_at).toISOString() });
}
async function members(context, m, extra = {}) {
  const rows = (await context.env.DB.prepare("SELECT id, email, added_at, (SELECT MAX(at) FROM team_invites i WHERE i.member_id = team_members.id AND i.sent = 1) AS invited_at FROM team_members WHERE removed_at IS NULL ORDER BY added_at, id").all()).results ?? [];
  return json({ members: rows.map((r) => ({ id: r.id, email: r.email, you: r.id === m.id, invited_at: r.invited_at ? new Date(r.invited_at * 1000).toISOString() : null })), ...extra });
}
// The invitation (Sequoia, 9 Dec 2026): one email with the link and a sign-in code, from the vote's own
// sender, counted in the same daily budget as every code (functions/_lib/team.js takeTeamSlot).
// Never a reason to refuse the add: a spent budget, a code sent under a minute ago or the mail
// service down leaves the member added and says so, with the link to share by hand.
async function invite(context, target, m) {
  const { env, request } = context;
  const db = env.DB;
  const nowS = Math.floor(Date.now() / 1000);
  const origin = new URL(request.url).origin.replace(/^http:/, "https:");
  const log = (sent, reason) => db.prepare("INSERT INTO team_invites (member_id, invited_by, at, sent, reason) VALUES (?1, ?2, ?3, ?4, ?5)").bind(target.id, m.id, nowS, sent ? 1 : 0, reason).run();
  const unsent = async (reason) => { await log(false, reason); return { sent: false, reason, link: `${origin}/team` }; };
  if (!verificationStatus(env).available) return unsent("switched_off");
  const slot = await takeTeamSlot(env, target.id, nowS);
  if (slot.refused) return unsent(slot.refused === "budget" ? "budget" : "cooldown");
  const code = newCode();
  await db.prepare(STORE_TEAM_CODE_SQL).bind(target.id, await teamCodeHmac(env, target.id, code), nowS + VERIFICATION.codeTtl, nowS).run();
  const sent = await sendMail(env, target.email, teamInviteEmail(code, origin, nyeOn(env)));
  if (!sent.ok) {
    if (sent.sent === "no") await releaseTeamSlot(db, slot.slot);
    return unsent("mail_error");
  }
  await log(true, null);
  return { sent: true, reason: null, link: `${origin}/team` };
}
async function addMember(context, m) {
  const email = cleanEmail((await readJson(context.request)).email);
  if (!email) throw new HttpError(400, "bad_email", "Enter an email address that works.");
  const db = context.env.DB;
  const before = await db.prepare(MEMBER_BY_EMAIL_SQL).bind(email).first();
  await db.prepare("INSERT INTO team_members (email, added_at, added_by) VALUES (?1, ?2, ?3) ON CONFLICT (email) DO UPDATE SET removed_at = NULL").bind(email, Date.now(), m.id).run();
  const target = await db.prepare(MEMBER_BY_EMAIL_SQL).bind(email).first();
  // Someone already on the list is not mailed again by Add (Resend is one tap on their row).
  return members(context, m, { added: target.id, invite: before ? { sent: false, reason: "already_on_team", link: null } : await invite(context, target, m) });
}
async function resendInvite(context, id, m) {
  const target = await context.env.DB.prepare("SELECT id, email FROM team_members WHERE id = ?1 AND removed_at IS NULL").bind(id).first();
  if (!target) throw new HttpError(404, "no_member", "That person is not on the team list any more.");
  return members(context, m, { invite: await invite(context, target, m) });
}
async function removeMember(context, id, m) {
  if (id === m.id) throw new HttpError(409, "not_yourself", "You cannot take yourself off the team. Ask another team member.");
  await context.env.DB.prepare("UPDATE team_members SET removed_at = ?2 WHERE id = ?1 AND removed_at IS NULL").bind(id, Date.now()).run();
  return members(context, m);
}

// ── Gallery: the GIFs (with their switch and Remove all) and the team's event photos ────────────
async function gifs(context, extra = {}) {
  const db = context.env.DB;
  const [rows, shown] = await db.batch([db.prepare(GIFS_SQL), db.prepare(GIFS_SHOWN_SQL)]);
  return json({ gifs: (rows.results ?? []).map(toGif), shown: gifsShown(shown.results?.[0]), ...extra });
}
async function addGif(context) {
  const parsed = parsePartyGif(await readJson(context.request));
  if (!parsed.ok) throw new HttpError(400, parsed.error, parsed.message);
  const g = parsed.value;
  await context.env.DB.prepare(ADD_GIF_SQL).bind(g.id, g.url, g.width, g.height, g.title, Date.now()).run();
  return gifs(context);
}
async function removeGif(context, id) {
  await context.env.DB.prepare(REMOVE_GIF_SQL).bind(id, Date.now()).run();
  return gifs(context);
}
async function setGifsShown(context) {
  const body = await readJson(context.request);
  if (typeof body.shown !== "boolean") throw new HttpError(400, "bad_shown", "Send { shown: true } or { shown: false }.");
  await context.env.DB.prepare(SET_GIFS_SHOWN_SQL).bind(body.shown ? "1" : "0").run();
  return gifs(context);
}
async function removeAllGifs(context) {
  const batch = Date.now();
  const res = await context.env.DB.prepare(REMOVE_ALL_GIFS_SQL).bind(batch).run();
  return gifs(context, { batch, removed: res?.meta?.changes ?? 0 });
}
async function restoreGifs(context) {
  const batch = Number((await readJson(context.request)).batch);
  if (!Number.isSafeInteger(batch) || batch < 1) throw new HttpError(400, "bad_batch", "Nothing to put back.");
  await context.env.DB.prepare(RESTORE_GIFS_SQL).bind(batch).run();
  return gifs(context);
}
const photos = async (context) => json({ photos: ((await context.env.DB.prepare(PHOTOS_SQL).all()).results ?? []).map(toPhoto) });
const randomHex = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, "0")).join("");
// One photo, as two JPEGs the phone made (multipart: full, thumb, and the four sizes). Checked by
// their first bytes and sizes; stored under random names; listed newest first.
async function addPhoto(context, m) {
  const { request, env } = context;
  const length = Number(request.headers.get("content-length"));
  if (!Number.isFinite(length) || length < 1 || length > PHOTO_MAX_BYTES + THUMB_MAX_BYTES + 16384) throw new HttpError(413, "bad_size", "That photo is too big. The page makes it smaller first: reload the page and try again.");
  let form;
  try { form = await request.formData(); } catch { throw new HttpError(400, "bad_photo", "That photo could not be added. Try it again."); }
  const sizes = parsePhotoSizes(Object.fromEntries(["width", "height", "thumb_width", "thumb_height"].map((k) => [k, form.get(k)])));
  if (!sizes.ok) throw new HttpError(400, sizes.error, sizes.message);
  const bytesOf = async (f, max) => {
    if (!f || typeof f.arrayBuffer !== "function") return null;
    const b = new Uint8Array(await f.arrayBuffer());
    return b.length >= 1 && b.length <= max && isJpeg(b) ? b : null;
  };
  const full = await bytesOf(form.get("full"), PHOTO_MAX_BYTES);
  const thumb = await bytesOf(form.get("thumb"), THUMB_MAX_BYTES);
  if (!full || !thumb) throw new HttpError(415, "not_photo", "That is not a photo the page can use. Pick a JPEG, HEIC or PNG photo from the camera roll.");
  const name = randomHex(10);
  const key = `photos/party/${name}-1600.jpg`;
  const thumbKey = `photos/party/${name}-640.jpg`;
  const meta = { httpMetadata: { contentType: "image/jpeg" } };
  await Promise.all([env.MEDIA.put(key, full, meta), env.MEDIA.put(thumbKey, thumb, meta)]);
  const v = sizes.value;
  await env.DB.prepare(ADD_PHOTO_SQL).bind(key, thumbKey, v.width, v.height, v.thumb_width, v.thumb_height, Date.now(), m.id).run();
  return photos(context);
}
async function removePhoto(context, id, m, back = false) {
  const db = context.env.DB;
  await (back ? db.prepare(RESTORE_PHOTO_SQL).bind(id) : db.prepare(REMOVE_PHOTO_SQL).bind(id, Date.now(), m.id)).run();
  return photos(context);
}

// ── The voting window (Sequoia, 9 Dec 2026: "make that something scooter or one of his team can
// change in the back end"). Two settings rows the whole site reads (functions/_lib/config.js), and a
// kept row per change: who, when, before and after.
async function windowView(context) {
  const db = context.env.DB;
  const now = Date.now();
  const [start, end, changes] = await db.batch([db.prepare(START_SETTING_SQL), db.prepare(END_SETTING_SQL), db.prepare("SELECT c.at, c.before_starts, c.before_ends, c.after_starts, c.after_ends, m.email FROM party_window_changes c LEFT JOIN team_members m ON m.id = c.member_id ORDER BY c.at DESC, c.id DESC LIMIT 10")]);
  const s = start.results?.[0] ?? null, e = end.results?.[0] ?? null;
  const phase = votingPhase(context.env, now, s, e);
  const iso = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString() : null);
  return json({
    now: new Date(now).toISOString(),
    starts_at: iso(phase.startsAt), ends_at: iso(phase.endsAt), open: !phase.closed && !phase.notOpen, closed: phase.closed,
    saved: Boolean(s?.party && e?.party),
    default: { starts_at: PARTY_VOTING_STARTS_AT, ends_at: PARTY_VOTING_ENDS_AT },
    changes: (changes.results ?? []).map((c) => ({ by: c.email ?? "", at: new Date(c.at).toISOString(), before: { starts_at: c.before_starts, ends_at: c.before_ends }, after: { starts_at: c.after_starts, ends_at: c.after_ends } })),
  });
}
async function saveWindow(context, m) {
  if (nyeOn(context.env)) noContest();
  const parsed = parseWindow(await readJson(context.request));
  if (!parsed.ok) throw new HttpError(400, parsed.error, parsed.message, { field: parsed.field });
  const db = context.env.DB;
  const before = await (await windowView(context)).json();
  const { startsAt, endsAt } = parsed.value;
  const put = (k, v) => db.prepare("INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = excluded.value").bind(k, v);
  await db.batch([
    put(PARTY_START_KEY, startsAt), put(PARTY_END_KEY, endsAt),
    db.prepare("INSERT INTO party_window_changes (member_id, at, before_starts, before_ends, after_starts, after_ends) VALUES (?1, ?2, ?3, ?4, ?5, ?6)").bind(m.id, Date.now(), before.starts_at, before.ends_at, startsAt, endsAt),
  ]);
  return windowView(context);
}

// ── The team's contest songs: take one out of the vote, put it back, or re-point it ─────────────
async function songs(context) {
  const db = context.env.DB;
  const now = Date.now();
  const guests = (await db.prepare(ALL_GUESTS_SQL).all()).results ?? [];
  return json({ songs: await teamSongs(db), guests: guests.map((g) => ({ id: g.id, name: g.name, email: g.email, phone: g.phone, joined_at: new Date(g.joined_at).toISOString(), flags: guestFlags(g, now) })) });
}
const songOf = async (db, code, fallback) => (await teamSongs(db)).find((s) => s.code === code) ?? fallback;
async function pull(context, code, m) {
  if (nyeOn(context.env)) noContest();
  const body = await readJson(context.request);
  if (typeof body.pulled !== "boolean") throw new HttpError(400, "bad_pull", "Send { pulled: true } or { pulled: false }.");
  const { env } = context;
  const now = Date.now();
  if (await contestClosed(env, now)) throw new HttpError(403, "voting_closed", "Voting has closed, so songs can no longer go in or come out.");
  const row = await env.DB.prepare(PULL_SQL).bind(code, body.pulled ? now : null, body.pulled ? m.id : null).first();
  if (!row) throw new HttpError(404, "no_song", "That song has not been in the vote.");
  await syncEntry(env, await readSong(env.DB, code), now);
  return json({ song: await songOf(env.DB, code, { code, pulled: body.pulled }) });
}
// "Change who's on it": the song landed on the wrong people (a stale sign-up tapped in, a mistaken
// upload), so the team re-points it to exactly the people picked, by their records, with a note.
// Every re-point is a row in booth_repoints (who, when, before, after, the note), shown on the song.
// The new people hold the song's controls (everyone on a song does). The song is judged again on its new people.
const NOTE_MAX = 200;
async function repoint(context, code, m) {
  const { env } = context;
  const body = await readJson(context.request);
  const ids = Array.isArray(body.guest_ids) ? [...new Set(body.guest_ids)] : null;
  if (!ids || ids.length > 20 || ids.some((v) => !Number.isInteger(v) || v < 1)) throw new HttpError(400, "bad_people", "Pick the people who are on this song.");
  const note = String(body.note ?? "").replace(/\s+/g, " ").trim().slice(0, NOTE_MAX);
  const now = Date.now();
  // On the NYE night there is no vote, and December's close stops nothing here (syncEntry moves nothing after it).
  if (!nyeOn(env) && await contestClosed(env, now)) throw new HttpError(403, "voting_closed", "Voting has closed, so songs can no longer change.");
  const db = env.DB;
  const track = await db.prepare(CONTEST_TRACK_SQL).bind(code).first();
  if (!track) throw new HttpError(404, "no_song", "No booth song has that code.");
  const found = ids.length ? await db.batch(ids.map((id) => db.prepare(GUESTS_BY_ID_SQL).bind(id))) : [];
  const people = found.map((r) => r.results?.[0] ?? null);
  if (people.some((p) => !p)) throw new HttpError(404, "no_guest", "Someone picked is no longer signed up. The list has been refreshed.");
  const before = (await db.prepare(CONTEST_PEOPLE_SQL).bind(track.id).all()).results ?? [];
  await db.batch([
    db.prepare(DETACH_ALL_SQL).bind(track.id),
    ...people.map((p, i) => db.prepare(ATTACH_PERSON_SQL).bind(track.id, p.email, now + i, p.id)),
    db.prepare(REPOINT_LOG_SQL).bind(track.id, m.id, now, JSON.stringify(before.map((p) => ({ guest_id: p.guest_id ?? null, name: p.name ?? "someone not signed up" }))), JSON.stringify([...people.map((p) => ({ guest_id: p.id, name: p.name })), ...before.filter((p) => p.claim_terms_at).map((p) => ({ guest_id: null, name: p.name }))]), note),
  ]);
  await syncEntry(env, await readSong(db, code), now);
  return json({ song: await songOf(db, code, { code }) });
}

const idOf = (s) => (/^[1-9][0-9]{0,9}$/.test(s ?? "") ? Number(s) : null);
export const onRequest = route({
  async GET(context) {
    const parts = segments(context.params);
    // GET /api/party (this catch-all also takes the bare path): whether the party is on here.
    if (parts.length === 0) return json({ on: holidayOn(context.env), ...(nyeOn(context.env) ? { night: "nye" } : {}) }, 200, { "cache-control": "public, max-age=30" });
    if (!holidayOn(context.env)) off();
    if (parts[0] !== "team") return fail(404, "not_found", "No such API route.");
    const m = await member(context);
    if (parts.length === 2 && parts[1] === "line") return line(context);
    if (parts.length === 2 && parts[1] === "members") return members(context, m);
    if (parts.length === 2 && parts[1] === "gifs") return gifs(context);
    if (parts.length === 2 && parts[1] === "photos") return photos(context);
    if (parts.length === 2 && parts[1] === "window") return windowView(context);
    if (parts.length === 2 && parts[1] === "words") { await requireEditor(context.env, m); return json(await wordsView(context.env)); }
    if (parts.length === 2 && parts[1] === "questions") { await requireEditor(context.env, m); return json(await questionsView(context.env)); }
    if (parts.length === 2 && parts[1] === "songs") return songs(context);
    // The two downloads (Scooter, 20 Nov 2026): the line and the songs, as CSV, made at the tap.
    if (parts.length === 3 && parts[1] === "export" && parts[2] === "line.csv") return lineCsv(context.env);
    if (parts.length === 3 && parts[1] === "export" && parts[2] === "songs.csv") return songsCsv(context.env, Date.now(), new URL(context.request.url).origin.replace(/^http:/, "https:"));
    // The confirmed votes (Scooter, 13 Dec 2026), for counting voters and cities for sponsors.
    if (parts.length === 3 && parts[1] === "export" && parts[2] === "votes.csv") return votesCsv(context.env);
    // The voters (Scooter, 20 Dec 2026): one row per person who voted, with name, email, city and opt-in.
    if (parts.length === 3 && parts[1] === "export" && parts[2] === "voters.csv") return votersCsv(context.env);
    return fail(404, "not_found", "No such API route.");
  },
  async POST(context) {
    const parts = segments(context.params);
    // Team sign-in works party on or off (10 Dec 2026): booth uploads need the signed-in team at every
    // event (functions/api/booth/[[path]].js), so the engineer must be able to sign in with the switch
    // off. Only an email already on the team list gets a code. Everything else here is the party's.
    if (parts.length === 2 && parts[0] === "team" && parts[1] === "code") return teamCode(context);
    if (parts.length === 2 && parts[0] === "team" && parts[1] === "verify") return teamVerify(context);
    if (!holidayOn(context.env)) off();
    if (parts.length === 1 && parts[0] === "join") return join(context);
    if (parts.length === 1 && parts[0] === "me") return me(context);
    if (parts.length === 1 && parts[0] === "rejoin") return rejoin(context);
    if (parts[0] !== "team") return fail(404, "not_found", "No such API route.");
    const m = await member(context);
    if (parts.length === 4 && parts[1] === "sessions" && idOf(parts[2]) && parts[3] === "status") return setStatus(context, idOf(parts[2]), m);
    if (parts.length === 4 && parts[1] === "sessions" && idOf(parts[2]) && parts[3] === "texted") return texted(context, idOf(parts[2]));
    if (parts.length === 2 && parts[1] === "members") return addMember(context, m);
    if (parts.length === 4 && parts[1] === "members" && idOf(parts[2]) && parts[3] === "remove") return removeMember(context, idOf(parts[2]), m);
    if (parts.length === 2 && parts[1] === "gifs") return addGif(context);
    if (parts.length === 3 && parts[1] === "gifs" && parts[2] === "shown") return setGifsShown(context);
    if (parts.length === 3 && parts[1] === "gifs" && parts[2] === "remove-all") return removeAllGifs(context);
    if (parts.length === 3 && parts[1] === "gifs" && parts[2] === "restore") return restoreGifs(context);
    if (parts.length === 2 && parts[1] === "photos") return addPhoto(context, m);
    if (parts.length === 4 && parts[1] === "photos" && idOf(parts[2]) && parts[3] === "remove") return removePhoto(context, idOf(parts[2]), m);
    if (parts.length === 4 && parts[1] === "photos" && idOf(parts[2]) && parts[3] === "restore") return removePhoto(context, idOf(parts[2]), m, true);
    if (parts.length === 2 && parts[1] === "window") return saveWindow(context, m);
    if (parts.length === 2 && parts[1] === "words") { await requireEditor(context.env, m); return json(await saveWords(context.env, m, await readJson(context.request, 32 * 1024))); }
    if (parts.length === 2 && parts[1] === "questions") { await requireEditor(context.env, m); return json(await addQuestion(context.env, m, await readJson(context.request))); }
    if (parts.length === 3 && parts[1] === "questions" && idOf(parts[2])) { await requireEditor(context.env, m); return json(await changeQuestion(context.env, m, idOf(parts[2]), await readJson(context.request))); }
    if (parts.length === 4 && parts[1] === "members" && idOf(parts[2]) && parts[3] === "invite") return resendInvite(context, idOf(parts[2]), m);
    if (parts.length === 4 && parts[1] === "songs") parts[2] = codeFrom(parts[2]) || parts[2];
    if (parts.length === 4 && parts[1] === "songs" && isCode(parts[2]) && parts[3] === "pull") return pull(context, parts[2], m);
    if (parts.length === 4 && parts[1] === "songs" && isCode(parts[2]) && parts[3] === "people") return repoint(context, parts[2], m);
    if (parts.length === 4 && parts[1] === "gifs" && /^[A-Za-z0-9]{1,64}$/.test(parts[2]) && parts[3] === "remove") return removeGif(context, parts[2]);
    return fail(404, "not_found", "No such API route.");
  },
});
