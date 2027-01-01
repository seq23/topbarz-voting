// The holiday party's rules with no request in them (Scooter, 17 Nov 2026): the switch, what a
// sign-up is, what a session code is, what the line looks like, and what the team may change.
// Used by functions/api/party/[[path]].js, functions/_lib/contest.js and functions/_lib/state.js.
// Guest data (name, phone, email, city, Instagram) lives in party_guests and is answered to the
// signed-in team only; the public routes answer first names and places in line, never a phone
// number or an email (tests/party.test.mjs).
import { cleanEmail } from "./booth.js";
import { cleanPhone, cleanText } from "./entries.js";

// THE switch: "on" in preview, "off" in production until Scooter says go live (wrangler.toml).
// Off, the party's pages say "Nothing on right now" and its routes answer 404 party_off.
export const holidayOn = (env) => env?.HOLIDAY_EVENT === "on";
// "Record first, claim later" (Scooter, 31 Dec 2026): NYE only (the claim records the NYE recording terms),
// switched by CLAIM_FIRST in wrangler.toml. Off, uploads draw TBZ numbers and the claim routes answer claim_off.
export const claimOn = (env) => holidayOn(env) && env?.PARTY_EVENT === "nye" && env?.CLAIM_FIRST === "on";

// While the party is on, the vote is the party's own songs only: those a booth song put in itself
// (syncEntry gives them source_name "booth:<id>"). The CultureCon tracks stay in the database,
// untouched, and simply are not in /api/state, cannot be liked or commented on, and are not in
// `npm run export -- --party`. Off (production until go-live), every active track is as before.
export const PARTY_TRACK_PREFIX = "booth:";
export const partyTrackClause = (env, alias = "t") => (holidayOn(env) ? ` AND ${alias}.source_name LIKE '${PARTY_TRACK_PREFIX}%'` : "");

// Which rules a guest agreed to when they ticked "Enter the contest". A new text of the rules is a
// new version, so each tick records the words that were on the page.
export const RULES_VERSION = "holiday-2026-final-1"; // Scooter's final Official Rules, 9 Dec 2026
export const RULES_PATH = "/holiday-rules";
// Which Guest Recording Terms a guest agreed to on /join (Scooter's final terms, 9 Dec 2026).
export const TERMS_VERSION = "holiday-2026-terms-final-1";
export const TERMS_PATH = "/holiday-terms";

// The NYE night (Scooter, 30 Dec 2026: "Can we turn the holiday party site into our NYE one for Dumbo
// House?"): the same party machinery (sign-up, line, /team, upload station, song pickup) with no voting,
// contest or prize, and its own recording terms. PARTY_EVENT = "nye" in wrangler.toml turns it on; it
// needs the party switch on too. The December 13 voting page is then served at /holiday-party.
export const nyeOn = (env) => holidayOn(env) && env?.PARTY_EVENT === "nye";
export const HOLIDAY_PATH = "/holiday-party";
export const NYE_TERMS_VERSION = "nye-2026-terms-1";
export const NYE_TERMS_PATH = "/nye-terms";
export const termsVersionFor = (env) => (nyeOn(env) ? NYE_TERMS_VERSION : TERMS_VERSION);
// "Start with an empty line and keep all the old data": npm run new-night closes what is still open and
// writes when it did, in this settings row. The team's line leaves out whoever was done or removed by
// then; every row is kept.
export const LINE_CLEARED_KEY = "party_line_cleared_at";
export const LINE_CLEARED_SQL = `SELECT value FROM settings WHERE key = '${LINE_CLEARED_KEY}'`;
export function sinceCleared(sessions, row) {
  const at = Number(row?.value);
  if (!Number.isFinite(at)) return sessions;
  return sessions.filter((s) => !((s.done_at && s.done_at <= at) || (s.removed_at && s.removed_at <= at)));
}

export const PARTY_NAME_MAX = 80;
export const PARTY_CITY_MAX = 80;
export const PARTY_INSTAGRAM_MAX = 60;
export const SESSION_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ"; // no I or O: never read as 1 or 0
export const SESSION_CODE_TRIES = 25;
export const STATUSES = ["waiting", "booth", "out"];
// The four lanes a group moves through (Scooter's preview notes, 17 Nov 2026): waiting → booth
// (green) → upload ("just out / at the upload station", red: out of the booth, the engineer still
// saving their song) → done (their song was uploaded against them, or the team marked them done).
// Kept as status + done_at (migrations/0011_party_lanes.sql).
export const LANES = ["waiting", "booth", "upload", "done"];
// A fifth lane, "removed" (Scooter, 13 Dec 2026: "take someone out of the waiting line without marking
// them as done or changing the other queue actions"): someone waiting the team took out of the line.
// Kept as removed_at on the session (migrations/0021_party_removed.sql); status stays 'waiting' and
// done_at stays NULL, so they are never Done. Only waiting ↔ removed; every other move is as before.
export const REMOVED = "removed";
export const laneOf = (s) => (s?.removed_at ? REMOVED : s?.status === "out" ? (s.done_at ? "done" : "upload") : s?.status ?? null);
// A lane as the two columns: [status, done?].
export const LANE_COLUMNS = { waiting: ["waiting", false], booth: ["booth", false], upload: ["out", false], done: ["out", true] };
export const OUT_SHOWN = 30; // the most recent sessions that are out, on the team's line

export const isSessionCode = (s) => typeof s === "string" && new RegExp(`^[${SESSION_LETTERS}]{4}$`).test(s);
// What a person types → the code as kept: letters only, upper case, at most 4. "jx qp" → "JXQP".
export const sessionCodeFrom = (raw) => String(raw ?? "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4);
export const isGuestKey = (s) => typeof s === "string" && /^[0-9a-f]{24}$/.test(s);

// Four letters from the platform's random source, with no bias (rejection sampling).
export function randomSessionCode(random = (n) => crypto.getRandomValues(new Uint8Array(n))) {
  let out = "";
  while (out.length < 4) {
    const [v] = random(1);
    if (v < 240) out += SESSION_LETTERS[v % SESSION_LETTERS.length];
  }
  return out;
}
export const guestKey = (random = (n) => crypto.getRandomValues(new Uint8Array(n))) => [...random(12)].map((b) => b.toString(16).padStart(2, "0")).join("");

// An Instagram handle as kept: optional, a leading @ added, letters, digits, dots and underscores.
export function cleanInstagram(raw) {
  const t = cleanText(raw, PARTY_INSTAGRAM_MAX).replace(/^@+/, "").replace(/^https?:\/\/(www\.)?instagram\.com\//i, "").replace(/\/.*$/, "");
  if (!t) return "";
  return /^[A-Za-z0-9._]{1,30}$/.test(t) ? `@${t}` : null;
}

// One person's slot of a sign-up → { ok: true, value } or { ok: false, field, error, message }.
const refuse = (field, error, message, extra = {}) => ({ ok: false, field, error, message, ...extra });
export function parseGuest(b) {
  b = b && typeof b === "object" ? b : {};
  const name = cleanText(b.name, PARTY_NAME_MAX);
  if (!name) return refuse("name", "name_required", "Enter a name.");
  const phone = cleanPhone(b.phone);
  if (!phone) return refuse("phone", "bad_phone", "Enter a phone number we can text.");
  const email = cleanEmail(b.email);
  if (!email) return refuse("email", "bad_email", "Enter an email address that works.");
  const city = cleanText(b.city, PARTY_CITY_MAX);
  if (!city) return refuse("city", "city_required", "Enter a city.");
  const instagram = cleanInstagram(b.instagram ?? "");
  if (instagram === null) return refuse("instagram", "bad_instagram", "That Instagram name does not look right. Leave it empty if you like.");
  return { ok: true, value: { name, phone, email, city, instagram } };
}
// The body of POST /api/party/join: ONE person (Scooter, 18 Nov 2026: "Each person signs up on
// their own ... No group setup on the guest side"). { name, phone, email, city, instagram?, website }.
// A list of several people (the old hand-the-phone-around form) is refused with what to do instead.
// → { ok: true, value: { guests: [one] } } or the problem.
export function parseSignUp(body) {
  const b = body && typeof body === "object" ? body : {};
  if (b.website !== undefined && b.website !== "") return refuse("website", "rejected", "That did not go through.");
  if (Array.isArray(b.guests) && b.guests.length !== 1) return refuse("guests", "one_person", "Each person signs up on their own phone, with their own details.");
  const one = parseGuest(Array.isArray(b.guests) ? b.guests[0] : b);
  if (!one.ok) return { ...one, slot: 0 };
  // Scooter's final Guest Recording Terms (9 Dec 2026): one box, "I am 18 or older. I have read and agree
  // to the Top Barz guest recording terms ...". Required; only true counts.
  if (b.agree_terms !== true) return refuse("agree_terms", "terms_required", "Tick the box to confirm you are 18 or older and agree to the guest recording terms.", { slot: 0 });
  return { ok: true, value: { guests: [one.value] } };
}

// A sign-up the team should look at twice before tapping it into the booth (Scooter, 18 Nov 2026:
// "flag stale test signups at the upload pick ... so test data can't get picked in the first
// place"): "test" for a test name or address, "stale" for one made more than STALE_HOURS ago.
export const STALE_HOURS = 12;
const TEST_EMAIL = /(^test[^@]*@)|(@(example\.(com|org|net)|test\.[a-z]+|mailinator\.com)$)/i;
export function guestFlags(g, now = Date.now()) {
  const flags = [];
  if (/^test\b/i.test(String(g?.name ?? "").trim()) || TEST_EMAIL.test(String(g?.email ?? ""))) flags.push("test");
  if (Number.isFinite(g?.joined_at) && now - g.joined_at > STALE_HOURS * 3600 * 1000) flags.push("stale");
  return flags;
}

// The part of a guest anyone but the team sees.
export function firstOf(name) {
  const first = cleanText(name, PARTY_NAME_MAX).split(" ")[0] ?? "";
  return first.slice(0, 30) || "Guest";
}
// "Jay" · "Jay & Mo" · "Jay, Mo & Kim": a group's name, from first names in sign-up order.
export function groupLabel(firstNames) {
  const n = firstNames.filter(Boolean);
  if (n.length <= 1) return n[0] ?? "";
  return `${n.slice(0, -1).join(", ")} & ${n[n.length - 1]}`;
}

// The line, from session rows (each with `guests`, sign-up order, and status/done_at): the group in
// the booth first, then those waiting in the order they joined (their place: 1, 2, …), then those
// at the upload station (the oldest out first: the engineer's next file is theirs), then the most
// recent that are done. Each carries its `lane`. Sessions nobody is in any more are left out.
export function lineOrder(sessions) {
  const live = sessions.filter((s) => (s.guests ?? []).length > 0).map((s) => ({ ...s, lane: laneOf(s) }));
  const byJoin = (a, b) => a.created_at - b.created_at || a.id - b.id;
  const byOut = (a, b) => (a.status_at ?? 0) - (b.status_at ?? 0) || a.id - b.id;
  const booth = live.filter((s) => s.lane === "booth").sort(byJoin);
  const waiting = live.filter((s) => s.lane === "waiting").sort(byJoin).map((s, i) => ({ ...s, place: i + 1 }));
  const upload = live.filter((s) => s.lane === "upload").sort(byOut);
  const done = live.filter((s) => s.lane === "done").sort((a, b) => (b.done_at ?? 0) - (a.done_at ?? 0)).slice(0, OUT_SHOWN);
  // Taken out of the line: no place (everyone behind moves up), the latest removed first.
  const removed = live.filter((s) => s.lane === REMOVED).sort((a, b) => (b.removed_at ?? 0) - (a.removed_at ?? 0)).slice(0, OUT_SHOWN);
  return [...booth.map((s) => ({ ...s, place: 0 })), ...waiting, ...upload.map((s) => ({ ...s, place: null })), ...done.map((s) => ({ ...s, place: null })), ...removed.map((s) => ({ ...s, place: null }))];
}
// A guest's place: 0 in the booth, 1… waiting, null otherwise (or unknown).
export function placeOf(sessions, sessionId) {
  return lineOrder(sessions).find((s) => s.id === sessionId)?.place ?? null;
}

// A lane change the team asks for: to one of the four, from the one they saw (so two phones
// cannot undo each other's tap in silence).
export function parseStatusChange(body) {
  const b = body && typeof body === "object" ? body : {};
  const known = [...LANES, REMOVED];
  if (!known.includes(b.status)) return refuse("status", "bad_status", "Status is waiting, booth, upload, done or removed.");
  if (!known.includes(b.from)) return refuse("from", "bad_status", "Say which status you saw.");
  if (b.status === b.from) return refuse("status", "same_status", "That is already the status.");
  // Removed is only ever to or from waiting: someone in the booth or at the upload station is on a
  // recording, and taking them out would change the song (they have Back to waiting for that).
  if ((b.status === REMOVED || b.from === REMOVED) && !(b.status === "waiting" || b.from === "waiting")) {
    return refuse("status", "remove_waiting_only", b.status === REMOVED ? "Only someone waiting can be removed from the line. Move them back to waiting first." : "Put them back in line first.");
  }
  // `song` (the old "same song or new?" answer) is no longer asked or read (Sequoia, 9 Dec 2026); a
  // page from before that still sends it is not refused.
  return { ok: true, value: { status: b.status, from: b.from } };
}

// A GIF the team adds to the gallery: Giphy's id and an https URL on giphy.com, with its size.
export function parsePartyGif(body) {
  const b = body && typeof body === "object" ? body : {};
  const id = typeof b.id === "string" ? b.id : "";
  if (!/^[A-Za-z0-9]{1,64}$/.test(id)) return refuse("id", "bad_gif", "That GIF could not be added.");
  let url = null;
  try {
    const u = new URL(String(b.url ?? ""));
    if (u.protocol === "https:" && (u.hostname === "giphy.com" || u.hostname.endsWith(".giphy.com"))) url = u.toString();
  } catch {}
  if (!url) return refuse("url", "bad_gif", "That GIF could not be added.");
  const dim = (v) => (Number.isInteger(v) && v > 0 && v < 5000 ? v : null);
  return { ok: true, value: { id, url, width: dim(b.width), height: dim(b.height), title: cleanText(b.title ?? "", 120) } };
}

// ── SQL (party tables only; the booth's side of the contest is functions/_lib/contest.js) ─────
export const SESSION_BY_CODE_SQL = "SELECT id, code, status FROM party_sessions WHERE code = ?1";
export const NEW_SESSION_SQL = "INSERT OR IGNORE INTO party_sessions (code, created_at, status) VALUES (?1, ?2, 'waiting') RETURNING id, code, status";
// An email's one row, with the lane of the session it is in now (one active place per person).
// The name and city a sign-up gave, for the song owner's voter row (functions/api/booth/[[path]].js sendSongCode).
export const GUEST_NAME_CITY_SQL = "SELECT name, city FROM party_guests WHERE email = ?1";
export const GUEST_BY_EMAIL_SQL = "SELECT g.id, g.session_id, g.name, g.phone, g.city, g.instagram, s.status, s.done_at, s.removed_at FROM party_guests g JOIN party_sessions s ON s.id = g.session_id WHERE g.email = ?1";
export const GUEST_BY_KEY_SQL = "SELECT g.id, g.name, g.session_id, g.terms_version, s.code, s.status, s.done_at, s.removed_at FROM party_guests g JOIN party_sessions s ON s.id = g.session_id WHERE g.guest_key = ?1";
export const INSERT_GUEST_SQL = `INSERT INTO party_guests (session_id, name, phone, email, city, instagram, guest_key, joined_at, ip_hash, terms_at, terms_version) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?8, ?10) RETURNING id`;
// Back in line: the same row, in the new session, with what they typed this time and a new key.
export const REJOIN_GUEST_SQL = `UPDATE party_guests SET session_id = ?2, name = ?3, phone = ?4, city = ?5, instagram = ?6, guest_key = ?7, joined_at = ?8, ip_hash = ?9, terms_at = COALESCE(?10, terms_at), terms_version = CASE WHEN ?10 IS NULL THEN terms_version ELSE ?11 END WHERE id = ?1`; // ?11: the terms that were on the page. ?10: the tick's time on /join; null on a one-tap rejoin (no tick given, the old one kept)
export const VISIT_SQL = "INSERT INTO party_visits (guest_id, session_id, joined_at) VALUES (?1, ?2, ?3)";
// The whole line, small enough to read at once at a bar (sessions with their guests).
export const LINE_SESSIONS_SQL = "SELECT id, code, status, done_at, removed_at, created_at, status_at, texted_at, take_id FROM party_sessions WHERE id IN (SELECT DISTINCT session_id FROM party_guests)";
export const LINE_GUESTS_SQL = "SELECT id, session_id, name, phone, email, city, instagram, joined_at FROM party_guests ORDER BY joined_at, id";
export const SESSION_NAMES_SQL = "SELECT name FROM party_guests WHERE session_id = ?1 ORDER BY joined_at, id";
// To a lane, from the lane the phone saw: ?2 status, ?3 done_at (or NULL), ?4 now, ?5 the status
// seen, ?6 1 when the lane seen had no done_at.
// A removed person is in none of the four lanes: no move but Put back in line reaches them.
export const SET_STATUS_SQL = "UPDATE party_sessions SET status = ?2, done_at = ?3, status_at = ?4 WHERE id = ?1 AND status = ?5 AND ((done_at IS NULL) = ?6) AND removed_at IS NULL RETURNING status, done_at, removed_at, status_at";
// Remove from line / Put back in line: only a session waiting (never in the booth, at the upload
// station or done); status and done_at are never touched.
export const REMOVE_SQL = "UPDATE party_sessions SET removed_at = ?2, removed_by = ?3, status_at = ?2 WHERE id = ?1 AND status = 'waiting' AND done_at IS NULL AND removed_at IS NULL RETURNING status, done_at, removed_at, status_at";
export const PUT_BACK_SQL = "UPDATE party_sessions SET removed_at = NULL, removed_by = NULL, status_at = ?2 WHERE id = ?1 AND status = 'waiting' AND done_at IS NULL AND removed_at IS NOT NULL RETURNING status, done_at, removed_at, status_at";
export const STATUS_EVENT_SQL = "INSERT INTO party_status_events (session_id, from_status, to_status, member_id, at) VALUES (?1, ?2, ?3, ?4, ?5)";
// In the same batch, only log a transition if the preceding guarded UPDATE changed the session.
export const REMOVAL_EVENT_SQL = "INSERT INTO party_status_events (session_id, from_status, to_status, member_id, at) SELECT ?1, ?2, ?3, ?4, ?5 WHERE changes() = 1";
export const TEXTED_SQL = "UPDATE party_sessions SET texted_at = ?2 WHERE id = ?1 RETURNING texted_at";
// ── Takes: who is on the song (Scooter, 18 Nov 2026: "The brand ambassador taps each person into
// the booth and out when the song is done. Those taps define who's on the song."; 19 Nov 2026: "When
// Carlos and Scooter go into the booth and leave one after the other, the upload should belong to
// both, not just the last person out.") ──────────────────────────────────────────────────────────
// A take is one song's recording: everyone in the booth together is on it, one song, one upload,
// one code. People tapped in while someone of it is still in the booth join it. Once everyone of it
// is out, it waits at the upload station and the NEXT person tapped in starts a new song (Sequoia,
// 9 Dec 2026, replacing Scooter's "same song or new?" question of 19 Nov: "never a use case where the
// next person is on the previous song. the next person is going in the booth very quickly b4 engineer
// uploads song anyway"). It ends (closed_at) when the engineer uploads its song or the next person
// starts a new one; then nobody else joins it. So a song is everyone who was in the booth for it, and
// nobody from the song before or after.
// The open take, with how many of it are in the booth now and how many are out waiting on the
// upload: in_booth > 0 → the next person tapped in joins it; everyone out → the next person starts a
// new song (Sequoia, 9 Dec 2026: "never a use case where the next person is on the previous song").
export const OPEN_TAKE_SQL = `SELECT t.id,
  (SELECT COUNT(*) FROM party_sessions s WHERE s.take_id = t.id AND s.status = 'booth') AS in_booth,
  (SELECT COUNT(*) FROM party_sessions s WHERE s.take_id = t.id AND s.status = 'out' AND s.done_at IS NULL) AS out_waiting
  FROM party_takes t WHERE t.closed_at IS NULL AND t.track_id IS NULL ORDER BY t.opened_at DESC, t.id DESC LIMIT 1`;
// A new take, unless one is already open (two phones tapping at once start one recording, not two).
export const NEW_TAKE_SQL = "INSERT INTO party_takes (opened_at) SELECT ?1 WHERE NOT EXISTS (SELECT 1 FROM party_takes WHERE closed_at IS NULL AND track_id IS NULL)";
export const SET_TAKE_SQL = "UPDATE party_sessions SET take_id = ?2 WHERE id = ?1";
// The team's "New song": the open take takes nobody else in.
export const END_TAKE_SQL = "UPDATE party_takes SET closed_at = ?2 WHERE id = ?1 AND closed_at IS NULL";
// "Done, no song" for its last person: a take nobody is waiting on any more takes nobody else in.
export const CLOSE_TAKE_SQL = "UPDATE party_takes SET closed_at = ?2 WHERE id = ?1 AND closed_at IS NULL AND track_id IS NULL AND NOT EXISTS (SELECT 1 FROM party_sessions s WHERE s.take_id = ?1 AND s.done_at IS NULL AND s.status IN ('booth', 'out'))";
// Back in the booth from the upload station (an undo): the take is open again until its song is up,
// unless another recording has started since (then it simply waits until this person is out again).
export const REOPEN_TAKE_SQL = "UPDATE party_takes SET closed_at = NULL WHERE id = ?1 AND track_id IS NULL AND NOT EXISTS (SELECT 1 FROM party_takes o WHERE o.closed_at IS NULL AND o.track_id IS NULL AND o.id != ?1)";
export const TAKE_OF_SQL = "SELECT t.id, t.closed_at, t.track_id FROM party_takes t JOIN party_sessions s ON s.take_id = t.id WHERE s.id = ?1";
// The next take at the upload station: no song yet, nobody of it in the booth, someone of it out and
// waiting on the upload; the oldest recording first (the engineer's next file is theirs).
const AT_STATION = `t.track_id IS NULL
    AND EXISTS (SELECT 1 FROM party_sessions s WHERE s.take_id = t.id AND s.status = 'out' AND s.done_at IS NULL)
    AND NOT EXISTS (SELECT 1 FROM party_sessions s WHERE s.take_id = t.id AND s.status = 'booth')`;
export const NEXT_TAKE_SQL = `SELECT t.id, t.closed_at FROM party_takes t WHERE ${AT_STATION} ORDER BY t.opened_at, t.id LIMIT 1`;
export const STATION_TAKES_SQL = `SELECT COUNT(*) AS n FROM party_takes t WHERE ${AT_STATION}`;
// A take's people as the upload puts them on the song: everyone of it at the upload station, in the
// order they came out. Their one record (guest id), their email (the contact the code is read
// against) and their name.
export const TAKE_PEOPLE_SQL = `SELECT s.id AS session_id, g.id AS guest_id, g.email, g.name, g.joined_at FROM party_sessions s JOIN party_guests g ON g.session_id = s.id
  WHERE s.take_id = ?1 AND s.status = 'out' AND s.done_at IS NULL ORDER BY s.status_at, s.id`;
// What the upload checks it is still the take the engineer confirmed: its id and how many are on it.
export const takeKey = (id, size) => `${id}.${size}`;
// Who is still in the booth now (first names for the booth page, while no take is at the station).
export const IN_BOOTH_NOW_SQL = "SELECT g.name FROM party_sessions s JOIN party_guests g ON g.session_id = s.id WHERE s.status = 'booth' ORDER BY s.status_at, s.id";
// The song being recorded now, for the booth page: everyone on a take someone is still in the booth
// for, with whether they are in or already out.
export const RECORDING_NOW_SQL = `SELECT g.name, s.status FROM party_sessions s JOIN party_guests g ON g.session_id = s.id
  WHERE s.done_at IS NULL AND s.status IN ('booth', 'out') AND s.take_id IN (SELECT b.take_id FROM party_sessions b WHERE b.status = 'booth' AND b.take_id IS NOT NULL)
  ORDER BY s.status_at, s.id`;
// The upload claims the take: its song, and nobody else joins it.
export const CLAIM_TAKE_SQL = "UPDATE party_takes SET track_id = ?2, closed_at = COALESCE(closed_at, ?3) WHERE id = ?1 AND track_id IS NULL";

export const GIFS_SQL = "SELECT giphy_id, url, width, height, title FROM party_gifs WHERE removed_at IS NULL ORDER BY added_at, id";
// "need to be able to delete all gifs or toggle off all GIFs and leave photos" (Sequoia, 9 Dec 2026):
// the switch is a settings row (absent = shown), and Remove all takes every GIF off in one batch that
// Undo puts back (rows kept, as removing one keeps it).
export const GIFS_SHOWN_KEY = "party_gifs_shown";
export const GIFS_SHOWN_SQL = `SELECT value FROM settings WHERE key = '${GIFS_SHOWN_KEY}'`;
export const SET_GIFS_SHOWN_SQL = `INSERT INTO settings (key, value) VALUES ('${GIFS_SHOWN_KEY}', ?1) ON CONFLICT (key) DO UPDATE SET value = excluded.value`;
export const gifsShown = (row) => row?.value !== "0";
export const REMOVE_ALL_GIFS_SQL = "UPDATE party_gifs SET removed_at = ?1, removed_batch = ?1 WHERE removed_at IS NULL";
export const RESTORE_GIFS_SQL = "UPDATE party_gifs SET removed_at = NULL, removed_batch = NULL WHERE removed_batch = ?1";
export const ADD_GIF_SQL = "INSERT INTO party_gifs (giphy_id, url, width, height, title, added_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6) ON CONFLICT (giphy_id) DO UPDATE SET removed_at = NULL, url = excluded.url";
export const REMOVE_GIF_SQL = "UPDATE party_gifs SET removed_at = ?2 WHERE giphy_id = ?1 AND removed_at IS NULL";

// ── The team's event photos (Sequoia, 9 Dec 2026) ──────────────────────────────────────────────
// The phone sends two JPEGs it made itself (upright, no camera data): the long edge at most 1600 px
// and at most 640 px. The server checks each is a JPEG by its first bytes, its size, and the sizes
// the page says; it keeps both in R2 under photos/party/ with random names.
export const PHOTO_MAX_BYTES = 3 * 1024 * 1024;
export const THUMB_MAX_BYTES = 600 * 1024;
export const PHOTO_EDGE = 1600;
export const THUMB_EDGE = 640;
export const PARTY_PHOTOS_SHOWN = 60;
export const isJpeg = (b) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
// One side in pixels as the page says it: a whole number from 1 to the edge.
const side = (v, max) => { const n = Number(v); return Number.isInteger(n) && n >= 1 && n <= max ? n : null; };
// The sizes of a pair → { ok, value: { width, height, thumb_width, thumb_height } } or the problem.
export function parsePhotoSizes(f) {
  const width = side(f.width, PHOTO_EDGE), height = side(f.height, PHOTO_EDGE);
  const tw = side(f.thumb_width, THUMB_EDGE), th = side(f.thumb_height, THUMB_EDGE);
  if (!width || !height || !tw || !th) return refuse("size", "bad_photo", "That photo could not be added. Try it again.");
  return { ok: true, value: { width, height, thumb_width: tw, thumb_height: th } };
}
export const PHOTOS_SQL = `SELECT id, key, thumb_key, width, height, thumb_width, thumb_height, added_at FROM party_photos WHERE removed_at IS NULL ORDER BY added_at DESC, id DESC LIMIT ${PARTY_PHOTOS_SHOWN}`;
export const ADD_PHOTO_SQL = "INSERT INTO party_photos (key, thumb_key, width, height, thumb_width, thumb_height, added_at, added_by) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8) RETURNING id";
export const REMOVE_PHOTO_SQL = "UPDATE party_photos SET removed_at = ?2, removed_by = ?3 WHERE id = ?1 AND removed_at IS NULL";
export const RESTORE_PHOTO_SQL = "UPDATE party_photos SET removed_at = NULL, removed_by = NULL WHERE id = ?1";
// As /api/state's `photos` carry them (the manifest's shape), newest first.
export const toPhoto = (r, i) => ({ id: r.id, url: `/media/${r.key}`, width: r.width, height: r.height, thumb_url: `/media/${r.thumb_key}`, thumb_width: r.thumb_width, thumb_height: r.thumb_height, alt: `Top Barz at the Christmas party, photo ${i + 1}` });

// ── The voting window the team sets (Sequoia, 9 Dec 2026) ──────────────────────────────────────
// { starts_at, ends_at } as ISO times → { ok, value: { startsAt, endsAt } (ISO, UTC) } or the problem.
// The close must be after the open, and the window at most 60 days long.
export const WINDOW_MAX_DAYS = 60;
export function parseWindow(body) {
  const b = body && typeof body === "object" ? body : {};
  const at = (v) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}T/.test(v) && Number.isFinite(Date.parse(v)) ? Date.parse(v) : null);
  const s = at(b.starts_at), e = at(b.ends_at);
  if (s === null) return refuse("starts_at", "bad_window", "Pick the date and time voting opens.");
  if (e === null) return refuse("ends_at", "bad_window", "Pick the date and time voting closes.");
  if (e <= s) return refuse("ends_at", "bad_window", "Voting has to close after it opens.");
  if (e - s > WINDOW_MAX_DAYS * 86400 * 1000) return refuse("ends_at", "bad_window", `Voting can stay open for ${WINDOW_MAX_DAYS} days at most.`);
  return { ok: true, value: { startsAt: new Date(s).toISOString(), endsAt: new Date(e).toISOString() } };
}

// The gallery's GIFs as /api/state carries them.
export const toGif = (r) => ({ id: r.giphy_id, url: r.url, width: r.width ?? null, height: r.height ?? null, title: r.title || "Holiday GIF" });
