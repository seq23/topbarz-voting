// The address a voter scans: /vote/<contest> with a pass that opens that contest and nothing else, good until a day after it ends.
import { makePass } from "../core/auth.js";

const MAX_SECONDS = 8 * 86400;

export async function voteUrl(env, origin, contest, now = new Date()) {
  const until = contest.ends_at ? Math.floor((Date.parse(contest.ends_at) - now.getTime()) / 1000) + 86400 : MAX_SECONDS;
  const pass = await makePass(env, { c: contest.id }, now, Math.max(3600, Math.min(MAX_SECONDS, until)));
  return `${origin}/vote/${contest.id}?pass=${pass}`;
}
