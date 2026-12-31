// The words a person can change from /team without a deploy (Scooter, 11 Dec 2026: "quickly edit texts
// ... it reflect once i hit save", for the sign-up page and the voting page). The shipped words stay in
// public/js/join-copy.js and public/js/party-copy.js; a saved row in site_words replaces one of them.
//
// NOT here, on purpose: the recording-terms line and its tick box (what a guest agreed to is kept with
// the sign-up, terms_version), the prize, the short rules and the voting dates. They must say what the
// official rules and the guest terms say, so they change with those papers, never on their own.
import { HttpError } from "./http.js";
import { COPY as JOIN, NYE_COPY } from "../../public/js/join-copy.js";
import { nyeOn } from "./party.js";
import { HOLIDAY } from "../../public/js/party-copy.js";

const H = HOLIDAY.home;
const join = (name, label, max, needs = []) => ({ key: `join.${name}`, page: "join", name, label, max, needs, shipped: JOIN[name] });
const vote = (name, label, max, shipped = H[name]) => ({ key: `vote.${name}`, page: "vote", name, label, max, needs: [], shipped });

export const WORDS = [
  join("headline", "Big headline", 80),
  join("intro", "Paragraph under the headline", 600),
  join("slotTitle", "Heading above the form", 60),
  join("nameLabel", "Label on the name box", 80),
  join("phoneLabel", "Label on the phone box", 80),
  join("emailLabel", "Label on the email box", 80),
  join("cityLabel", "Label on the city box", 80),
  join("instagramLabel", "Label on the Instagram box", 80),
  join("send", "Sign-up button", 40),
  join("doneTitle", "After sign-up: headline", 80),
  join("hello", "After sign-up: greeting", 120, ["{name}"]),
  join("placeN", "After sign-up: place in line", 160, ["{n}"]),
  join("placeNext", "After sign-up: they are next", 160),
  join("placeNow", "After sign-up: it is their turn", 160),
  join("beatsButton", "After sign-up: beats button", 40),
  join("nextWaiting", "After sign-up: while they wait", 300),
  join("placeUpload", "After the booth: song is being saved", 300),
  join("placeDone", "After the booth: song is ready", 300),
  join("nextDone", "After the booth: go again?", 300),
  join("again", "Back in line button", 40),
  vote("lede", "Paragraph at the top", 800),
  vote("tracksTitle", "Heading above the songs", 80),
  vote("emptyTitle", "No songs yet: headline", 80, "The tracks land here soon"),
  vote("emptyNote", "No songs yet: paragraph", 400),
  vote("closedNote", "After voting closes", 300, "Voting closed. Thank you for voting. Every track is still here to play."),
  vote("pageTitle", "Browser tab title", 120),
  vote("shareTitle", "Title when the link is shared", 120),
  vote("shareDescription", "Line when the link is shared", 300),
];
// The NYE night edits its own sign-up words (keys "nye.<name>"): the same boxes without the beats button.
export const NYE_WORDS = WORDS.filter((w) => w.page === "join" && w.name !== "beatsButton").map((w) => ({ ...w, key: `nye.${w.name}`, shipped: NYE_COPY[w.name] ?? w.shipped }));
const wordsFor = (env) => (nyeOn(env) ? NYE_WORDS : WORDS);
const byKey = (list) => new Map(list.map((w) => [w.key, w]));

export const EDITOR_SQL = "SELECT words_editor FROM team_members WHERE id = ?1 AND removed_at IS NULL";
const READ_SQL = "SELECT key, value FROM site_words";
const CHANGES_SQL = "SELECT c.key, c.before_value, c.after_value, c.at, m.email FROM site_words_changes c LEFT JOIN team_members m ON m.id = c.member_id ORDER BY c.id DESC LIMIT 20";

// One page's saved words by their copy name ({ headline: "…" }), {} when nothing is saved. A database
// that does not answer leaves the shipped words: an edit can never take a page down.
export async function savedWords(env, page) {
  try {
    const { results } = await env.DB.prepare(READ_SQL).all();
    // /holiday-party keeps the December 13 voting page's saved words on the NYE night.
    const known = byKey(page === "join" ? wordsFor(env) : WORDS);
    return Object.fromEntries((results ?? []).map((r) => [known.get(r.key), r.value]).filter(([w]) => w?.page === page).map(([w, value]) => [w.name, value]));
  } catch (err) {
    console.error("site words unread", err?.message ?? String(err));
    return {};
  }
}

export async function requireEditor(env, member) {
  const row = await env.DB.prepare(EDITOR_SQL).bind(member.id).first();
  if (!row?.words_editor) throw new HttpError(403, "words_not_yours", "Your sign-in cannot edit the words. Ask Scooter.");
}

export async function wordsView(env) {
  const [saved, changes] = await env.DB.batch([env.DB.prepare(READ_SQL), env.DB.prepare(CHANGES_SQL)]);
  const now = new Map((saved.results ?? []).map((r) => [r.key, r.value]));
  const list = wordsFor(env);
  const known = byKey(list);
  return {
    words: list.map(({ key, page, label, max, needs, shipped }) => ({ key, page, label, max, needs, shipped, value: now.get(key) ?? shipped, changed: now.has(key) })),
    changes: (changes.results ?? []).filter((c) => known.has(c.key)).map((c) => {
      const w = known.get(c.key);
      return { key: c.key, page: w.page, label: w.label, before: c.before_value ?? w.shipped, after: c.after_value ?? w.shipped, by: c.email ?? "", at: new Date(c.at).toISOString() };
    }),
  };
}

// Plain text on one line: no control characters, no doubled spaces. It is written into the pages as
// text (never markup), so "<" is just a "<".
export const cleanWords = (v) => String(v).replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim();

// { words: { "<key>": "<text>" | null } }: null puts the shipped words back. All of it saves, or none.
export async function saveWords(env, member, body) {
  const asked = body?.words;
  if (!asked || typeof asked !== "object" || Array.isArray(asked) || !Object.keys(asked).length) throw new HttpError(400, "words_missing", "Nothing to save.");
  const before = new Map(((await env.DB.prepare(READ_SQL).all()).results ?? []).map((r) => [r.key, r.value]));
  const at = Date.now();
  const steps = [];
  const known = byKey(wordsFor(env));
  for (const [key, raw] of Object.entries(asked)) {
    const w = known.get(key);
    if (!w) throw new HttpError(400, "words_unknown", "Those words cannot be changed here.", { field: key });
    if (raw !== null && typeof raw !== "string") throw new HttpError(400, "words_bad", `${w.label}: type some words.`, { field: key });
    const text = raw === null ? null : cleanWords(raw);
    if (text === "") throw new HttpError(400, "words_empty", `${w.label}: this cannot be empty. Use "Put back the original" to undo your change.`, { field: key });
    if (text !== null && text.length > w.max) throw new HttpError(400, "words_long", `${w.label}: keep it to ${w.max} characters (it is ${text.length}).`, { field: key });
    for (const need of text === null ? [] : w.needs) if (!text.includes(need)) throw new HttpError(400, "words_need", `${w.label}: keep ${need} in it. The page fills that in.`, { field: key });
    const next = text === w.shipped ? null : text;
    const was = before.get(key) ?? null;
    if (next === was) continue;
    steps.push(next === null
      ? env.DB.prepare("DELETE FROM site_words WHERE key = ?1").bind(key)
      : env.DB.prepare("INSERT INTO site_words (key, value, member_id, at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT (key) DO UPDATE SET value = excluded.value, member_id = excluded.member_id, at = excluded.at").bind(key, next, member.id, at));
    steps.push(env.DB.prepare("INSERT INTO site_words_changes (key, before_value, after_value, member_id, at) VALUES (?1, ?2, ?3, ?4, ?5)").bind(key, was, next, member.id, at));
  }
  if (steps.length) await env.DB.batch(steps);
  return wordsView(env);
}

// A page's saved words as a data block its own script reads (a script of type application/json never
// runs, so the page's policy stands). "<" is escaped, so no words can close the block.
export const wordsBlock = (words) => `<script type="application/json" id="tbz-words">${JSON.stringify(words).replace(/</g, "\\u003c")}</script>`;
