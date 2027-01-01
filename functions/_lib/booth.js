// The booth's rules with no request in them: what a file name may be, what a file may be, what a
// code is and how one is reserved, what an email is, who may change a song and when everyone is in
// for the vote. Used by functions/api/booth/[[path]].js, the media route (the download name) and
// scripts/promote-booth.mjs (the verdict). Booth tracks are their own data (the `booth_tracks` and
// `booth_people` tables, R2 keys under booth/): never tracks, never in the vote (tests/booth.test.mjs).
import { isScooterTaylor, isTestName } from "./exclusions.js";
import { HttpError } from "./http.js";

export const BOOTH_EXTENSIONS = ["wav", "mp3", "m4a", "aif", "aiff", "flac"];
export const BOOTH_MAX_BYTES = 100 * 1024 * 1024;
export const BOOTH_LOG_ROWS = 200;
export const BOOTH_NAME_MAX = 120;
export const BOOTH_CODE_TRIES = 25;
export const BOOTH_DAY_KEY = "booth-uploads-day"; // the one site-wide counter in rate_limits
export const ART_MAX_BYTES = 2 * 1024 * 1024;
export const ART_TYPES = { "image/jpeg": "jpg", "image/png": "png" };
export const EMAIL_MAX = 254;

// ── The people (4 Oct 2026) ──────────────────────────────────────────────────────────────────
// An email as it is kept: trimmed, lower-cased, at most 254 characters, no whitespace, exactly one
// @ with something before it, and a dot after the @ that is neither first nor last. Anything else
// → "" (the caller refuses). The same rule, word for word, is public/js/booth-rules.js cleanEmail,
// so the page refuses what the server would (tests/booth.test.mjs pins the two are the same).
export function cleanEmail(raw) {
  if (typeof raw !== "string") return "";
  const e = raw.trim().toLowerCase();
  if (!e || e.length > EMAIL_MAX || /\s/.test(e)) return "";
  const at = e.indexOf("@");
  if (at < 1 || e.indexOf("@", at + 1) !== -1) return "";
  return /^[^.][^.]*(\.[^.]+)+$/.test(e.slice(at + 1)) ? e : "";
}

// Everyone is in when at least one person is attached and every one of them has opted in:
// nobody attached is NOT everyone in. One definition: the routes (rows), the log (counts) and
// the promotion (rows) all go through here.
export const allIn = (people, opted) => Number(people) > 0 && Number(opted) === Number(people);
export const everyoneIn = (rows) => allIn(rows.length, rows.filter((r) => r.vote_opt_in === 1).length);
export const countPeople = (rows) => ({ people: rows.length, opted: rows.filter((r) => r.vote_opt_in === 1).length, everyone_in: everyoneIn(rows) });

// The only door onto the voting site (scripts/promote-booth.mjs): the verdict, pure. → { ok: true }
// or { ok: false, reason, message }, in this order: the code exists; the file is not Scooter
// Taylor's (the loaders' rule, by file name); production takes no "Test …" file; at least one
// person is attached; every person attached has opted in. Share is anyone's call; the vote is
// everyone's consent.
export function promoteVerdict({ track, people, env } = {}) {
  const rows = Array.isArray(people) ? people : [];
  if (!track || typeof track !== "object" || !isCode(track.code)) return { ok: false, reason: "no_such_code", message: "no booth track has that code" };
  const name = String(track.file_name ?? "");
  if (isScooterTaylor(name.replace(/\.[^.]+$/, ""))) return { ok: false, reason: "scooter_taylor", message: `"${name}" is Scooter Taylor's track, which is never in the vote` };
  if (env === "production" && isTestName(name)) return { ok: false, reason: "test_file_in_production", message: `"${name}" is a test file: test files go to preview only, never production` };
  if (rows.length === 0) return { ok: false, reason: "nobody_attached", message: `nobody has entered code ${track.code} with their email yet, so nobody can have opted in` };
  const { people: n, opted } = countPeople(rows);
  if (!allIn(n, opted)) return { ok: false, reason: "not_everyone_in", message: `${n - opted} of the ${n} people attached to code ${track.code} ${n - opted === 1 ? "has" : "have"} not opted in to the public vote; the vote is everyone's consent` };
  return { ok: true, reason: "everyone_in", message: `all ${n} ${n === 1 ? "person" : "people"} attached to code ${track.code} opted in` };
}

// The engineer's file name as it is kept and shown: the base name only (no folder, whatever the
// separator), printable characters only, at most 120, trimmed. Empty in → "" (the caller refuses).
export function cleanFileName(raw) {
  if (typeof raw !== "string") return "";
  let name = raw;
  try { name = decodeURIComponent(name); } catch {}
  name = name.split(/[\\/]/).pop() ?? "";
  // eslint-disable-next-line no-control-regex
  name = name.replace(/\s+/g, " ").replace(/[\x00-\x1f\x7f]/g, "").trim();
  if (name.startsWith(".")) name = name.replace(/^\.+/, "");
  return name.slice(0, BOOTH_NAME_MAX).trim();
}

// The extension of a cleaned name, lower-case, or null when it is not one the booth takes.
export function audioExtension(name) {
  const m = /\.([A-Za-z0-9]{1,5})$/.exec(name);
  const ext = m?.[1].toLowerCase();
  return ext && BOOTH_EXTENSIONS.includes(ext) ? ext : null;
}

// Audio only: the extension AND the declared type both have to say so.
export function audioType(contentType) {
  const type = String(contentType ?? "").split(";")[0].trim().toLowerCase();
  if (type.startsWith("audio/")) return type;
  if (type === "application/octet-stream") return type;
  return null;
}

// The content-length header → bytes, or null when it is missing, not a number, 0 or over the cap.
export function uploadSize(contentLength) {
  if (!/^\d{1,12}$/.test(String(contentLength ?? "").trim())) return null;
  const n = Number(contentLength);
  return n > 0 && n <= BOOTH_MAX_BYTES ? n : null;
}

// What goes in the content-disposition header: ASCII only, no quote, backslash or control
// character, so the browser saves the file under the engineer's name and nothing can escape the
// quotes. A name that is nothing but non-ASCII becomes "track".
export function downloadName(raw) {
  const clean = cleanFileName(raw).replace(/[^\x20-\x7e]/g, "").replace(/["\\]/g, "").trim();
  return clean || "track";
}

// A code is one of three shapes. While the holiday party is on, a song's code is TBZ + its order
// number (Sequoia, 9 Dec 2026: "a 4 digit code beginning with TBZ[number order] should be the code.
// scooter and jeff get the same code = TBZ1 b/c they were the first ones to go"): short, read out
// loud, and everyone on the song shares it. Such a code is guessable by design, so with the party on
// a code only hears and downloads, the controls stay with the song's own people (403 not_attached
// for anyone else) and lookups stay rate-limited. With the party off, a code is twelve digits from
// the platform's random source, with no bias (rejection sampling: a byte of 250 or more is drawn
// again), so it cannot be found by trying them; the four-digit codes from before 27 Nov 2026 still
// open their songs.
export const CODE_LENGTH = 12;
export const LEGACY_CODE_LENGTH = 4;
export const PARTY_CODE_PREFIX = "TBZ";
export function randomCode(random = (n) => crypto.getRandomValues(new Uint8Array(n))) {
  let code = "";
  while (code.length < CODE_LENGTH) {
    for (const b of random(CODE_LENGTH)) {
      if (b < 250 && code.length < CODE_LENGTH) code += String(b % 10);
    }
  }
  return code;
}
export const partyCode = (n) => `${PARTY_CODE_PREFIX}${n}`;
export const isCode = (s) => typeof s === "string" && /^(\d{4}|\d{12}|TBZ[1-9]\d{0,6})$/.test(s);
// What a person typed → the code as kept, or "" for nothing usable. "tbz 1", "TBZ-1", "Tbz1" →
// "TBZ1"; 4 or 12 digits (spaces or dashes between groups allowed) → those digits (a code from
// before); any other number of digits → TBZ + that number ("1" → "TBZ1", "07" → "TBZ7"). The same rule,
// word for word, is public/js/booth-rules.js codeFrom (tests/booth.test.mjs pins the two are the same).
export function codeFrom(raw) {
  const t = String(raw ?? "").toUpperCase().replace(/[\s.\-_#]/g, "");
  const m = /^TBZ0*([1-9]\d{0,6})$/.exec(t);
  if (m) return partyCode(m[1]);
  if (/^(\d{4}|\d{12})$/.test(t)) return t;
  const n = /^0*([1-9]\d{0,6})$/.exec(t);
  return n ? partyCode(n[1]) : "";
}

// The key is 32 random hex characters and never the code: an audio address (the listen page, the
// vote's player) hands out nothing that opens the song's controls. Keys from before 27 Nov 2026
// are booth/<code>-<16 hex>; they keep working where they are.
export function mediaKey(ext, random = (n) => crypto.getRandomValues(new Uint8Array(n))) {
  const hex = [...random(16)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `booth/${hex}.${ext}`;
}

// A key made by mediaKey above: random characters only, never the code. A key from before 27 Nov
// 2026 (booth/<code>-<hex>) is not, and is never handed to a page anyone else reads.
export const isCodeFreeKey = (key) => typeof key === "string" && /^booth\/[0-9a-f]{32}\.[a-z0-9]{1,5}$/.test(key);

// The share id: 16 hex characters from the platform's random source, drawn on its own, so it is
// never the code, never made from the code, and cannot be guessed (2^64 of them).
export function shareId(random = (n) => crypto.getRandomValues(new Uint8Array(n))) {
  return [...random(8)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
export const isShareId = (s) => typeof s === "string" && /^[0-9a-f]{16}$/.test(s);

// Artwork: image/jpeg or image/png by the declared type → its extension, or null.
export function artType(contentType) {
  const type = String(contentType ?? "").split(";")[0].trim().toLowerCase();
  return ART_TYPES[type] ?? null;
}
// … and by the first bytes (the magic number): "jpg" | "png" | null. The two have to agree.
export function artMagic(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes ?? []);
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  if (b.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => b[i] === v)) return "png";
  return null;
}
// The content-length header → bytes, or null when it is missing, not a number, 0 or over 2 MB.
export function artSize(contentLength) {
  if (!/^\d{1,9}$/.test(String(contentLength ?? "").trim())) return null;
  const n = Number(contentLength);
  return n > 0 && n <= ART_MAX_BYTES ? n : null;
}
// The artwork's key: random characters (never the code, never the share id) plus the content hash.
export function artKey(ext, hashHex, random = (n) => crypto.getRandomValues(new Uint8Array(n))) {
  const hex = [...random(8)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `booth/art/${hex}-${String(hashHex).slice(0, 10)}.${ext}`;
}

// Reserves a code by inserting the row: the UNIQUE constraint on `code` is the only arbiter, so
// two uploads racing can never share one. A collision is retried with a fresh code, a bounded
// number of times. → { id, code, mediaKey }, or null when every try collided. `party`: the code is
// TBZ + the next order number (booth_codes; each number is drawn once, never reused), else 12 random digits.
// The share id is drawn here too, so every track has one from the start (private until the
// rapper flips the switch); a track from before the share existed gets one on its first publish.
const INSERT_SQL = `INSERT OR IGNORE INTO booth_tracks (code, file_name, content_type, size, media_key, uploaded_at, share_id)
  VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7) RETURNING id`;
export const DRAW_NUMBER_SQL = "INSERT INTO booth_codes (drawn_at) VALUES (?1) RETURNING n";
export async function reserveCode(db, { fileName, contentType, size, ext, uploadedAt, party = false }, { random, tries = BOOTH_CODE_TRIES } = {}) {
  for (let i = 0; i < tries; i++) {
    const code = party ? partyCode((await db.prepare(DRAW_NUMBER_SQL).bind(uploadedAt).first()).n) : randomCode(random);
    const key = mediaKey(ext);
    const res = await db.prepare(INSERT_SQL).bind(code, fileName, contentType, size, key, uploadedAt, shareId()).all();
    const id = res.results?.[0]?.id;
    if (id !== undefined) return { id, code, mediaKey: key };
  }
  return null;
}

// The log carries how many people are attached to each track and how many opted in (counts, never
// an email): the page says "3 people" and "all in".
export const LOG_SQL = `SELECT t.id, t.code, t.file_name, t.title, t.size, t.uploaded_at, t.opened, t.public, t.art_key, COUNT(p.id) AS people, COALESCE(SUM(p.vote_opt_in), 0) AS opted FROM booth_tracks t LEFT JOIN booth_people p ON p.track_id = t.id GROUP BY t.id ORDER BY t.uploaded_at DESC, t.id DESC LIMIT ${BOOTH_LOG_ROWS}`;
// The people on the log's songs, by their one record (the upload or the team's re-point put them on):
// "Today's uploads" names everyone on each song (Sequoia, 9 Dec 2026: "should show code, the track, the
// name of the participants in that booth session"). The log is the signed-in team's only.
export const LOG_NAMES_SQL = `SELECT p.track_id, COALESCE(p.claim_name, g.name) AS name FROM booth_people p LEFT JOIN party_guests g ON g.id = p.guest_id
  WHERE COALESCE(p.claim_name, g.name) IS NOT NULL AND p.track_id IN (SELECT id FROM booth_tracks ORDER BY uploaded_at DESC, id DESC LIMIT ${BOOTH_LOG_ROWS}) ORDER BY p.attached_at, p.id`;
export const OPEN_SQL = "UPDATE booth_tracks SET opened = opened + 1, last_opened_at = ?2 WHERE code = ?1 RETURNING id, code, file_name, media_key, size, uploaded_at, public, share_id, art_key";
// The people: entering a code attaches the email to that track (the same email again is the same
// person: UNIQUE (track_id, email)); the people of one track are read by its id; one person's own
// opt-in is set by track and email; and the change routes ask whether this email is attached to
// this code in the same read that finds the code (no row: a wrong code; no person: not attached).
export const ATTACH_SQL = "INSERT OR IGNORE INTO booth_people (track_id, email, attached_at) VALUES (?1, ?2, ?3)";
export const PEOPLE_SQL = "SELECT email, vote_opt_in FROM booth_people WHERE track_id = ?1";
export const VOTE_SQL = "UPDATE booth_people SET vote_opt_in = ?3, opted_at = ?4 WHERE track_id = ?1 AND email = ?2 RETURNING vote_opt_in";
export const ACCESS_SQL = "SELECT t.id AS track_id, t.code, t.file_name, t.host_email, p.id AS person_id FROM booth_tracks t LEFT JOIN booth_people p ON p.track_id = t.id AND p.email = ?2 WHERE code = ?1";
export const DROP_SQL = "DELETE FROM booth_tracks WHERE id = ?1";
// Claiming (Scooter, 31 Dec 2026). Only a song whose code is the 12 random digits (never TBZ<n> or an old 4-digit
// code, both guessable) and on which everyone, if anyone, arrived by claiming: a song with people from /join or
// from the team keeps the flow it had. The insert says both rules again, so two claims racing cannot pass them.
export const CLAIM_MAX_PEOPLE = 10;
export const isClaimCode = (code) => typeof code === "string" && /^\d{12}$/.test(code);
const NOBODY_UNCLAIMED = "NOT EXISTS (SELECT 1 FROM booth_people WHERE track_id = ?1 AND claim_terms_at IS NULL)";
export const CLAIM_LOOK_SQL = `SELECT b.id, b.code, ${NOBODY_UNCLAIMED.replace("?1", "b.id")} AS open FROM booth_tracks b WHERE code = ?1`;
export const CLAIM_SQL = `INSERT OR IGNORE INTO booth_people (track_id, email, attached_at, claim_name, claim_terms_at, claim_terms_version)
  SELECT ?1, ?2, ?3, ?4, ?3, ?5 WHERE (SELECT COUNT(*) FROM booth_people WHERE track_id = ?1) < ${CLAIM_MAX_PEOPLE} AND ${NOBODY_UNCLAIMED}`;
// The share: the switch (a track from before the share existed gets its id now), the artwork,
// and the listen page's read, by share id only (never the code), which never counts an open.
export const PUBLIC_SQL = "UPDATE booth_tracks SET public = ?2, share_id = COALESCE(share_id, ?3) WHERE code = ?1 RETURNING public, share_id";
export const ART_SQL = "UPDATE booth_tracks SET art_key = ?2 WHERE code = ?1 RETURNING art_key";
export const LISTEN_SQL = "SELECT file_name, media_key, art_key, public FROM booth_tracks WHERE share_id = ?1";

export const artUrl = (row) => (row.art_key ? `/media/${row.art_key}` : null);
// The rapper's view of their track. The share id is handed out only while the track is public:
// a private track has no link to give.
export const toTrack = (row) => ({
  code: row.code,
  file_name: row.file_name,
  audio_url: `/media/${row.media_key}`,
  download_url: `/media/${row.media_key}?dl=1`,
  size: row.size ?? null,
  uploaded_at: new Date(row.uploaded_at).toISOString(),
  public: row.public === 1,
  share_id: row.public === 1 && row.share_id ? row.share_id : null,
  art_url: artUrl(row),
});

// The file goes to R2 as it arrives, never held in memory: on the Workers runtime the body is
// piped through a FixedLengthStream of the declared size, which R2 streams and which fails the
// upload if the bytes do not match the declared length. The handler tests run on Node, where the
// local R2 proxy cannot take a stream, so there (and only there) the body is read whole first.
export function fileBody(request, size) {
  if (typeof FixedLengthStream === "function") {
    const fixed = new FixedLengthStream(size);
    const piping = request.body.pipeTo(fixed.writable);
    return { body: fixed.readable, done: piping };
  }
  const done = request.arrayBuffer().then((buf) => {
    if (buf.byteLength !== size) throw new HttpError(400, "bad_size", "The file is not the size the request declared.");
    return buf;
  });
  return { body: done, done };
}
