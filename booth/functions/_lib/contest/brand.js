// A sponsored challenge: the brand's name, a prompt, a prize and the booths it runs at. HQ launches it; one live challenge per booth.
// Test mode only: the prize is demo-only and a real prize is refused. The brand name is a placeholder; no real brand is ever stored by us.
import { newId, randomToken, sha256Hex } from "../core/http.js";
import { contestId } from "./tally.js";
import { boothsBySlug, insertChallenge } from "./db.js";

const bad = (error, message) => ({ error, message });
const text = (v, max) => String(v ?? "").replace(/[\u0000-\u001f\u007f<>]/g, "").trim().replace(/\s+/g, " ").slice(0, max + 1);

export function readChallenge(body) {
  const brand_name = text(body.brand_name, 60), name = text(body.name, 60), prompt = text(body.prompt, 200), prize_text = text(body.prize, 100);
  if (!brand_name || brand_name.length > 60) return bad("brand_name", "Give the sponsor a name, in 60 letters or fewer.");
  if (!name || name.length > 60) return bad("name", "Give the challenge a name, in 60 letters or fewer.");
  if (!prompt || prompt.length > 200) return bad("prompt", "Say what the song should be about, in 200 letters or fewer.");
  if (!prize_text || prize_text.length > 100) return bad("prize", "Say what the prize is, in 100 letters or fewer.");
  if (body.prize_real !== undefined && body.prize_real !== false && body.prize_real !== 0) return bad("real_prize_refused", "The prize is for show only until contest rules are approved, so a real prize cannot be offered.");
  const accent_color = body.accent_color == null || body.accent_color === "" ? null : String(body.accent_color);
  if (accent_color !== null && !/^#[0-9a-fA-F]{6}$/.test(accent_color)) return bad("accent_color", "Use a color like #f5b301.");
  const hours = body.hours;
  if (!Number.isInteger(hours) || hours < 1 || hours > 168) return bad("hours", "Choose how many hours it runs, from 1 to 168.");
  const session_paid_by = body.session_paid_by === "brand" ? "brand" : body.session_paid_by === "customer" ? "customer" : null;
  if (!session_paid_by) return bad("session_paid_by", "Choose who pays for each song.");
  const brand_pays_cents = session_paid_by === "brand" ? body.brand_pays_cents : 0;
  if (!Number.isInteger(brand_pays_cents) || brand_pays_cents < 0 || brand_pays_cents > 100000) return bad("brand_pays_cents", "Enter what the sponsor pays for each song, in cents.");
  const venue_share_bps = body.venue_share_bps;
  if (!Number.isInteger(venue_share_bps) || venue_share_bps < 0 || venue_share_bps > 10000) return bad("venue_share_bps", "The bar's share is between 0 and 100 percent.");
  const booths = [...new Set(Array.isArray(body.booths) ? body.booths.map(String) : [])];
  if (!booths.length || booths.length > 20 || booths.some((b) => !/^[a-z0-9][a-z0-9-]{0,60}$/.test(b))) return bad("booths", "Choose between 1 and 20 booths.");
  const must_include = text(body.must_include, 100) || null;
  if (must_include && must_include.length > 100) return bad("must_include", "Keep the words to say in 100 letters or fewer.");
  const ideas = (Array.isArray(body.starter_ideas) ? body.starter_ideas : []).map((i) => text(i, 80)).filter(Boolean);
  if (ideas.length > 3 || ideas.some((i) => i.length > 80)) return bad("starter_ideas", "Up to three starter ideas, 80 letters or fewer each.");
  return { value: { starter_ideas: ideas.join("\n") || null, brand_name, name, prompt, prize_text, accent_color, hours, session_paid_by, brand_pays_cents, venue_share_bps, booths, separate_ad_use_consent: body.separate_ad_use_consent === false ? 0 : 1, sample: body.sample === true ? 1 : 0, must_include } };
}

export const newReportToken = () => randomToken(24);
export const hashReportToken = (token) => sha256Hex(String(token));

// Writes the campaign, its contest and its booths together; refuses when any chosen booth already runs a live challenge.
export async function launchChallenge(env, v, now) {
  const found = await boothsBySlug(env, v.booths);
  if (found.length !== v.booths.length) return bad("unknown_booth", "One of those booths was not found.");
  const iso = now.toISOString(), ends = new Date(now.getTime() + v.hours * 3600000).toISOString();
  const campaign_id = newId("cmp"), contest_id = contestId(), token = newReportToken();
  const ok = await insertChallenge(env, { campaign_id, contest_id, token_hash: await hashReportToken(token), v, found, iso, ends });
  if (!ok) return bad("booth_busy", "One of those booths already runs a challenge. End it first.");
  return { value: { campaign_id, contest_id, ends_at: ends, report_path: `/brand/${token}` } };
}
