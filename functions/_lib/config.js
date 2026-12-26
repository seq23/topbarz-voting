// The voting window. THE ONE PLACE the end time is written: Sunday 11 Oct 2026, 11:59 PM PDT.
// tests/config.test.mjs fails if this literal appears in any other source file.
export const VOTING_ENDS_AT = "2026-10-12T06:59:00Z";
// … and THE ONE PLACE the start time is written: Sunday 11 Oct 2026, 10:00 AM ET (EDT, UTC-4).
// Scooter, 9 Oct 2026: "Voting starts Sunday, October 11, at 10am ET." Before it the server
// refuses likes and comments (403 voting_not_open). tests/window.test.mjs fails if this literal
// appears in any other source file.
export const VOTING_STARTS_AT = "2026-10-11T14:00:00Z";

// Limits. Windows are seconds.
export const LIMITS = {
  gatePerIp: { window: 3600, max: 40 },
  gatePerEmail: { window: 3600, max: 10 },
  likesPerIp: { window: 60, max: 240 },
  likesPerVoter: { window: 60, max: 60 },
  commentsPerIp: { window: 3600, max: 120 },
  commentsPerVoter: { window: 300, max: 10 },
  reactionsPerIp: { window: 60, max: 240 },
  reactionsPerVoter: { window: 60, max: 60 },
  giphyPerIp: { window: 60, max: 30 },
  verifyPerIp: { window: 600, max: 40 },
  // The booth (functions/api/booth): uploads per engineer's connection and for the whole site per
  // day; the log; and code lookups, so a code cannot be guessed by trying them all.
  boothUploadsPerIp: { window: 3600, max: 60 },
  boothUploadsPerDay: { window: 86400, max: 300 },
  boothLogPerIp: { window: 60, max: 60 },
  boothLookupPerMinute: { window: 60, max: 5 },
  boothLookupPerHour: { window: 3600, max: 30 },
  // The share (4 Oct 2026): the public switch and artwork uploads from /track (one counter), and
  // listen-page lookups. A wrong code on a share route counts as a lookup try (the limits above).
  boothEditsPerMinute: { window: 60, max: 30 },
  boothListenPerMinute: { window: 60, max: 30 },
  // The contest entry (9 Oct 2026, /entry): audio uploads per connection and for the whole site per
  // day, and the entry form itself per connection.
  entryUploadsPerIp: { window: 3600, max: 10 },
  entryUploadsPerDay: { window: 86400, max: 300 },
  entriesPerIp: { window: 3600, max: 10 },
  // The holiday party (17 Nov 2026). A bar's Wi-Fi is one address for every guest, so the
  // per-connection limits are wide; each guest's own actions are capped by their email or key.
  boothStatusPerMinute: { window: 60, max: 300 },
  partyJoinsPerIp: { window: 3600, max: 150 },
  partyReadsPerIp: { window: 60, max: 600 },
  teamCodesPerIp: { window: 3600, max: 20 },
  teamVerifyPerIp: { window: 600, max: 40 },
  teamPerMember: { window: 60, max: 240 },
};
// How long a voter's sign-in lasts (functions/_lib/token.js): an event night. A phone handed to a
// friend or left on the bar stops voting as its owner after this, or at the end of voting if sooner.
export const VOTER_SESSION = { hours: 12 };
export const COMMENT_MAX_CHARS = 500;
export const NAME_MAX_CHARS = 80;
export const STATE_CACHE_SECONDS = 5;

// Giphy beta key: 100 upstream calls per hour for the whole site. We stop at 90 in any rolling hour.
export const GIPHY = { budgetPerHour: 90, searchTtl: 30 * 60, trendingTtl: 60 * 60, pageSize: 12, rating: "pg-13" };

// Email verification (the 6-digit code; functions/_lib/verify.js). Codes go out through Cloudflare
// Email Service first (workers/topbarz-mailer, sending domain mail.joinwestpeek.com) and Resend
// second. Voting sends AT MOST 1,800 code emails in any rolling 24 hours: production 1,750, preview
// 50 (23 Dec 2026, Sequoia: "we need to increase it significantly so it doesnt run out"). The old
// 75 was Resend's free 100 a day less the other senders; it ran out on the holiday vote's first
// afternoon (13 Dec 2026). The Cloudflare account's own daily quota read 2,000 on 26 Dec 2026 and is
// shared with the account's other senders, whose busiest 24 hours in the 30 days before was 13
// emails: the 200 above this number is theirs. The account must read at least 2,000 a day at
// GET /accounts/{id}/email/sending/limits (RUNBOOK, "Sender and spam"; tests/verify.test.mjs pins
// the number, not the account). Cost: 1,800 every day for 30 days is past the owner's $10 a month
// (RUNBOOK, "The budget"). THE ONE PLACE that number is set. Times are seconds unless named ms.
export const VERIFICATION = {
  dailySendBudget: 1800,
  previewSendShare: 50, // of the 1,800: what staging / preview may send (voter AND team codes; 5 ran out on one partner
  // signing in on his devices, 17 Nov 2026). Production gets the rest (1,750).
  // Of each environment's share, the last few are kept for the team's sign-in codes (/team): the
  // voters' codes stop this many short, so testing or running the vote can never lock the team out
  // (Scooter, 18 Nov 2026: "look at the code-sending on the preview ... so I can get back in").
  // Past their share, a voter is told to try again later while the holiday party is on (Scooter,
  // 13 Dec 2026: "keep email verification required"); outside it they are let in unverified, as ever.
  teamReserve: 25,
  codeTtl: 10 * 60,
  maxTries: 5,
  resendCooldown: 60,
  sendsPerEmailPerHour: 3,
  // Outside the holiday party, the voters' codes one internet address may take in any 24 hours, so
  // one or two connections cannot use up the day's codes. Past it a voter is let in and confirms later.
  sendsPerAddressPerDay: 20,
  // The sending domain decides inbox or spam (measured 2 Oct 2026, see RUNBOOK "Sender and spam").
  // The Resend key is tied to this one domain: change both together.
  from: "Top Barz Voting <topbarz@joinwestpeek.com>",
  resendEndpoint: "https://api.resend.com/emails",
  dohEndpoint: "https://cloudflare-dns.com/dns-query",
  domainOkTtl: 7 * 24 * 3600,
  domainBadTtl: 3600,
  sendTimeoutMs: 8000,
  dnsTimeoutMs: 3000,
};

function parseTime(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  const ms = Date.parse(value.trim());
  return Number.isFinite(ms) ? ms : null;
}

// The holiday party's window, as Scooter's final official rules fix it (section 3, his email of 9 Dec
// 2026: "Voting opens 12:00pm ET on Dec 13 and closes 11:59pm PT on Dec 17"): 12:00 PM EST (UTC-5)
// on 13 Dec = 17:00 UTC; 11:59 PM PST (UTC-8) on 17 Dec = 07:59 UTC on 18 Dec. These are
// the DEFAULT: the window the team saves on /team (the `settings` rows party_voting_starts_at and
// party_voting_ends_at, every change kept in party_window_changes) wins over them, in preview and in
// production alike, while the party is on. While the party is on the server refuses likes, comments
// and contest moves outside the window, and a vote counts only if its voter entered the 6-digit code
// before the end (countedLikesClause). The pages say the opening in Eastern time and the close in
// Pacific time (HOLIDAY.dates.opensZone / closesZone), as the rules do.
export const PARTY_VOTING_STARTS_AT = "2026-12-13T17:00:00Z";
export const PARTY_VOTING_ENDS_AT = "2026-12-18T07:59:00Z";
export const PARTY_START_KEY = "party_voting_starts_at";
export const PARTY_END_KEY = "party_voting_ends_at";

// A settings read is a row { value, party }: `value` the preview's rehearsal row (voting_ends_at /
// voting_starts_at, honoured only where ALLOW_END_OVERRIDE is set), `party` the team's saved window.
// A bare string is the rehearsal row alone (what the older callers and tests pass).
const settingParts = (s) => (s && typeof s === "object" ? { value: s.value ?? null, party: s.party ?? null } : { value: s ?? null, party: null });

// The end time for this environment, in ms (Infinity: no end set). Order: while the party is on,
// the team's saved end; a rehearsal `settings` row (only where the environment allows it, preview);
// the env var VOTING_ENDS_AT (tests); while the party is on, PARTY_VOTING_ENDS_AT; else the constant.
export function votingEndsAtMs(env, setting) {
  const { value, party } = settingParts(setting);
  const holiday = env?.HOLIDAY_EVENT === "on";
  if (holiday) {
    const fromTeam = parseTime(party);
    if (fromTeam !== null) return fromTeam;
  }
  if (env?.ALLOW_END_OVERRIDE === "1") {
    const fromSettings = parseTime(value);
    if (fromSettings !== null) return fromSettings;
  }
  const fromEnv = parseTime(env?.VOTING_ENDS_AT);
  if (fromEnv !== null) return fromEnv;
  if (holiday) return parseTime(PARTY_VOTING_ENDS_AT) ?? Infinity;
  return Date.parse(VOTING_ENDS_AT);
}

export const END_SETTING_SQL = `SELECT (SELECT value FROM settings WHERE key = 'voting_ends_at') AS value, (SELECT value FROM settings WHERE key = '${PARTY_END_KEY}') AS party`;

// The start time for this environment, in ms. The same order as the end time.
export function votingStartsAtMs(env, setting) {
  const { value, party } = settingParts(setting);
  const holiday = env?.HOLIDAY_EVENT === "on";
  if (holiday) {
    const fromTeam = parseTime(party);
    if (fromTeam !== null) return fromTeam;
  }
  if (env?.ALLOW_END_OVERRIDE === "1") {
    const fromSettings = parseTime(value);
    if (fromSettings !== null) return fromSettings;
  }
  const fromEnv = parseTime(env?.VOTING_STARTS_AT);
  if (fromEnv !== null) return fromEnv;
  return Date.parse(holiday ? PARTY_VOTING_STARTS_AT : VOTING_STARTS_AT);
}
export const START_SETTING_SQL = `SELECT (SELECT value FROM settings WHERE key = 'voting_starts_at') AS value, (SELECT value FROM settings WHERE key = '${PARTY_START_KEY}') AS party`;

// Open means started and not ended. `now` before the start is "not_open"; at or after the end,
// "closed". The routes and /api/state all go through here, so there is one answer.
export function votingPhase(env, now, startSetting, endSetting) {
  const startsAt = votingStartsAtMs(env, startSetting);
  const endsAt = votingEndsAtMs(env, endSetting);
  return { startsAt, endsAt, closed: now >= endsAt, notOpen: now < startsAt && now < endsAt };
}

export async function votingWindow(env, now = Date.now()) {
  const endsAt = votingEndsAtMs(env, await env.DB.prepare(END_SETTING_SQL).first());
  return { endsAt, closed: now >= endsAt };
}

// Named states the front end (and a person reading /api/state) can see: nothing is silently off.
export function giphyStatus(env) {
  return env?.GIPHY_BETA_KEY ? { available: true } : { available: false, reason: "no_key" };
}
export function gateStatus(env) {
  return env?.VOTER_TOKEN_SECRET ? { available: true } : { available: false, reason: "token_secret_missing" };
}
// Production and preview count their sends in their own databases, so the daily budget is split
// between them: whatever happens on staging, the two together can never pass it.
export function sendBudget(env) {
  const { dailySendBudget, previewSendShare } = VERIFICATION;
  return env?.APP_ENV === "preview" ? previewSendShare : dailySendBudget - previewSendShare;
}
// What the voters' codes may use of that share: all of it but the team's reserve.
export function voterSendBudget(env) {
  return sendBudget(env) - VERIFICATION.teamReserve;
}

// The code step is on only when the switch says so AND there is a way to send mail: the Cloudflare
// mailer binding (MAILER) or a Resend key.
// Otherwise the gate behaves exactly as it did before codes existed.
export function verificationStatus(env) {
  if (env?.EMAIL_VERIFICATION !== "on") return { available: false, reason: "switched_off" };
  if (!env?.RESEND_API_KEY && !env?.MAILER) return { available: false, reason: "no_key" };
  return { available: true };
}

// Where the site lives (the canonical address, every live host, the contact address): written once in
// public/js/site.js, which the browser reads too. tests/site-hosts.test.mjs fails if a page or script names another.
export { SITE_HOST, SITE_ORIGIN, LIVE_HOSTS, MAIN_HOST, MAIN_SITE, CONTACT_INBOX } from "../../public/js/site.js";
