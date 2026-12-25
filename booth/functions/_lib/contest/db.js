// Queries for entering, voting and settling a contest. Every write names its own conditions so two callers at once cannot both win.
import { newId } from "../core/http.js";

const first = (env, sql, ...p) => env.DB.prepare(sql).bind(...p).first();
const all = async (env, sql, ...p) => (await env.DB.prepare(sql).bind(...p).all()).results || [];

export const contestById = (env, id) => first(env,
  `SELECT c.id, c.kind, c.venue_id, c.campaign_id, c.name, c.prompt, c.prize_text, c.flyer_key, c.starts_at, c.ends_at, c.status, c.is_sample,
          m.brand_name, m.accent_color, m.separate_ad_use_consent
   FROM contests c LEFT JOIN campaigns m ON m.id = c.campaign_id WHERE c.id = ?1`, id);

// The song a finished session made, and who made it: the entry's owner is never trusted from the request.
export const songOfSession = (env, session_id) => first(env,
  `SELECT g.id, g.venue_id, g.booth_id, g.title, g.display_name, g.is_sample, b.slug AS booth_slug, o.customer_email
   FROM songs g JOIN sessions s ON s.id = g.session_id JOIN orders o ON o.id = s.order_id JOIN booths b ON b.id = g.booth_id
   WHERE g.session_id = ?1 AND g.deleted_at IS NULL`, session_id);

// Does this contest run at this booth? A bar contest runs at its own venue; a brand challenge at the booths it was launched to.
export const contestAtBooth = (env, contest, booth_id, venue_id) => contest.kind === "bar"
  ? Promise.resolve(contest.venue_id === venue_id)
  : first(env, "SELECT 1 AS ok FROM campaign_booths WHERE campaign_id = ?1 AND booth_id = ?2", contest.campaign_id, booth_id).then(Boolean);

// One statement: the entry goes in only while the contest is live and open. The UNIQUE(song_id) answers "already in a contest".
export async function insertEntry(env, { contest, song, public_ok, ad_use_ok, now }) {
  const id = newId("ent");
  try {
    const r = await env.DB.prepare(
      `INSERT INTO contest_entries (id, contest_id, song_id, venue_id, public_ok, ad_use_ok, entered_at, is_sample)
       SELECT ?1, c.id, ?3, ?4, ?5, ?6, ?7, ?8 FROM contests c WHERE c.id = ?2 AND c.status = 'live' AND (c.ends_at IS NULL OR c.ends_at > ?7)`,
    ).bind(id, contest.id, song.id, song.venue_id, public_ok ? 1 : 0, ad_use_ok ? 1 : 0, now, song.is_sample).run();
    return r.meta?.changes ? { id } : { error: "closed" };
  } catch (e) {
    if (/UNIQUE/i.test(String(e?.message))) return { error: "already_in" };
    throw e;
  }
}

export const entriesOf = (env, contest_id) => all(env,
  `SELECT e.id, e.song_id, e.public_ok, e.ad_use_ok, e.entered_at, g.title, g.display_name, o.customer_email
   FROM contest_entries e JOIN songs g ON g.id = e.song_id JOIN sessions s ON s.id = g.session_id JOIN orders o ON o.id = s.order_id
   WHERE e.contest_id = ?1 AND g.deleted_at IS NULL AND e.disqualified_at IS NULL`, contest_id);

export const activeVotes = (env, contest_id) => all(env, "SELECT id, entry_id, created_at FROM vote_events WHERE contest_id = ?1 AND active = 1", contest_id);

export const entryOfContest = (env, contest_id, entry_id) => first(env,
  `SELECT e.id, o.customer_email FROM contest_entries e JOIN songs g ON g.id = e.song_id JOIN sessions s ON s.id = g.session_id JOIN orders o ON o.id = s.order_id
   WHERE e.id = ?1 AND e.contest_id = ?2 AND e.public_ok = 1 AND g.deleted_at IS NULL AND e.disqualified_at IS NULL`, entry_id, contest_id);

// The vote goes in only while its contest is live and not past its end (checked in the same statement, so a vote cannot slip in
// after the close). One active row per voter per entry (the unique index); no row is ever updated or deleted.
export async function insertVote(env, { contest_id, entry_id, voter_key, first_name, email, device_id, now, is_sample }) {
  try {
    const r = await env.DB.prepare(
      `INSERT INTO vote_events (id, contest_id, entry_id, voter_key, first_name, email, device_id, flag, active, created_at, is_sample)
       SELECT ?1, c.id, ?3, ?4, ?5, ?6, ?7, 'unverified_test', 1, ?8, ?9 FROM contests c
       WHERE c.id = ?2 AND c.status = 'live' AND (c.ends_at IS NULL OR c.ends_at > ?8) AND (c.starts_at IS NULL OR c.starts_at <= ?8)`,
    ).bind(newId("vot"), contest_id, entry_id, voter_key, first_name, email, device_id, now, is_sample).run();
    return r.meta?.changes ? { ok: true } : { error: "closed" };
  } catch (e) {
    if (/UNIQUE/i.test(String(e?.message))) return { error: "already_voted" };
    throw e;
  }
}

export const winnerRow = (env, contest_id) => first(env, "SELECT entry_id, votes, confirmed_at FROM contest_winners WHERE contest_id = ?1", contest_id);

export const insertWinner = (env, { contest_id, entry_id, votes, now, is_sample }) => env.DB.prepare(
  `INSERT OR IGNORE INTO contest_winners (id, contest_id, entry_id, votes, created_at, is_sample)
   SELECT ?1, ?2, ?3, ?4, ?5, ?6 WHERE EXISTS (SELECT 1 FROM contest_entries WHERE id = ?3 AND contest_id = ?2 AND disqualified_at IS NULL)
     AND NOT EXISTS (SELECT 1 FROM contests WHERE id = ?2 AND prize_status = 'handed_over')`,
).bind(newId("win"), contest_id, entry_id, votes, now, is_sample).run();

export const confirmWinner = async (env, { contest_id, venue_id, by, now }) => (await env.DB.prepare(
  `UPDATE contest_winners SET confirmed_at = ?3, confirmed_by = ?4 WHERE contest_id = ?1 AND confirmed_at IS NULL
     AND EXISTS (SELECT 1 FROM contests c WHERE c.id = ?1 AND c.venue_id = ?2 AND c.kind = 'bar')`,
).bind(contest_id, venue_id, now, by).run()).meta?.changes > 0;

export const setFlyer = (env, contest_id, venue_id, key) => env.DB.prepare(
  "UPDATE contests SET flyer_key = ?3 WHERE id = ?1 AND venue_id = ?2 AND kind = 'bar'").bind(contest_id, venue_id, key).run();

export const songKeyOfEntry = async (env, entry_id) => (await first(env,
  `SELECT t.mix_key FROM contest_entries e JOIN songs g ON g.id = e.song_id JOIN takes t ON t.id = g.take_id WHERE e.id = ?1 AND e.public_ok = 1 AND g.deleted_at IS NULL AND e.disqualified_at IS NULL`, entry_id))?.mix_key || null;

export const makeSongPublic = (env, song_id) => env.DB.prepare("UPDATE songs SET visibility = 'public' WHERE id = ?1").bind(song_id).run();

// ---- disqualifying, and the prize ----
// Who is out and why, by the name they sang under. No email.
export const disqualifiedOf = (env, contest_id) => all(env,
  `SELECT e.id, g.title, g.display_name AS name, e.disqualified_reason AS reason, e.disqualified_at AS at
   FROM contest_entries e JOIN songs g ON g.id = e.song_id WHERE e.contest_id = ?1 AND e.disqualified_at IS NOT NULL AND g.deleted_at IS NULL
   ORDER BY e.disqualified_at DESC`, contest_id);

// One batch, which D1 runs as one transaction: the entry is marked once, and if it held the win the winner row goes with it so the next
// in line can be written. An entry whose prize has already been handed over is not touched.
export async function disqualifyEntry(env, { contest_id, entry_id, reason, by, now }) {
  const wasWinner = `EXISTS (SELECT 1 FROM contest_winners w JOIN contest_entries e ON e.id = w.entry_id
    WHERE w.contest_id = ?1 AND w.entry_id = ?2 AND e.disqualified_at IS NOT NULL)`;
  const r = await env.DB.batch([
    env.DB.prepare(`UPDATE contest_entries SET disqualified_at = ?3, disqualified_by = ?4, disqualified_reason = ?5
      WHERE contest_id = ?1 AND id = ?2 AND disqualified_at IS NULL AND NOT EXISTS (SELECT 1 FROM contest_winners w JOIN contests c ON c.id = w.contest_id
        WHERE w.contest_id = ?1 AND w.entry_id = ?2 AND c.prize_status = 'handed_over')`).bind(contest_id, entry_id, now, by, reason),
    env.DB.prepare(`UPDATE contests SET prize_status = NULL, prize_by = NULL, prize_at = NULL WHERE id = ?1 AND ${wasWinner}`).bind(contest_id, entry_id),
    env.DB.prepare(`DELETE FROM contest_winners WHERE contest_id = ?1 AND entry_id = ?2 AND ${wasWinner}`).bind(contest_id, entry_id),
  ]);
  return Boolean(r[0].meta?.changes);
}

export const prizeRow = (env, contest_id) => first(env,
  "SELECT c.prize_status AS status, c.prize_at AS at, a.role, a.name FROM contests c LEFT JOIN accounts a ON a.id = c.prize_by WHERE c.id = ?1", contest_id);

// A bar's prize moves only once the bar has confirmed its winner; a sponsored challenge has no bar, so its written winner is enough.
export const setPrize = async (env, { contest_id, status, by, now }) => (await env.DB.prepare(
  `UPDATE contests SET prize_status = ?2, prize_by = ?3, prize_at = ?4 WHERE id = ?1 AND COALESCE(prize_status, 'owed') != ?2
     AND EXISTS (SELECT 1 FROM contest_winners w WHERE w.contest_id = ?1 AND (contests.kind = 'brand' OR w.confirmed_at IS NOT NULL))`,
).bind(contest_id, status, by, now).run()).meta?.changes > 0;

export const contestOfCampaign = (env, campaign_id) => first(env, "SELECT id FROM contests WHERE campaign_id = ?1 AND kind = 'brand'", campaign_id);

// ---- sponsored challenges (HQ) ----
export const boothsBySlug = (env, slugs) => all(env,
  `SELECT id, venue_id, slug FROM booths WHERE active = 1 AND slug IN (${slugs.map((_, i) => `?${i + 1}`).join(",")})`, ...slugs);

export const activeBooths = (env) => all(env,
  "SELECT b.slug, b.name, v.name AS venue_name FROM booths b JOIN venues v ON v.id = b.venue_id WHERE b.active = 1 AND v.active = 1 ORDER BY v.name, b.name");

export const challengeList = (env) => all(env,
  `SELECT c.id, c.brand_name, c.name, c.status, c.ends_at, c.is_sample, k.id AS contest_id,
          (SELECT COUNT(*) FROM contest_entries e WHERE e.contest_id = k.id AND e.disqualified_at IS NULL) AS entries,
          (SELECT COUNT(*) FROM vote_events v WHERE v.contest_id = k.id AND v.active = 1 AND v.entry_id IN (SELECT id FROM contest_entries WHERE disqualified_at IS NULL)) AS votes,
          (SELECT group_concat(b.slug, ', ') FROM campaign_booths x JOIN booths b ON b.id = x.booth_id WHERE x.campaign_id = c.id) AS booths
     FROM campaigns c JOIN contests k ON k.campaign_id = c.id AND k.kind = 'brand' ORDER BY c.created_at DESC LIMIT 50`);

// Writes the campaign, its contest and its booths together. Each booth joins only while no other live challenge of the same data kind holds
// it: the check and the write are one statement. Returns false (and ends what it wrote) when any booth was refused.
export async function insertChallenge(env, { campaign_id, contest_id, token_hash, v, found, iso, ends }) {
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO campaigns (id, brand_name, name, prompt, must_include, accent_color, session_paid_by, brand_pays_cents, venue_share_bps, separate_ad_use_consent, report_token_hash, starts_at, ends_at, status, is_sample, created_at, starter_ideas)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, 'live', ?14, ?12, ?15)`).bind(campaign_id, v.brand_name, v.name, v.prompt, v.must_include, v.accent_color, v.session_paid_by, v.brand_pays_cents, v.venue_share_bps, v.separate_ad_use_consent, token_hash, iso, ends, v.sample, v.starter_ideas),
    env.DB.prepare(`INSERT INTO contests (id, venue_id, campaign_id, kind, name, prompt, prize_text, prize_real, winner_method, starts_at, ends_at, status, created_at, is_sample)
      VALUES (?1, NULL, ?2, 'brand', ?3, ?4, ?5, 0, 'most_votes', ?6, ?7, 'live', ?6, ?8)`).bind(contest_id, campaign_id, v.name, v.prompt, v.prize_text, iso, ends, v.sample),
    ...found.map((b) => env.DB.prepare(`INSERT INTO campaign_booths (campaign_id, booth_id, venue_id, created_at, is_sample)
      SELECT ?1, ?2, ?3, ?4, ?5 WHERE NOT EXISTS (SELECT 1 FROM campaign_booths x JOIN campaigns k ON k.id = x.campaign_id WHERE x.booth_id = ?2 AND k.status = 'live' AND k.ends_at > ?4 AND k.is_sample = ?5 AND k.id != ?1)`)
      .bind(campaign_id, b.id, b.venue_id, iso, v.sample)),
  ]);
  const got = await first(env, "SELECT COUNT(*) AS n FROM campaign_booths WHERE campaign_id = ?1", campaign_id);
  if (got.n === found.length) return true;
  await env.DB.batch([
    env.DB.prepare("UPDATE campaigns SET status = 'ended', ends_at = ?2 WHERE id = ?1").bind(campaign_id, iso),
    env.DB.prepare("UPDATE contests SET status = 'ended', ends_at = ?2 WHERE id = ?1").bind(contest_id, iso)]);
  return false;
}

export async function endCampaign(env, id, iso) {
  const r = await env.DB.batch([
    env.DB.prepare("UPDATE campaigns SET status = 'ended', ends_at = ?2 WHERE id = ?1 AND status = 'live'").bind(id, iso),
    env.DB.prepare("UPDATE contests SET status = 'ended', ends_at = ?2 WHERE campaign_id = ?1 AND status = 'live'").bind(id, iso),
  ]);
  return Boolean(r[0].meta?.changes);
}

export async function setReportHash(env, id, hash) {
  const r = await env.DB.prepare("UPDATE campaigns SET report_token_hash = ?2 WHERE id = ?1").bind(id, hash).run();
  return Boolean(r.meta?.changes);
}

// ---- the sponsor's report: counts only ----
export const campaignByHash = (env, hash) => first(env,
  "SELECT id, brand_name, name, prompt, must_include, status, starts_at, ends_at, is_sample, session_paid_by, brand_pays_cents FROM campaigns WHERE report_token_hash = ?1", hash);

export async function reportFacts(env, c) {
  const sample = c.is_sample;
  const [sessions, spend, contest, booths] = await Promise.all([
    first(env, "SELECT COUNT(*) AS n FROM orders_now WHERE campaign_id = ?1 AND status_now = 'paid' AND is_sample = ?2", c.id, sample),
    first(env, "SELECT COALESCE(SUM(brand_cents), 0) AS cents, COUNT(*) AS n FROM sponsorship_lines WHERE campaign_id = ?1 AND is_sample = ?2", c.id, sample),
    first(env, "SELECT id, prize_text FROM contests WHERE campaign_id = ?1 AND kind = 'brand'", c.id),
    all(env, `SELECT b.name AS booth, v.name AS venue, (SELECT COUNT(*) FROM orders_now o WHERE o.campaign_id = x.campaign_id AND o.booth_id = b.id AND o.status_now = 'paid' AND o.is_sample = ?2) AS sessions
                FROM campaign_booths x JOIN booths b ON b.id = x.booth_id JOIN venues v ON v.id = b.venue_id WHERE x.campaign_id = ?1 ORDER BY v.name, b.name`, c.id, sample),
  ]);
  const cid = contest?.id;
  const [entries, votes, voters, adUse, top] = cid ? await Promise.all([
    first(env, "SELECT COUNT(*) AS n FROM contest_entries WHERE contest_id = ?1 AND public_ok = 1 AND disqualified_at IS NULL", cid),
    first(env, "SELECT COUNT(*) AS n FROM vote_events WHERE contest_id = ?1 AND active = 1 AND entry_id IN (SELECT id FROM contest_entries WHERE disqualified_at IS NULL)", cid),
    first(env, "SELECT COUNT(DISTINCT voter_key) AS n FROM vote_events WHERE contest_id = ?1 AND active = 1 AND entry_id IN (SELECT id FROM contest_entries WHERE disqualified_at IS NULL)", cid),
    first(env, "SELECT COUNT(*) AS n FROM contest_entries WHERE contest_id = ?1 AND ad_use_ok = 1 AND disqualified_at IS NULL", cid),
    all(env, `SELECT g.title AS title, s.customer_name AS singer, (SELECT COUNT(*) FROM vote_events v WHERE v.entry_id = e.id AND v.active = 1) AS votes
                FROM contest_entries e JOIN songs g ON g.id = e.song_id JOIN sessions z ON z.id = g.session_id JOIN orders s ON s.id = z.order_id
               WHERE e.contest_id = ?1 AND e.public_ok = 1 AND e.disqualified_at IS NULL ORDER BY votes DESC, e.entered_at ASC LIMIT 10`, cid),
  ]) : [{ n: 0 }, { n: 0 }, { n: 0 }, { n: 0 }, []];
  return { sessions, spend, contest, booths, entries, votes, voters, adUse, top };
}

// ── A venue's featured song (panel decision 26) ──
// The stored mark is only a wish. Whether it shows is decided at every read: the song is still public, not deleted, entered with consent
// in a contest and never taken out of one. It grants no ad use and nothing here reads or writes ad consent.
export const FEATURABLE = `FROM contest_entries e
  JOIN contests c ON c.id = e.contest_id AND c.status IN ('live', 'ended') AND c.is_sample = 0
  JOIN songs g ON g.id = e.song_id AND g.venue_id = e.venue_id AND g.is_sample = c.is_sample AND g.visibility = 'public' AND g.deleted_at IS NULL
  JOIN takes t ON t.id = g.take_id AND t.mix_key IS NOT NULL
  WHERE e.public_ok = 1 AND e.disqualified_at IS NULL AND NOT EXISTS (SELECT 1 FROM contest_entries x WHERE x.song_id = g.id AND x.disqualified_at IS NOT NULL)`;

export const featuredSong = (env, venue_id) => first(env,
  `SELECT e.id AS entry_id, g.title, g.display_name AS name, t.mix_key ${FEATURABLE}
   AND e.venue_id = ?1 AND g.id = (SELECT v.featured_song_id FROM venues v WHERE v.id = ?1) ORDER BY e.entered_at LIMIT 1`, venue_id);

// `ref` is an entry id (the bar) or a song id (headquarters). One statement, so a song that stops qualifying can never be marked.
export const featureSong = async (env, { venue_id, ref, by, now }) => (await env.DB.prepare(
  `UPDATE venues SET featured_song_id = (SELECT g.id ${FEATURABLE} AND e.venue_id = ?1 AND (e.id = ?2 OR g.id = ?2) LIMIT 1), featured_by = ?3, featured_at = ?4
   WHERE id = ?1 AND EXISTS (SELECT 1 ${FEATURABLE} AND e.venue_id = ?1 AND (e.id = ?2 OR g.id = ?2))`).bind(venue_id, ref, by, now).run()).meta.changes > 0;

export const unfeatureSong = async (env, venue_id) => (await env.DB.prepare(
  "UPDATE venues SET featured_song_id = NULL, featured_by = NULL, featured_at = NULL WHERE id = ?1 AND featured_song_id IS NOT NULL").bind(venue_id).run()).meta.changes > 0;
