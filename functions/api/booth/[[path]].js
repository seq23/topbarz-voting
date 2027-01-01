// The booth: an engineer hands a finished recording back by a code (while the holiday party is on, TBZ + the
// order number, TBZ1, TBZ2 …, Sequoia 9 Dec 2026; else 12 digits; 4 for a song from before 27 Nov 2026).
//   POST /api/booth/tracks         the raw file (not multipart), streamed into R2 → { code, file_name, uploaded_at };
//                                  the signed-in team only, party on or off (401 team_sign_in; 10 Dec 2026)
//   GET  /api/booth/tracks         the log, newest first, at most 200 rows: the signed-in team only (a team token,
//                                  functions/_lib/team.js requireMember; 401 team_sign_in for anyone else), because
//                                  every row carries its song's code (27 Nov 2026)
//   POST /api/booth/tracks/<code>/enter   { email } → the track (as below) + { you: { email, vote_opt_in }, people, opted, everyone_in }
//                                         the rapper's way in (4 Oct 2026): attaches the email to the track and counts the open
//   POST /api/booth/tracks/<code>/vote    { email, opt_in: true|false } → { code, you, people, opted, everyone_in }   this person's own consent to the public vote
//   POST /api/booth/tracks/<code>/public  { email, public: true|false } → { code, public, share_id }   the share switch (4 Oct 2026)
//   POST /api/booth/tracks/<code>/art     the artwork, raw (image/jpeg or image/png, ≤ 2 MB, checked by its first bytes), header x-email → { code, art_url }
//   The holiday contest (17 Nov 2026, and Scooter's revision list of 18 Nov; only while HOLIDAY_EVENT is on, else 404 party_off):
//   GET  /api/booth/sessions              the next take at the upload station → { on, next: { id, key, names, size, people } | null, queued,
//                                         in_booth, recording } (first names): the engineer confirms these names before the upload
//   POST /api/booth/tracks  + x-party-take: <key> | none   the song lands on exactly that take's people (the ones the page showed and the
//                                         engineer confirmed; 409 take_changed if the station or its people changed since), and each is done
//   POST /api/booth/tracks/<code>/enter   while the party is on: hear and download, and see who has access. It never puts the email on the song;
//                                         `contest.you.performer` says whether that email is one of the song's people.
//   POST /api/booth/tracks/<code>/contest        { email, enter: true|false, agree: true } → the song's entry, by anyone on it, for everyone
//   POST /api/booth/tracks/<code>/contest-status { email } → the same view, for the page's 5 s refresh
//   POST /api/booth/tracks/<code>/title          { email, title } → the song's title (its name in the vote), by anyone on it
//   While the party is on, everyone on the song (by the upload or the team's re-point) holds its controls: artwork, title, the
//   entry and Share (Scooter, 19 Nov 2026); an email not on it changes nothing (403 not_attached).
//   POST /api/booth/tracks/<code>/send-code      { email } → { sent, email, resend_in_seconds, expires_in_seconds }: the song
//                                         owner's emailed code (9 Dec 2026). A TBZ code is guessable, so while the party is on, and
//                                         for a TBZ song always, every change and hearing a song not in the contest need the session
//                                         POST /api/voters/verify gives for that code (Bearer; 401 verify_email without it). provenKey.
//   Record first, claim later (31 Dec 2026; off (claimOn), lookup answers "email" and claim 404 claim_off). No emailed code:
//   POST /api/booth/claim/lookup                 { code, email? } → { state: "open" | "email" }: whether this song takes a claim
//                                         ("email" too when that email is already on it: code + email opens it anyway); 404 a
//                                         wrong code, counted against the lookup limits (a right one is not)
//   POST /api/booth/tracks/<code>/claim          { name, email, agree_terms: true } → the song as /enter answers it, with this person
//                                         on it. 12 random digits only, nobody from /join on it, 10 people at most.
//   GET  /api/booth/listen/<share_id>     the listen page's read → { file_name, audio_url, art_url }; 404 private | not_found (the same status for both)
// Open routes (no passphrase, no token), kept safe by what they accept: audio only (the extension
// AND the declared type), a required content-length of 1 byte to 100 MB, 60 uploads an hour per
// connection, 300 a day for the whole site, code entries 5 a minute and 30 an hour per connection
// (so codes cannot be guessed by trying them all; a wrong code on any change route counts as a
// try, so no route is a second way in), 30 changes and 30 listen reads a minute per connection,
// and never a list or a search for anyone but the signed-in team. Since 4 Oct 2026 the code is entered WITH an email, and every
// route that changes a song (public, art, vote) takes the email and answers 403 not_attached
// unless that email entered that code: share is anyone's call, the vote is everyone's consent.
// An email is never in a URL, never in the log, and never answered to anyone but its owner.
// Booth tracks are their own data (booth_tracks, booth_people, R2 booth/): never in the vote (tests/booth.test.mjs).
import {
  ACCESS_SQL, ART_SQL, ATTACH_SQL, BOOTH_DAY_KEY, CLAIM_LOOK_SQL, CLAIM_MAX_PEOPLE, CLAIM_SQL, DROP_SQL, LISTEN_SQL, LOG_NAMES_SQL, LOG_SQL, OPEN_SQL, PARTY_CODE_PREFIX, PEOPLE_SQL, PUBLIC_SQL, VOTE_SQL, allIn, artKey, artMagic, artSize, artType, artUrl, audioExtension, audioType, cleanEmail, cleanFileName, codeFrom, countPeople, fileBody, isClaimCode, isCode, isShareId, reserveCode, shareId, toTrack, uploadSize,
} from "../../_lib/booth.js";
import { ATTACH_PERSON_SQL, CHANGE_SQL, DEMO_SONG, ENTER_SQL, MARK_PERSON_SQL, SESSION_DONE_SQL, TAG_TAKE_SQL, TITLE_SQL, UNMARK_ALL_SQL, UPLOAD_EVENT_SQL, WITHDRAW_SQL, cleanTitle, contestClosed, contestView, entryOf, holidayOn, isDemoSinger, isHost, readSong, syncEntry } from "../../_lib/contest.js";
import { LIMITS, VERIFICATION, verificationStatus } from "../../_lib/config.js";
import { bearer, verifyVoterToken } from "../../_lib/token.js";
import { parseEmail } from "../../_lib/validate.js";
import { newCode, releaseSendSlot, sendMail, songCodeEmail, storeCode, takeSendSlot } from "../../_lib/verify.js";
import { CLAIM_TAKE_SQL, GUEST_NAME_CITY_SQL, IN_BOOTH_NOW_SQL, NEXT_TAKE_SQL, RECORDING_NOW_SQL, PARTY_NAME_MAX, RULES_VERSION, STATION_TAKES_SQL, TAKE_PEOPLE_SQL, claimOn, firstOf, groupLabel, guestFlags, nyeOn, takeKey, termsVersionFor } from "../../_lib/party.js";
import { HttpError, fail, ipHash, json, readJson, route } from "../../_lib/http.js";
import { assertUnderLimit, limitStatement, maybePrune, refundStatement } from "../../_lib/ratelimit.js";
import { requireMember } from "../../_lib/team.js";
import { cleanText } from "../../_lib/entries.js";

const segments = (params) => (Array.isArray(params?.path) ? params.path : [params?.path]).filter((s) => typeof s === "string" && s !== "");

async function upload(context) {
  const { request, env } = context;
  // Only the signed-in team uploads, party on or off (10 Dec 2026: an anonymous POST on production, party
  // off, wrote a file to R2 and got a booth code back). On the party an upload also lands on the next
  // take's people, so a stranger's POST could claim a take. A team token (functions/_lib/team.js, 30 days)
  // or 401 team_sign_in, before anything is read, reserved or stored.
  await requireMember(request, env);
  const fileName = cleanFileName(request.headers.get("x-file-name"));
  if (!fileName) throw new HttpError(400, "file_name_required", "Send the file's name in the x-file-name header.");
  const ext = audioExtension(fileName);
  const contentType = audioType(request.headers.get("content-type"));
  if (!ext || !contentType) throw new HttpError(415, "not_audio", "The booth takes audio only: WAV, MP3, M4A, AIFF or FLAC.");
  const size = uploadSize(request.headers.get("content-length"));
  if (size === null) throw new HttpError(413, "bad_size", "The file has to be between 1 byte and 100 MB, with its size declared.");
  if (!request.body) throw new HttpError(400, "empty_body", "The request has no file in it.");

  const db = env.DB;
  const now = Date.now();
  const ip = await ipHash(request, env);
  const [ipLimit, dayLimit] = await db.batch([
    limitStatement(db, `booth:up:ip:${ip}`, LIMITS.boothUploadsPerIp, now),
    limitStatement(db, BOOTH_DAY_KEY, LIMITS.boothUploadsPerDay, now),
  ]);
  assertUnderLimit(ipLimit, LIMITS.boothUploadsPerIp, "uploads");
  if ((dayLimit?.results?.[0]?.count ?? 0) > LIMITS.boothUploadsPerDay.max) {
    throw new HttpError(429, "daily_limit", "The booth has reached its upload limit for today.", { retry_after_seconds: LIMITS.boothUploadsPerDay.window });
  }

  // The holiday party: the song is the next take's at the upload station (the people the ambassador
  // tapped in and out for this recording). The page says which take it showed (x-party-take: <id>,
  // or "none" for a song with nobody on it); if the station changed since, the upload is refused
  // before the file is taken, so a song never lands on people the engineer did not see.
  let take = null;
  let nobody = false;
  if (holidayOn(env)) {
    const next = await db.prepare(NEXT_TAKE_SQL).first();
    const size = next ? ((await db.prepare(TAKE_PEOPLE_SQL).bind(next.id).all()).results ?? []).length : 0;
    const seen = request.headers.get("x-party-take") ?? "";
    // The key is the take and how many are on it, so a person added to it since the engineer
    // confirmed the names stops the upload too.
    if ((next ? takeKey(next.id, size) : "none") !== seen) throw new HttpError(409, "take_changed", "The upload station changed since this page last looked. Check whose song it is, then drop the file again.");
    take = next;
    nobody = size === 0;
  }
  // A song nobody is on is there to be claimed on /track, so its code is the 12 random digits, not TBZ<n>.
  const reserved = await reserveCode(db, { fileName, contentType, size, ext, uploadedAt: now, party: holidayOn(env) && !(claimOn(env) && nobody) });
  if (!reserved) throw new HttpError(503, "no_code_free", "No code is free right now. Try again in a moment.");
  try {
    const { body, done } = fileBody(request, size);
    await Promise.all([env.MEDIA.put(reserved.mediaKey, await body, { httpMetadata: { contentType }, customMetadata: { fileName } }), done]);
  } catch (err) {
    await db.prepare(DROP_SQL).bind(reserved.id).run().catch(() => {});
    throw err;
  }
  let tagged = false;
  if (take) {
    // The claim is the guard: only one upload takes a take.
    const claimed = await db.prepare(CLAIM_TAKE_SQL).bind(take.id, reserved.id, now).run();
    if (claimed?.meta?.changes) {
      const people = (await db.prepare(TAKE_PEOPLE_SQL).bind(take.id).all()).results ?? [];
      await db.batch([
        db.prepare(TAG_TAKE_SQL).bind(reserved.id, take.id),
        ...people.map((p, i) => db.prepare(ATTACH_PERSON_SQL).bind(reserved.id, p.email, now + i, p.guest_id)),
        ...people.flatMap((p) => [db.prepare(SESSION_DONE_SQL).bind(p.session_id, now), db.prepare(UPLOAD_EVENT_SQL).bind(p.session_id, now)]),
      ]);
      tagged = people.length > 0;
    }
  }
  maybePrune(context);
  return json({ code: reserved.code, file_name: fileName, uploaded_at: new Date(now).toISOString(), ...(tagged ? { tagged: true } : {}) });
}

// The log is the team's: each row's code opens that song (hear, download, and while the party is
// off, its share, art and vote switches), so a stranger gets 401 before anything is read.
async function log(context) {
  const { request, env } = context;
  await requireMember(request, env);
  const db = env.DB;
  const ip = await ipHash(request, env);
  const [limit, rows, named] = await db.batch([
    limitStatement(db, `booth:log:ip:${ip}`, LIMITS.boothLogPerIp),
    db.prepare(LOG_SQL),
    db.prepare(LOG_NAMES_SQL),
  ]);
  assertUnderLimit(limit, LIMITS.boothLogPerIp, "requests");
  const names = new Map();
  for (const n of named.results ?? []) names.set(n.track_id, [...(names.get(n.track_id) ?? []), firstOf(n.name)]);
  return json({
    tracks: (rows.results ?? []).map((r) => ({ code: r.code, file_name: r.file_name, title: r.title || null, names: names.get(r.id) ?? [], uploaded_at: new Date(r.uploaded_at).toISOString(), opened: r.opened, size: r.size ?? null, public: r.public === 1, art_url: artUrl(r), people: r.people, everyone_in: allIn(r.people, r.opted) })),
  });
}

const NOT_FOUND = "No track with that code yet. Ask your engineer.";
// A code that found nothing, on any booth route: it is counted against the lookup limits (5 a
// minute, 30 an hour), so the share routes give a guesser no more tries than the lookup does.
async function miss(context, ip, now) {
  const db = context.env.DB;
  const [minute, hour] = await db.batch([
    limitStatement(db, `booth:look:ip:${ip}:m`, LIMITS.boothLookupPerMinute, now),
    limitStatement(db, `booth:look:ip:${ip}:h`, LIMITS.boothLookupPerHour, now),
  ]);
  assertUnderLimit(minute, LIMITS.boothLookupPerMinute, "tries");
  assertUnderLimit(hour, LIMITS.boothLookupPerHour, "tries");
  throw new HttpError(404, "not_found", NOT_FOUND);
}
async function underEditLimit(context, ip, now) {
  const db = context.env.DB;
  assertUnderLimit(await limitStatement(db, `booth:edit:ip:${ip}`, LIMITS.boothEditsPerMinute, now).all(), LIMITS.boothEditsPerMinute, "changes");
}

// The way in: the code WITH an email. A bad email is refused before any code is looked at (no
// try is spent). The right code counts one open, attaches the email (the same email again is the
// same person, nothing changes) and answers the track with this person's own state and the
// counts. Only the email they typed comes back, never anyone else's.
async function enter(context, code) {
  const { request, env } = context;
  const email = cleanEmail((await readJson(request)).email);
  if (!email) throw new HttpError(400, "bad_email", "Enter your email.");
  const db = env.DB;
  const now = Date.now();
  const ip = await ipHash(request, env);
  const [minute, hour] = await db.batch([
    limitStatement(db, `booth:look:ip:${ip}:m`, LIMITS.boothLookupPerMinute, now),
    limitStatement(db, `booth:look:ip:${ip}:h`, LIMITS.boothLookupPerHour, now),
  ]);
  assertUnderLimit(minute, LIMITS.boothLookupPerMinute, "tries");
  assertUnderLimit(hour, LIMITS.boothLookupPerHour, "tries");
  const row = isCode(code) ? (await db.prepare(OPEN_SQL).bind(code, now).all()).results?.[0] : null;
  if (!row) throw new HttpError(404, "not_found", NOT_FOUND);
  // While the party is on, the code is for hearing and downloading only: the song's people are
  // the group picked at the upload, and typing the code never adds anyone to it.
  // A party song (and, while the party is on, every song): typing its code never puts anyone on it, and
  // a TBZ code can be guessed (TBZ1, TBZ2 …), so the code and a typed email only find it. Who is asking
  // comes from a verified session (provenKey, whoOnSong); without one the song plays and downloads here only
  // once it is in the contest (it is public on the voting page then), and every change is refused.
  if (needsSession(env, row.code)) return opened(context, row, email);
  const [, people] = await db.batch([
    db.prepare(ATTACH_SQL).bind(row.id, email, now),
    db.prepare(PEOPLE_SQL).bind(row.id),
  ]);
  maybePrune(context);
  return json({ ...toTrack(row), ...youAnd(people.results ?? [], email) });
}

// A song that needs a proven asker, as the typed email may see it (enter, and a claim once it is on).
async function opened(context, row, email) {
    const { env } = context;
    const db = env.DB;
    const now = Date.now();
    const code = row.code;
    const song = await readSong(db, code);
    const production = env.APP_ENV === "production";
    const key = await provenKey(context, song.track, email);
    const me = whoOnSong(song.track, song.people, key, production);
    const onIt = Boolean(me);
    const entry = await entryOf(db, song.track);
    const track = toTrack(row);
    const hears = entry.entered || onIt;
    if (!hears) { track.audio_url = null; track.download_url = null; }
    const contest = holidayOn(env) ? contestView(song, me, { ...entry, closed: await contestClosed(env, now), production, nye: nyeOn(env) }) : undefined;
    if (contest) contest.you.verified = Boolean(key); // a proven mailbox that is not on this song is still proven
    maybePrune(context);
    const you = youAnd(song.people, me);
    return json({ ...track, locked: !hears, ...you, you: { ...you.you, email: me ?? email, verified: Boolean(key) }, contest });
}

// ── Record first, claim later ──────────────────────────────────────────────────────────────────
// The claim's guard against guessing: every ask takes one of the lookup tries (5 a minute, 30 an hour per
// connection) BEFORE the code is looked at, so asks racing each other cannot pass the limit and a blocked
// connection learns nothing; a right code gives its try back, so friends on one Wi-Fi do not block each other.
// The claim itself keeps the try (`freeOnlyIfOpen`) on a song that cannot be claimed: TBZ and 4-digit codes are
// guessable, and it opens the song for an email already on it, so emails must not be tried without limit.
async function findClaim(context, code, { freeOnlyIfOpen = false } = {}) {
  const { request, env } = context;
  const db = env.DB;
  const now = Date.now();
  const ip = await ipHash(request, env);
  const keys = [[`booth:look:ip:${ip}:m`, LIMITS.boothLookupPerMinute], [`booth:look:ip:${ip}:h`, LIMITS.boothLookupPerHour]];
  const counts = await db.batch(keys.map(([k, l]) => limitStatement(db, k, l, now)));
  keys.forEach(([, l], i) => assertUnderLimit(counts[i], l, "tries"));
  const row = isCode(code) ? await db.prepare(CLAIM_LOOK_SQL).bind(code).first() : null;
  if (!row) throw new HttpError(404, "not_found", NOT_FOUND);
  const open = row.open === 1 && isClaimCode(row.code);
  if (open || !freeOnlyIfOpen) await db.batch(keys.map(([k, l]) => refundStatement(db, k, l, now)));
  return { ...row, open };
}
const claimOff = () => { throw new HttpError(404, "claim_off", "Enter your email to open your song."); };
async function claimLookup(context) {
  // Off, every song asks for the email, as before claiming (a 200: the page's first step is not an error).
  if (!claimOn(context.env)) return json({ state: "email" });
  const body = await readJson(context.request);
  const row = await findClaim(context, codeFrom(body.code));
  // Someone coming back to their own song is not asked to claim it twice: code + an email on it already opens it.
  const key = keyOf(cleanEmail(body.email) || "");
  const back = row.open && key && ((await context.env.DB.prepare(PEOPLE_SQL).bind(row.id).all()).results ?? []).some((p) => keyOf(p.email) === key);
  maybePrune(context);
  // "claim": the song can take another person, so the opened song offers it to a friend sharing the device.
  return json(back ? { state: "email", claim: true } : { state: row.open ? "open" : "email" });
}
// No emailed code here (Scooter: "No second emailed code at this step"): the random code is what proves they
// were handed this song, and from then on code + this email opens it (provenKey). The same mailbox again is
// the same person: nothing is added or renamed.
async function claim(context, code) {
  const { request, env } = context;
  if (!claimOn(env)) claimOff();
  const body = await readJson(request);
  const name = cleanText(body.name, PARTY_NAME_MAX);
  if (!name) throw new HttpError(400, "name_required", "Enter your name.");
  const email = cleanEmail(body.email);
  const key = email && keyOf(email);
  if (!key) throw new HttpError(400, "bad_email", "Enter an email address that works.");
  if (body.agree_terms !== true) throw new HttpError(400, "terms_required", "Tick the box to confirm you are 18 or older and agree to the guest recording terms.");
  const song = await findClaim(context, code, { freeOnlyIfOpen: true });
  const db = env.DB;
  const now = Date.now();
  const people = async () => (await db.prepare(PEOPLE_SQL).bind(song.id).all()).results ?? [];
  const mine = (rows) => rows.find((p) => keyOf(p.email) === key)?.email;
  let on = mine(await people());
  if (!on) {
    if (!song.open) throw new HttpError(409, "not_claimable", "This song already has its people. Enter your email to open it.");
    await db.prepare(CLAIM_SQL).bind(song.id, email, now, name, termsVersionFor(env)).run();
    on = mine(await people());
    if (!on) throw new HttpError(409, "song_full", `This song already has ${CLAIM_MAX_PEOPLE} people on it. Ask your engineer.`);
  }
  const row = (await db.prepare(OPEN_SQL).bind(code, now).all()).results?.[0];
  if (!row) throw new HttpError(404, "not_found", NOT_FOUND);
  maybePrune(context);
  return opened(context, row, on);
}

// ── The holiday contest ────────────────────────────────────────────────────────────────────────
const partyOff = () => { throw new HttpError(404, "party_off", "Nothing on right now."); };
// NYE has no vote, contest or prize: nothing new goes in, and no title or choice is taken for one.
const noContest = () => { throw new HttpError(404, "contest_off", "There is no vote tonight."); };
async function contestFor(env, code, email, now, song) {
  const s = song ?? await readSong(env.DB, code);
  return contestView(s, email, { ...(await entryOf(env.DB, s.track)), closed: await contestClosed(env, now), production: env.APP_ENV === "production", nye: nyeOn(env) });
}
// The song's entry is the whole song's (Scooter, 19 Nov 2026: "Any group member can enter or withdraw
// it for everyone. Show who last changed it, and preserve its votes if it's withdrawn and entered
// again."; his final rules, sections 2 and 9, settle the waiver question). Anyone on the song (403 not_attached
// otherwise: typing the code is not enough) who signed up at /join ticks Enter, agreeing to the
// linked rules: who, when and which rules are kept on the booth row, the change is a row in
// booth_contest_changes, and the song is in the vote. Anyone on it unticks: out for everyone, the
// change kept the same way, its votes untouched. Nothing moves after voting ends.
async function contest(context, code) {
  const { request, env } = context;
  if (!holidayOn(env)) partyOff();
  if (nyeOn(env)) noContest();
  const body = await readJson(request);
  if (typeof body.enter !== "boolean") throw new HttpError(400, "bad_enter", "Send { enter: true } or { enter: false }.");
  if (body.enter && body.agree !== true) throw new HttpError(400, "agree_required", "Tick the box to agree to the official rules.");
  const now = Date.now();
  const ip = await ipHash(request, env);
  await underEditLimit(context, ip, now);
  const { track_id: trackId, email } = await access(context, ip, now, code, body.email);
  if (await contestClosed(env, now)) throw new HttpError(403, "voting_closed", "Voting has closed, so songs can no longer go in or come out.");
  const db = env.DB;
  const song = await readSong(db, code);
  const me = song.people.find((p) => p.email === email);
  if (body.enter && !isHost(song.track, email, env.APP_ENV === "production") && !me?.name) throw new HttpError(409, "not_signed_up", "Sign up at the QR code with this same email first, then tick the box.");
  // A tick that changes nothing (already in, already out) is not a change: no history row.
  const changes = body.enter !== Boolean(song.track.contest_entered_at);
  const log = changes ? [db.prepare(CHANGE_SQL).bind(trackId, email, me?.guest_id ?? null, body.enter ? 1 : 0, now, body.enter ? RULES_VERSION : null)] : [];
  if (!body.enter) await db.batch([db.prepare(WITHDRAW_SQL).bind(trackId), db.prepare(UNMARK_ALL_SQL).bind(trackId), ...log]);
  else await db.batch([db.prepare(ENTER_SQL).bind(trackId, email, now, RULES_VERSION), db.prepare(MARK_PERSON_SQL).bind(trackId, email, now, RULES_VERSION), ...log]);
  await syncEntry(env, await readSong(db, code), now);
  maybePrune(context);
  return json({ code, contest: await contestFor(env, code, email, now) }); // read again: the first entry made its vote track
}
// The same view, read again: the page refreshes it every 5 s so everyone on the song sees the
// same names, ticks and status. Its own limit (a bar's Wi-Fi is one address for everyone).
async function contestStatus(context, code) {
  const { request, env } = context;
  if (!holidayOn(env)) partyOff();
  const body = await readJson(request);
  const now = Date.now();
  const ip = await ipHash(request, env);
  assertUnderLimit(await limitStatement(env.DB, `booth:status:ip:${ip}`, LIMITS.boothStatusPerMinute, now).all(), LIMITS.boothStatusPerMinute, "requests");
  const { email } = await access(context, ip, now, code, body.email);
  return json({ code, contest: await contestFor(env, code, email, now) });
}
// The song's title, set by anyone on it: it is the song's name in the vote (and follows it there).
async function setTitle(context, code) {
  const { request, env } = context;
  if (!holidayOn(env)) partyOff();
  if (nyeOn(env)) noContest();
  const body = await readJson(request);
  const title = cleanTitle(body.title);
  if (title === null) throw new HttpError(400, "bad_title", "Send { title: \"…\" }.");
  const now = Date.now();
  const ip = await ipHash(request, env);
  await underEditLimit(context, ip, now);
  const { track_id: trackId, email } = await access(context, ip, now, code, body.email);
  if (await contestClosed(env, now)) throw new HttpError(403, "voting_closed", "Voting has closed, so the title is final.");
  await env.DB.prepare(TITLE_SQL).bind(trackId, title || null).run();
  await syncEntry(env, await readSong(env.DB, code), now);
  return json({ code, title, contest: await contestFor(env, code, email, now) });
}
// The booth page's question "whose song is this?", answered: the next take at the upload station
// (first names, and a word when a sign-up looks like a test or an old one, never any contact
// detail: this route is open), how many more takes wait behind it, and who is still in the booth.
async function inBooth(context) {
  const { request, env } = context;
  if (!holidayOn(env)) return json({ on: false, next: null, queued: 0, in_booth: [] });
  const ip = await ipHash(request, env);
  const db = env.DB;
  const [limit, next, count, booth, recording] = await db.batch([limitStatement(db, `booth:log:ip:${ip}`, LIMITS.boothLogPerIp), db.prepare(NEXT_TAKE_SQL), db.prepare(STATION_TAKES_SQL), db.prepare(IN_BOOTH_NOW_SQL), db.prepare(RECORDING_NOW_SQL)]);
  assertUnderLimit(limit, LIMITS.boothLogPerIp, "requests");
  const take = next.results?.[0] ?? null;
  const people = take ? (await db.prepare(TAKE_PEOPLE_SQL).bind(take.id).all()).results ?? [] : [];
  const now = Date.now();
  return json({
    on: true,
    next: take ? { id: take.id, key: takeKey(take.id, people.length), names: groupLabel(people.map((p) => firstOf(p.name))), size: people.length, people: people.map((p) => ({ first_name: firstOf(p.name), flags: guestFlags(p, now) })) } : null,
    queued: Math.max(0, (count.results?.[0]?.n ?? 0) - (take ? 1 : 0)),
    in_booth: (booth.results ?? []).map((r) => firstOf(r.name)),
    // The song being recorded now: everyone on it, in the booth or already out (a group recording one
    // verse at a time), so the engineer sees the whole group before it reaches the station.
    recording: (recording.results ?? []).map((r) => ({ first_name: firstOf(r.name), in_booth: r.status === "booth" })),
  });
}
// This person's own state and the counts: { you: { email, vote_opt_in }, people, opted, everyone_in }.
function youAnd(rows, email) {
  const me = rows.find((r) => r.email === email);
  return { you: { email, vote_opt_in: me?.vote_opt_in === 1 }, ...countPeople(rows) };
}
// Does this song need a proven asker? Every song while the party is on, and a party song (TBZ + its
// order number, guessable) always. An older 12- or 4-digit song off-party keeps its own rule: the
// email that entered its code is on it.
const needsSession = (env, code) => holidayOn(env) || String(code ?? "").startsWith(PARTY_CODE_PREFIX);
// The asker's mailbox, PROVEN (security review of #28, 9 Dec 2026): the email key of a voter session (the Bearer token
// POST /api/voters/verify gives for the 6-digit code POST …/send-code emailed) whose voter entered that
// code (verified = 1: a voter let in without a code when mail was down is not proven), or, on a preview
// only, the permanent demo's singer (isDemoSinger). Anything else, a typed email included, is null.
// whoOnSong turns it into the song's own address for that mailbox (what every log row records).
// A token that does not verify is null too; a missing signing secret is a 503, never a pass.
async function provenKey(context, track, claimed) {
  const { request, env } = context;
  const token = bearer(request);
  if (token) {
    const id = await verifyVoterToken(env, token);
    const voter = id ? await env.DB.prepare("SELECT email_key, verified FROM voters WHERE id = ?1").bind(id).first() : null;
    if (voter?.verified === 1) return voter.email_key || null;
  }
  const typed = cleanEmail(claimed);
  if (!typed) return null;
  if (isDemoSinger(track, typed, env.APP_ENV === "production")) return keyOf(typed);
  // Scooter's ask (11 Dec 2026): the code plus an email that is ON the song opens it, with no second emailed code.
  // A typed email that is not on the song still proves nothing (null), so the code alone never adds anyone.
  const key = keyOf(typed);
  const people = (await env.DB.prepare(PEOPLE_SQL).bind(track.id).all()).results ?? [];
  return key && whoOnSong(track, people, key, env.APP_ENV === "production") ? key : null;
}
// The mailbox a code proves is the voters' one-account-per-mailbox key (jane+bars@ and jane@ are one inbox, as the
// vote already counts them), so the proven asker is the song's own address for that mailbox, or null.
const keyOf = (email) => { const p = parseEmail(email); return p.error ? null : p.emailKey; };
function whoOnSong(track, people, key, production) {
  if (!key) return null;
  const person = people.find((p) => keyOf(p.email) === key);
  if (person) return person.email;
  if (!production && track?.host_email && keyOf(track.host_email) === key) return track.host_email;
  return isDemoSinger(track, DEMO_SONG.email, production) && keyOf(DEMO_SONG.email) === key ? DEMO_SONG.email : null;
}
// Who may change a song: on a song that needs it, the proven asker (provenKey and whoOnSong; 401 verify_email
// without one, whatever email the body claims); on an older song off-party, an email that entered its
// code. One read finds the code and the person together: no row is a wrong code (a lookup try, 404 or
// 429); no person is 403 not_attached. → { track_id, email }: the email every log row records.
async function access(context, ip, now, code, rawEmail) {
  const { env } = context;
  const db = env.DB;
  const production = env.APP_ENV === "production";
  let email = cleanEmail(rawEmail);
  if (isCode(code) && needsSession(env, code)) {
    const track = await db.prepare("SELECT id, code, file_name, host_email FROM booth_tracks WHERE code = ?1").bind(code).first();
    if (!track) return miss(context, ip, now);
    const key = await provenKey(context, track, rawEmail);
    if (!key) throw new HttpError(401, "verify_email", "Confirm your email first: we email you a 6-digit code.");
    email = whoOnSong(track, (await db.prepare(PEOPLE_SQL).bind(track.id).all()).results ?? [], key, production);
    if (!email) throw new HttpError(403, "not_attached", "Enter the code with your email first.");
  }
  const row = isCode(code) ? (await db.prepare(ACCESS_SQL).bind(code, email || "-").all()).results?.[0] : null;
  if (!row) return miss(context, ip, now);
  const onIt = row.person_id !== null && row.person_id !== undefined;
  // The preview demo's host (scripts/demo-song.mjs --host) may change it without being on it.
  if (!email || (!onIt && !isHost(row, email, production) && !isDemoSinger(row, email, production))) throw new HttpError(403, "not_attached", "Enter the code with your email first.");
  return { track_id: row.track_id, email };
}

// The song owner's code (9 Dec 2026): POST /api/booth/tracks/<code>/send-code { email } emails the
// vote's 6-digit code (the same code, store, budget and limits as POST /api/voters) to an email that is
// ON the song; POST /api/voters/verify { email, code } then gives the session every change sends as a
// Bearer token. An email not on the song is refused before anything is sent (nobody can mail a stranger
// from here). No code can be sent (mail down, budget spent, codes off): 503, never a session without one.
const SONG_VOTER_SQL = `INSERT INTO voters (name, email, email_key, city, marketing_opt_in, created_at, ip_hash, unverified_reason)
VALUES (?1, ?2, ?3, ?4, 0, ?5, ?6, 'pending')
ON CONFLICT (email_key) DO UPDATE SET name = voters.name
RETURNING id`;
const noCode = () => new HttpError(503, "code_unavailable", "We could not send your code right now. Try again in a little while.");
async function sendSongCode(context, code) {
  const { request, env } = context;
  const body = await readJson(request);
  const parsed = parseEmail(body.email);
  if (parsed.error) throw new HttpError(400, "bad_email", parsed.error);
  const now = Date.now();
  const nowS = Math.floor(now / 1000);
  const ip = await ipHash(request, env);
  await underEditLimit(context, ip, now);
  const db = env.DB;
  const row = isCode(code) && needsSession(env, code) ? (await db.prepare(ACCESS_SQL).bind(code, parsed.email).all()).results?.[0] : null;
  if (!row) return miss(context, ip, now);
  if ((row.person_id === null || row.person_id === undefined) && !isHost(row, parsed.email, env.APP_ENV === "production")) throw new HttpError(403, "not_attached", "That email is not on this song. Use the email you signed up with.");
  if (!verificationStatus(env).available) throw noCode();
  // The voter for this email: one already there, or one made from the person's own sign-up.
  const guest = await db.prepare(GUEST_NAME_CITY_SQL).bind(parsed.email).first();
  const voter = await db.prepare(SONG_VOTER_SQL).bind(guest?.name || parsed.email.split("@")[0], parsed.email, parsed.emailKey, guest?.city ?? "", new Date(now).toISOString(), ip).first();
  const take = await takeSendSlot(env, voter.id, nowS);
  if (take.refused === "cooldown") {
    if (take.liveFor > 0) return json({ sent: false, email: parsed.email, resend_in_seconds: take.wait, expires_in_seconds: take.liveFor });
    throw new HttpError(429, "resend_cooldown", `You can ask for a new code in ${take.wait} seconds.`, { retry_after_seconds: take.wait });
  }
  if (take.refused === "hourly") throw new HttpError(429, "code_limit", "That is the most codes for this email in an hour. Use the newest one, or try again later.", { retry_after_seconds: take.wait });
  if (take.refused) throw noCode();
  const fresh = newCode();
  // To the song's own address that was typed (it is on the song), the inbox the performer uses here; the voter row
  // may hold another spelling of the same mailbox (jane+votes@), which the code proves just the same.
  const mail = await sendMail(env, parsed.email, songCodeEmail(fresh));
  if (!mail.ok) {
    if (mail.sent === "no") await releaseSendSlot(db, take.slot);
    throw noCode();
  }
  await storeCode(env, db, voter.id, fresh, nowS);
  return json({ sent: true, email: parsed.email, resend_in_seconds: VERIFICATION.resendCooldown, expires_in_seconds: VERIFICATION.codeTtl });
}

// This person's own consent to the public vote, on or off; the answer carries the counts so the
// page can say who is still out (as a number, never a name).
async function vote(context, code) {
  const { request, env } = context;
  if (nyeOn(env)) noContest();
  const body = await readJson(request);
  if (typeof body.opt_in !== "boolean") throw new HttpError(400, "bad_opt_in", "Send { opt_in: true } or { opt_in: false }.");
  const now = Date.now();
  const ip = await ipHash(request, env);
  await underEditLimit(context, ip, now);
  const { track_id: trackId, email } = await access(context, ip, now, code, body.email);
  const db = env.DB;
  const [, people] = await db.batch([
    db.prepare(VOTE_SQL).bind(trackId, email, body.opt_in ? 1 : 0, body.opt_in ? now : null),
    db.prepare(PEOPLE_SQL).bind(trackId),
  ]);
  maybePrune(context);
  return json({ code, ...youAnd(people.results ?? [], email) });
}

// The share switch: anyone attached to the song may flip it either way ("share is anyone's
// call"). A track from before the share existed has no share id yet: it gets one here, on its
// first publish.
async function setPublic(context, code) {
  const { request, env } = context;
  const body = await readJson(request);
  if (typeof body.public !== "boolean") throw new HttpError(400, "bad_public", "Send { public: true } or { public: false }.");
  const now = Date.now();
  const ip = await ipHash(request, env);
  await underEditLimit(context, ip, now);
  await access(context, ip, now, code, body.email);
  // While the party is on, publishing (the first Share) is anyone's on the song (access, above).
  const row = (await env.DB.prepare(PUBLIC_SQL).bind(code, body.public ? 1 : 0, shareId()).all()).results?.[0];
  if (!row) return miss(context, ip, now); // taken down between the check and the write
  maybePrune(context);
  return json({ code, public: row.public === 1, share_id: row.public === 1 ? row.share_id : null });
}

// The artwork: the page sends a square JPEG it made itself (the email in the x-email header: the
// body is the picture); the server takes image/jpeg or image/png, at most 2 MB, and reads the
// first bytes to be sure. A new picture is a new key; the old object is left where it is
// (unguessable, harmless) and forgotten by the row.
async function setArt(context, code) {
  const { request, env } = context;
  const ext = artType(request.headers.get("content-type"));
  if (!ext) throw new HttpError(415, "not_image", "Artwork is a JPEG or PNG picture.");
  const size = artSize(request.headers.get("content-length"));
  if (size === null) throw new HttpError(413, "bad_size", "Artwork has to be between 1 byte and 2 MB, with its size declared.");
  if (!request.body) throw new HttpError(400, "empty_body", "The request has no picture in it.");
  const now = Date.now();
  const ip = await ipHash(request, env);
  await underEditLimit(context, ip, now);
  const db = env.DB;
  await access(context, ip, now, code, request.headers.get("x-email"));
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength !== size) throw new HttpError(400, "bad_size", "The picture is not the size the request declared.");
  if (artMagic(bytes) !== ext) throw new HttpError(415, "not_image", "That is not a JPEG or PNG picture.");
  const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");
  const key = artKey(ext, hash);
  await env.MEDIA.put(key, bytes, { httpMetadata: { contentType: ext === "png" ? "image/png" : "image/jpeg" } });
  const row = (await db.prepare(ART_SQL).bind(code, key).all()).results?.[0];
  if (!row) { // taken down between the check and the write
    await env.MEDIA.delete(key).catch(() => {});
    return miss(context, ip, now);
  }
  maybePrune(context);
  return json({ code, art_url: artUrl(row) });
}

// The listen page's read, by share id only. A private track and an unknown id answer the same
// status and the same words (only the error code differs, for the page), and nothing is counted
// as an open: opens are the rapper's own.
async function listen(context, id) {
  const { request, env } = context;
  const db = env.DB;
  const ip = await ipHash(request, env);
  assertUnderLimit(await limitStatement(db, `booth:listen:ip:${ip}`, LIMITS.boothListenPerMinute).all(), LIMITS.boothListenPerMinute, "requests");
  const row = isShareId(id) ? (await db.prepare(LISTEN_SQL).bind(id).all()).results?.[0] : null;
  if (!row) throw new HttpError(404, "not_found", "Sorry, this song is private.");
  if (row.public !== 1) throw new HttpError(404, "private", "Sorry, this song is private.");
  maybePrune(context);
  // The audio is addressed by the share id, never by its bucket key: a key from before 27 Nov 2026
  // is booth/<code>-<hex>, and the code opens the song's controls (functions/media/[[path]].js).
  return json({ file_name: row.file_name, audio_url: `/media/listen/${id}`, art_url: artUrl(row) });
}

export const onRequest = route({
  async GET(context) {
    const parts = segments(context.params);
    if (parts.length === 1 && parts[0] === "tracks") return log(context);
    if (parts.length === 2 && parts[0] === "listen") return listen(context, parts[1]);
    if (parts.length === 1 && parts[0] === "sessions") return inBooth(context);
    // GET /api/booth/tracks/<code> was the lookup until 4 Oct 2026: there is no track without an email now.
    return fail(404, "not_found", "No such API route.");
  },
  async POST(context) {
    const parts = segments(context.params);
    if (parts.length === 1 && parts[0] === "tracks") return upload(context);
    if (parts.length === 2 && parts[0] === "claim" && parts[1] === "lookup") return claimLookup(context);
    // "tbz1", "TBZ1" and "1" are the same song (codeFrom); anything else stays as typed and misses.
    if (parts.length === 3 && parts[0] === "tracks") parts[1] = codeFrom(parts[1]) || parts[1];
    if (parts.length === 3 && parts[0] === "tracks" && parts[2] === "enter") return enter(context, parts[1]);
    if (parts.length === 3 && parts[0] === "tracks" && parts[2] === "claim") return claim(context, parts[1]);
    if (parts.length === 3 && parts[0] === "tracks" && parts[2] === "vote") return vote(context, parts[1]);
    if (parts.length === 3 && parts[0] === "tracks" && parts[2] === "public") return setPublic(context, parts[1]);
    if (parts.length === 3 && parts[0] === "tracks" && parts[2] === "art") return setArt(context, parts[1]);
    if (parts.length === 3 && parts[0] === "tracks" && parts[2] === "contest") return contest(context, parts[1]);
    if (parts.length === 3 && parts[0] === "tracks" && parts[2] === "contest-status") return contestStatus(context, parts[1]);
    if (parts.length === 3 && parts[0] === "tracks" && parts[2] === "title") return setTitle(context, parts[1]);
    if (parts.length === 3 && parts[0] === "tracks" && parts[2] === "send-code") return sendSongCode(context, parts[1]);
    return fail(404, "not_found", "No such API route.");
  },
});
