// The holiday contest's song flow (Scooter, 17 Nov 2026, and his consolidated revision list of
// 18 Nov 2026, which wins where they differ): the song on /track, and its going into the vote by
// itself. The second door from the booth onto the vote, beside scripts/promote-booth.mjs; both
// refuse the same things.
//
// Who is on a song: exactly the people the brand ambassador tapped into the booth and out for that
// recording (a take, functions/_lib/party.js), put on it by the engineer's upload, each by their one
// record (booth_people.guest_id), never by a match on a typed email or phone. The team re-points a
// song that landed on the wrong people, and every re-point is kept (booth_repoints). Typing a song's
// code with an email lets anyone hear and download it, and see who has access; it never puts them on.
//
// Everyone on a song holds its controls (Scooter, 19 Nov 2026: "Every group member should get the
// song controls using their email and the song code, including title, artwork and contest entry. An
// unrelated email shouldn't unlock those controls."; this replaces the first-come manager of 18 Nov).
// The entry is the whole song's ("Make contest entry a shared song-level setting. Any group member
// can enter or withdraw it for everyone. Show who last changed it, and preserve its votes if it's
// withdrawn and entered again."): anyone on it ticks "Enter the contest" (agreeing to the linked
// rules) and the song is in the vote by itself, solo or group; anyone on it unticks it and it is out
// (active = 0; likes kept; entered again, it is the same track with the same votes). Every change is a
// row in booth_contest_changes, and the newest is shown as who last changed it. The team can pull any
// song from /team. After the end nothing moves.
import { fileBody, isCodeFreeKey, mediaKey } from "./booth.js";
import { END_SETTING_SQL, START_SETTING_SQL, votingPhase } from "./config.js";
import { HttpError } from "./http.js";
import { isScooterTaylor, isTestName } from "./exclusions.js";
import { HOLIDAY_PATH, RULES_PATH, firstOf, groupLabel, holidayOn } from "./party.js";

export const TITLE_MAX = 60;

// A song's title as kept: printable, single-spaced, at most 60 characters. "" clears it.
export function cleanTitle(raw) {
  if (typeof raw !== "string") return null;
  // eslint-disable-next-line no-control-regex
  return raw.replace(/[\x00-\x1f\x7f]/g, " ").replace(/\s+/g, " ").trim().slice(0, TITLE_MAX).trim();
}

// The verdict, pure. track: the booth row (with its contest_* columns); people: [{ name (from the
// sign-up, or null) }]. In this order: the track exists; nothing about it is Scooter Taylor's (the
// file, the title or anyone on it); production takes no "Test …" file; the team has not pulled it;
// somebody is on it; someone on it ticked Enter.
// → { ok, reason, message, step: "not_entered" | "in" | null }.
export function contestVerdict({ track, people, production } = {}) {
  const rows = Array.isArray(people) ? people : [];
  const no = (reason, message, step = null) => ({ ok: false, reason, message, step });
  if (!track || typeof track !== "object") return no("no_such_code", "no booth track has that code");
  const file = String(track.file_name ?? "");
  const where = isScooterTaylor(file.replace(/\.[^.]+$/, "")) ? "file" : isScooterTaylor(String(track.title ?? "")) ? "title" : rows.some((r) => r.name && isScooterTaylor(String(r.name))) ? "person" : null;
  if (where) return { ...no("scooter_taylor", "Scooter Taylor's track is never in the vote"), where };
  if (production && isTestName(file)) return no("test_file_in_production", "test files go to preview only, never production");
  if (track.pulled_at) return no("pulled_by_team", "the team took this song out of the vote");
  if (rows.length === 0) return no("nobody_attached", "nobody is on this song yet: the team puts its people on it from /team");
  if (!track.contest_entered_at) return no("not_entered", "nobody on this song has entered it yet", "not_entered");
  return { ok: true, reason: "entered", message: "entered", step: "in" };
}

// The song's name in the vote: its title, else the group's first names ("Jay, Mo & Kim").
export const voteLabel = (track, people) => cleanTitle(track?.title ?? "") || groupLabel(people.map((p) => firstOf(p.name))) || "Holiday song";

const slugify = (s) => String(s).normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50);
// A slug no other track has (a slug is a link people have texted, so one given is never changed).
export function freshSlug(label, taken) {
  const base = slugify(label) || "song";
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}

// ── I/O ──────────────────────────────────────────────────────────────────────────────────────
export const CONTEST_TRACK_SQL = "SELECT id, code, file_name, media_key, title, vote_track_id, party_session_id, party_take_id, pulled_at, manager_email, manager_at, host_email, contest_entered_by, contest_entered_at FROM booth_tracks WHERE code = ?1";
// The entry: ticked (who, when, which rules) by anyone on the song. Unticking clears it.
export const ENTER_SQL = "UPDATE booth_tracks SET contest_entered_by = COALESCE(contest_entered_by, ?2), contest_entered_at = COALESCE(contest_entered_at, ?3), contest_rules_version = ?4 WHERE id = ?1";
export const WITHDRAW_SQL = "UPDATE booth_tracks SET contest_entered_by = NULL, contest_entered_at = NULL, contest_rules_version = NULL, contest_confirmed_by = NULL, contest_confirmed_at = NULL WHERE id = ?1";
export const MARK_PERSON_SQL = "UPDATE booth_people SET contest_opt_in = 1, contest_at = ?3, rules_version = ?4 WHERE track_id = ?1 AND email = ?2";
export const UNMARK_ALL_SQL = "UPDATE booth_people SET contest_opt_in = 0, contest_at = NULL, rules_version = NULL WHERE track_id = ?1";
// Every Enter and withdraw, kept (migrations/0015_contest_changes.sql): who, which way, when, which rules.
export const CHANGE_SQL = "INSERT INTO booth_contest_changes (track_id, email, guest_id, entered, at, rules_version) VALUES (?1, ?2, ?3, ?4, ?5, ?6)";
export const LAST_CHANGE_SQL = "SELECT email, entered, at FROM booth_contest_changes WHERE track_id = ?1 ORDER BY at DESC, id DESC LIMIT 1";
// A person's name: from their one record when the upload or the team put them on by it
// (guest_id), else (rows from before 18 Nov 2026) the sign-up of that same address.
export const NAME_OF = "COALESCE(p.claim_name, (SELECT g.name FROM party_guests g WHERE g.id = p.guest_id), CASE WHEN p.guest_id IS NULL THEN (SELECT g.name FROM party_guests g WHERE g.email = p.email) END)";
// The team's songs: every song that is or could be in the contest (in the vote now or pulled, from a
// take or a group, or with anyone on it who signed up), entered or not, and every song uploaded in
// the last two days with nobody on it, so a song needing its people is in front of the team.
export const TEAM_SONGS_SQL = `SELECT b.id, b.code, b.title, b.file_name, b.media_key, b.uploaded_at, b.party_session_id, b.party_take_id, b.pulled_at, b.contest_entered_at, t.label, t.active,
  (SELECT g.name FROM party_guests g WHERE g.email = b.contest_entered_by) AS entered_by_name,
  (SELECT c.entered FROM booth_contest_changes c WHERE c.track_id = b.id ORDER BY c.at DESC, c.id DESC LIMIT 1) AS changed_entered,
  (SELECT c.at FROM booth_contest_changes c WHERE c.track_id = b.id ORDER BY c.at DESC, c.id DESC LIMIT 1) AS changed_at,
  (SELECT g.name FROM booth_contest_changes c JOIN party_guests g ON g.email = c.email WHERE c.track_id = b.id ORDER BY c.at DESC, c.id DESC LIMIT 1) AS changed_by_name,
  (SELECT COUNT(*) FROM booth_people p WHERE p.track_id = b.id) AS people
  FROM booth_tracks b LEFT JOIN tracks t ON t.id = b.vote_track_id
  WHERE b.vote_track_id IS NOT NULL OR b.party_session_id IS NOT NULL OR b.party_take_id IS NOT NULL
     OR EXISTS (SELECT 1 FROM booth_people p JOIN party_guests g ON g.id = p.guest_id OR (p.guest_id IS NULL AND g.email = p.email) WHERE p.track_id = b.id)
     OR EXISTS (SELECT 1 FROM booth_people p WHERE p.track_id = b.id AND p.claim_terms_at IS NOT NULL)
     OR (b.uploaded_at > (CAST(strftime('%s', 'now') AS INTEGER) - 172800) * 1000 AND NOT EXISTS (SELECT 1 FROM booth_people p WHERE p.track_id = b.id))
  ORDER BY b.uploaded_at DESC, b.id DESC LIMIT 200`;
// One song's people for the team: their record and name. Never the email here (the team reads
// contact details from the line, where they are already answered to the team only).
// The people of every song in the vote, by its vote track: the voting page shows their first names
// beside the song (Scooter, 20 Nov 2026: "Each song on the public voting page should show the people
// on it, so voters can see who made each jingle"). Only the name is read; never an email.
export const VOTE_PEOPLE_SQL = `SELECT b.vote_track_id AS track_id, ${NAME_OF} AS name FROM booth_people p JOIN booth_tracks b ON b.id = p.track_id WHERE b.vote_track_id IS NOT NULL ORDER BY p.attached_at, p.id`;
export const TEAM_SONG_PEOPLE_SQL = `SELECT p.id, p.guest_id, p.email, p.attached_at, ${NAME_OF} AS name FROM booth_people p WHERE p.track_id = ?1 ORDER BY p.attached_at, p.id`;
export const REPOINTS_SQL = "SELECT r.at, r.before_json, r.after_json, r.note, m.email AS by_email FROM booth_repoints r LEFT JOIN team_members m ON m.id = r.member_id WHERE r.track_id = ?1 ORDER BY r.at DESC, r.id DESC LIMIT 10";
// Take out (pulled_at set, with who) or put back (NULL). Likes are kept either way.
export const PULL_SQL = "UPDATE booth_tracks SET pulled_at = ?2, pulled_by = ?3 WHERE code = ?1 AND vote_track_id IS NOT NULL RETURNING code";
// The people of a song with what the contest needs: their record, their name and their box. Their
// emails stay here: only `you` is ever matched against one, and none is answered.
export const CONTEST_PEOPLE_SQL = `SELECT p.email, p.guest_id, p.contest_opt_in, p.attached_at, p.claim_terms_at, ${NAME_OF} AS name FROM booth_people p WHERE p.track_id = ?1 ORDER BY p.attached_at, p.id`;
export const TITLE_SQL = "UPDATE booth_tracks SET title = ?2 WHERE id = ?1";
// The upload, from a take: the song's people by their one record, the take claimed, each person done.
export const ATTACH_PERSON_SQL = "INSERT OR IGNORE INTO booth_people (track_id, email, attached_at, guest_id) VALUES (?1, ?2, ?3, ?4)";
export const TAG_TAKE_SQL = "UPDATE booth_tracks SET party_take_id = ?2 WHERE id = ?1";
export const SESSION_DONE_SQL = "UPDATE party_sessions SET done_at = ?2 WHERE id = ?1 AND done_at IS NULL";
// The upload as a line event (member_id 0: the booth page, not a team member).
export const UPLOAD_EVENT_SQL = "INSERT INTO party_status_events (session_id, from_status, to_status, member_id, at) VALUES (?1, 'upload', 'done', 0, ?2)";
// The team's re-point: the song's people become the records picked. Anyone who claimed the song on /track stays:
// they have no sign-up record to be picked by, so removing "everyone not picked" would lose them.
export const DETACH_ALL_SQL = "DELETE FROM booth_people WHERE track_id = ?1 AND claim_terms_at IS NULL";
export const GUESTS_BY_ID_SQL = "SELECT id, name, email FROM party_guests WHERE id = ?1";
export const REPOINT_LOG_SQL = "INSERT INTO booth_repoints (track_id, member_id, at, before_json, after_json, note) VALUES (?1, ?2, ?3, ?4, ?5, ?6)";
// Everyone who has signed up, for the team's re-point picker (team only).
export const ALL_GUESTS_SQL = "SELECT id, name, email, phone, joined_at FROM party_guests ORDER BY joined_at DESC, id DESC LIMIT 300";

// Whether the song is in the vote right now (its vote track is active), and its link there.
export async function entryOf(db, track) {
  const t = track.vote_track_id ? await db.prepare("SELECT active, slug FROM tracks WHERE id = ?1").bind(track.vote_track_id).first() : null;
  return { entered: t?.active === 1, slug: t?.active === 1 ? t.slug : null };
}
export const isEntered = async (db, track) => (await entryOf(db, track)).entered;

// The song: its row, its people, and the newest change to its entry.
export async function readSong(db, code) {
  const track = await db.prepare(CONTEST_TRACK_SQL).bind(code).first();
  if (!track) return null;
  const [people, change] = await db.batch([db.prepare(CONTEST_PEOPLE_SQL).bind(track.id), db.prepare(LAST_CHANGE_SQL).bind(track.id)]);
  return { track, people: people.results ?? [], change: change.results?.[0] ?? null };
}

async function isClosed(env, now) {
  const [start, end] = await env.DB.batch([env.DB.prepare(START_SETTING_SQL), env.DB.prepare(END_SETTING_SQL)]);
  return votingPhase(env, now, start.results?.[0] ?? null, end.results?.[0] ?? null).closed;
}
export const contestClosed = isClosed;

// The vote's player reads tracks.audio_key on public pages (/api/state), so a vote track never
// points at a key that carries the code. A key from before 27 Nov 2026 (booth/<code>-<hex>) is
// copied to a new random key; the booth's own file is left where it is (the rapper still plays it).
// A bucket that cannot be read or written refuses (503): the song is never entered with the old key.
async function voteAudioKey(env, mediaKeyNow) {
  if (isCodeFreeKey(mediaKeyNow)) return mediaKeyNow;
  const refuse = () => new HttpError(503, "media_unavailable", "The song could not be put in the vote just now. Try again in a minute.");
  const obj = await env.MEDIA.get(mediaKeyNow).catch(() => null);
  if (!obj) throw refuse();
  const ext = /\.([a-z0-9]{1,5})$/i.exec(mediaKeyNow)?.[1]?.toLowerCase() ?? "bin";
  const key = mediaKey(ext);
  try {
    const { body, done } = fileBody(obj, obj.size);
    await Promise.all([env.MEDIA.put(key, await body, { httpMetadata: obj.httpMetadata, customMetadata: obj.customMetadata }), done]);
  } catch (err) {
    console.error("vote audio copy failed", err?.message ?? String(err));
    throw refuse();
  }
  return key;
}

// Puts the song in the vote, or takes it out, to match the verdict. Before the end only: after it
// nothing moves (the result is the result). → { entered, verdict }.
export async function syncEntry(env, song, now = Date.now()) {
  const db = env.DB;
  const { track, people } = song;
  const verdict = contestVerdict({ track, people, production: env.APP_ENV === "production" });
  const current = track.vote_track_id ? await db.prepare("SELECT id, active, audio_key FROM tracks WHERE id = ?1").bind(track.vote_track_id).first() : null;
  if (await isClosed(env, now)) return { entered: current?.active === 1, verdict };
  const iso = new Date(now).toISOString();
  if (!verdict.ok) {
    if (current?.active === 1) await db.prepare("UPDATE tracks SET active = 0, updated_at = ?2 WHERE id = ?1").bind(current.id, iso).run();
    return { entered: false, verdict };
  }
  const label = voteLabel(track, people);
  if (current) {
    const audioKey = await voteAudioKey(env, current.audio_key); // a vote track made before 4 Dec 2026 may still carry the code
    await db.prepare("UPDATE tracks SET active = 1, label = ?2, updated_at = ?3, audio_key = ?4 WHERE id = ?1").bind(current.id, label, iso, audioKey).run();
    return { entered: true, verdict };
  }
  const audioKey = await voteAudioKey(env, track.media_key);
  const existing = (await db.prepare("SELECT slug, sort FROM tracks").all()).results ?? [];
  const slug = freshSlug(label, new Set(existing.map((t) => t.slug)));
  const sort = existing.reduce((m, t) => Math.max(m, t.sort), 0) + 10;
  // source_name is the booth row's own id, so two engineers' files both called "Take 1.wav" are two songs.
  const row = await db.prepare(
    `INSERT INTO tracks (slug, label, source_name, audio_key, duration_ms, sort, active, created_at, updated_at)
     VALUES (?1, ?2, ?3, ?4, NULL, ?5, 1, ?6, ?6)
     ON CONFLICT (source_name) DO UPDATE SET active = 1, label = excluded.label, audio_key = excluded.audio_key, updated_at = excluded.updated_at RETURNING id`,
  ).bind(slug, label, `booth:${track.id}`, audioKey, sort, iso).first();
  await db.prepare("UPDATE booth_tracks SET vote_track_id = ?2 WHERE id = ?1").bind(track.id, row.id).run();
  return { entered: true, verdict };
}

const COPY_SOMEONE = "someone on the song";
const COPY_HOST = "the demo's host";
// The demo song's host: the one email scripts/demo-song.mjs named with --host, on the preview only.
// They hold the song's controls without being one of its people, so the verdict never sees their name.
export const isHost = (track, email, production) => !production && Boolean(email) && Boolean(track?.host_email) && track.host_email === email;
// The preview's permanent demo (scripts/demo-song.mjs; Scooter, 1 Dec 2026: "A fixed 4-digit code and a test email that
// always work"): its singer's address is a reserved test domain that can never receive the song owner's emailed code, so on
// a preview, and only for that one song with that one email, the email stands in for the code. Production never honours it.
export const DEMO_SONG = { code: "2733", file: "Holiday Demo - Jingle Bells.wav", email: "jingle.demo@example.com" };
export const isDemoSinger = (track, email, production) => !production && email === DEMO_SONG.email && String(track?.code) === DEMO_SONG.code && track?.file_name === DEMO_SONG.file;
// A first name for an email that changed the song: one of its people, the demo's host, or (re-pointed
// off since) "someone on the song". Never the email.
const nameFor = (track, people, email) => {
  const p = people.find((x) => x.email === email);
  return p?.name ? firstOf(p.name) : track.host_email && email === track.host_email ? COPY_HOST : COPY_SOMEONE;
};

// What /track sees, the same for everyone with the code: who has access (first names), whether it
// is entered, and who last entered or withdrew it, and when. `you.performer` says whether the asker
// is one of the song's people, which is what holds the controls (`you.can_manage`). First names only;
// the one email is the asker's own, and it is not in here. `vote_url` is the voting page, at this
// song when it is in.
export function contestView(song, email, { entered, closed, production, slug = null, nye = false }) {
  const { track, people, change = null } = song;
  const verdict = contestVerdict({ track, people, production });
  const me = people.find((p) => p.email === email);
  // The preview demo's host (migrations/0014_demo_host.sql) holds the controls without being on it.
  const host = isHost(track, email, production);
  const onIt = Boolean(me) || host;
  return {
    on: true,
    // NYE (functions/_lib/party.js nyeOn): /track keeps who is on the song and its controls, with no
    // contest box, entry line or View Contest.
    ...(nye ? { night: "nye" } : {}),
    rules_url: RULES_PATH,
    title: track.title ?? "",
    entered: Boolean(entered),
    closed: Boolean(closed),
    ticked: Boolean(track.contest_entered_at),
    ticked_by: track.contest_entered_at ? nameFor(track, people, track.contest_entered_by) : null,
    // Who last entered or withdrew it, and when (Scooter, 19 Nov 2026: "Show who last changed it").
    changed: change ? { action: change.entered === 1 ? "entered" : "withdrawn", by: nameFor(track, people, change.email), at: new Date(change.at).toISOString() } : null,
    step: verdict.step,
    // `email` is the PROVEN asker (a verified session, functions/api/booth/[[path]].js provenEmail) or null:
    // a typed email alone never makes anyone a performer (9 Dec 2026).
    you: { performer: onIt, can_manage: onIt, signed_up: Boolean(me?.name) || host, host, verified: Boolean(email) },
    nobody: people.length === 0, // nobody on it yet: the team puts its people on it from /team
    // "Jeff, John and Scooter have access to this song" (Scooter, 18 Nov 2026).
    access: people.map((p) => (p.name ? firstOf(p.name) : null)).filter(Boolean),
    people: people.map((p) => ({ first_name: p.name ? firstOf(p.name) : null, you: p.email === email })),
    blocked: ["scooter_taylor", "test_file_in_production", "pulled_by_team"].includes(verdict.reason) ? verdict.reason : null,
    // Where the page says it: a preview's test entry, or the live site (Scooter, 18 Nov 2026: neutral
    // words, "No policy framing, and nothing about who can or cannot enter").
    production: Boolean(production),
    // "View Contest should open the contest page with all the entered tracks" (Scooter, 19 Nov 2026).
    vote_url: nye ? `${HOLIDAY_PATH}${entered && slug ? `#${slug}` : ""}` : entered && slug ? `/#${slug}` : "/",
  };
}
export { holidayOn };

// The team's view of one song on /team: its name in the vote (or, never entered, its title, its
// people's first names, or its file), in or out, who is on it, who last entered or withdrew it, and its re-points.
export const teamSong = (row, people = [], repoints = []) => ({
  code: row.code,
  label: row.label || cleanTitle(row.title ?? "") || groupLabel(people.filter((p) => p.name).map((p) => firstOf(p.name))) || String(row.file_name ?? "").replace(/\.[^.]+$/, "") || row.code,
  file_name: row.file_name,
  // The song's own file, as a download (team routes only: /team's "Download all songs" and the songs CSV).
  download_url: row.media_key ? `/media/${row.media_key}?dl=1` : null,
  uploaded_at: row.uploaded_at ? new Date(row.uploaded_at).toISOString() : null,
  entered: row.active === 1,
  pulled: Boolean(row.pulled_at),
  pulled_at: row.pulled_at ? new Date(row.pulled_at).toISOString() : null,
  people: row.people,
  needs_people: row.people === 0,
  ticked: Boolean(row.contest_entered_at),
  ticked_by: row.contest_entered_at && row.entered_by_name ? firstOf(row.entered_by_name) : null,
  changed: row.changed_at ? { action: row.changed_entered === 1 ? "entered" : "withdrawn", by: row.changed_by_name ? firstOf(row.changed_by_name) : COPY_SOMEONE, at: new Date(row.changed_at).toISOString() } : null,
  members: people.map((p) => ({ id: p.id, guest_id: p.guest_id ?? null, name: p.name ?? null, first_name: p.name ? firstOf(p.name) : null, signed_up: Boolean(p.name), attached_at: new Date(p.attached_at).toISOString() })),
  repoints: repoints.map((r) => ({ at: new Date(r.at).toISOString(), by: r.by_email ?? null, before: namesIn(r.before_json), after: namesIn(r.after_json), note: r.note || "" })),
});
const namesIn = (json) => { try { return (JSON.parse(json) ?? []).map((p) => p.name ?? "").filter(Boolean); } catch { return []; } };

// The team's songs with their people and re-points, in one round trip each.
export async function teamSongs(db) {
  const rows = (await db.prepare(TEAM_SONGS_SQL).all()).results ?? [];
  if (rows.length === 0) return [];
  const [people, repoints] = await Promise.all([
    db.batch(rows.map((r) => db.prepare(TEAM_SONG_PEOPLE_SQL).bind(r.id))),
    db.batch(rows.map((r) => db.prepare(REPOINTS_SQL).bind(r.id))),
  ]);
  return rows.map((r, i) => teamSong(r, people[i].results ?? [], repoints[i].results ?? []));
}
