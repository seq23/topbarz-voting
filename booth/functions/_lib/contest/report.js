// What a sponsor sees about its own challenge: counts, the vote counts of the leading songs and its spend. The link opens without a
// password, so nothing a person typed is on it: no singer's name, no song title, no email, phone or voter. Live test traffic and sample
// data are never added together.
import { hashReportToken } from "./brand.js";
import { campaignByHash, prizeRow, reportFacts } from "./db.js";

const REPORT_TOKEN = /^[A-Za-z0-9_-]{20,64}$/;

export async function campaignByToken(env, token) {
  if (!REPORT_TOKEN.test(String(token))) return null;
  return campaignByHash(env, await hashReportToken(token));
}

export async function buildReport(env, c) {
  const sample = c.is_sample;
  const { sessions, spend, contest, booths, entries, votes, voters, adUse, top } = await reportFacts(env, c);
  const row = contest ? await prizeRow(env, contest.id) : null;
  const handed = row?.status === "handed_over";
  return {
    prize: contest ? { text: contest.prize_text, handed_over_at: handed ? row.at : null, by: handed ? "Top Barz" : null } : null,
    ok: true, mode: "test", data_kind: sample ? "sample" : "live_test", brand_name: c.brand_name, name: c.name, prompt: c.prompt, must_include: c.must_include || null, status: c.status, starts_at: c.starts_at, ends_at: c.ends_at, prize_text: contest?.prize_text ?? null,
    totals: { sessions: sessions.n, entries: entries.n, votes: votes.n, voters: voters.n, ad_use_entries: adUse.n, brand_spend_cents: spend.cents },
    booths, top_songs: top.map((t) => ({ votes: t.votes })),
  };
}
