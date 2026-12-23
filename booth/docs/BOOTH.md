# Top Barz booth app: runbook and contract

The booth app is a separate app that lives in `booth/` of this repo. It shares nothing with the voting site at runtime: its own Cloudflare Pages project (`topbarz-booth`), its own D1 and R2, its own workflows and secrets. It is **TEST mode only** until the real go-live: no Stripe key exists, every payment is simulated, and the production copy answers "Coming soon".

This file is the contract the five build PRs (P1 to P5) share. Change a row here in the PR that changes the route.

## Where things run

| Name | What | Mode |
|---|---|---|
| `topbarz-booth.pages.dev` (production branch `main`) | Pages project, D1 `topbarz-booth`, R2 `topbarz-booth-media` | `BOOTH_MODE=closed`: pages answer 200 "Coming soon" (noindex), the API answers 503 `BOOTH_CLOSED` |
| `staging.topbarz-booth.pages.dev` and every PR preview | D1 `topbarz-booth-preview`, R2 `topbarz-booth-media-preview` | `BOOTH_MODE=test`, behind the booth password |
| `npm run dev` | `wrangler pages dev` on a local D1 | test, with a non-secret local password from the dev script |

Deploys: `booth-validate.yml` (tests, browser journeys, a PR preview) and `booth-deploy.yml` (staging on a green `main`; production **only** by a manual dispatch from `main` with `target=production`). The voting `validate.yml` ignores `booth/**`, so a booth-only change never runs or deploys the vote. The voting `deploy.yml` fires only when that Validate finishes on `main`, and GitHub allows no paths filter on that trigger, so it carries no edit.

## The guard (money safety)

`functions/_lib/core/guard.js` runs first on every request and refuses with status 503 and a named stop. Order:

1. a live key in any string value of the environment: `BOOTH_LIVE_KEY_REFUSED`
2. `BOOTH_MODE=closed`: `BOOTH_CLOSED` (pages answer "Coming soon")
3. any mode other than `test`: `BOOTH_MODE_NOT_TEST`
4. `APP_ENV=production`: `BOOTH_ENV_PRODUCTION`
5. a Stripe key that is not a test key: `BOOTH_KEY_NOT_TEST`
6. a Stripe key without a webhook secret: `BOOTH_WEBHOOK_SECRET_MISSING`
7. the database `meta` row: `BOOTH_DB_UNKNOWN` (cannot read), `BOOTH_META_MISSING`, `BOOTH_MODE_NOT_TEST`

Any failed read ends refused, never open. Test-mode screens carry a "TEST MODE" label; the door screen also says "SIMULATED: no real payment".

## Who gets in

| Proof | Cookie | Lasts | Opens |
|---|---|---|---|
| booth password (the gate) | `booth_gate` | 30 days | every page and `/api/*` except `/admin`, `/venue` and their APIs; changing the password signs every device out |
| link pass (the QR) | `booth_pass` | 2 hours | ONE page family only: `/pay/<booth>`, `/s/<song>` or `/vote/<contest>`, matching the pass's claim `b`, `s` or `c`, and `/api/state`, `/api/checkout`, `/api/contest` for its own scope. A pass holder never sees the gate password and never reaches `/booth/*` or `/api/device/*` |
| team account | `booth_acct` | 12 hours | `hq_owner`, `hq_viewer` (read-only: 403 `BOOTH_ROLE_READONLY` on any write) reach `/admin`; `venue_owner` reaches only its own venue |

`?pass=` in an address is accepted only on a GET of a pass page, and is swapped for the HttpOnly cookie at once. A venue is always taken from the signed session, never from the request. Unauthenticated API calls get 401 `BOOTH_GATE_CLOSED`; pages get a 302 to `/login?next=`. Paths with a backslash, NUL, bad percent-encoding or `..` get 400 `BOOTH_BAD_PATH`. The login page counts failures (10 in 15 minutes locks that caller out).

Secrets (Pages secrets, never in a file): `BOOTH_SESSION_SECRET`, `BOOTH_GATE_PASSWORD`. Without the gate password every route answers 503 `BOOTH_GATE_UNCONFIGURED`. Role passwords (`BOOTH_HQ_OWNER_PASSWORD`, `BOOTH_VENUE_OWNER_PASSWORD`) exist only in the vault and are used only to seed accounts. Create all four with `scripts/make-secrets.mjs` (prints names only).

## Data rules every PR keeps

- Every query goes through `functions/_lib/core/db.js`. `.prepare(` appears nowhere else (hygiene test).
- `scopedDb(env, session)` refuses any statement without `venue_id = ?1`, bound from the session, one statement only. Head office reads other venues only with `adminRead` (an hq role plus a written reason, audit row written first).
- `audit_log` is insert-only (database triggers). No UPDATE or DELETE on it, ever.
- Every business row has `is_sample` (0 or 1, no default). Demo and sample rows are 1; reports and payouts exclude them.
- Money is integer cents, split by `core/money.js` (`splitSale`; the parts always add up to the price). Prices resolve through `core/price.js`. Rates and limits come from `settings` (`requireIntSetting` throws `SETTING_MISSING:<key>` rather than guess).
- Email goes through `core/mail.js` only: allowlist `BOOTH_EMAIL_ALLOW`, subject prefix "TEST: ", at most 20 accepted per UTC day, recipient stored as a SHA-256 hash. Statuses: `team_only`, `unconfigured`, `cap`, `failed`, `accepted`.
- Slugs are lowercase (`/booth/Sample` and `/booth/sample` are one booth).
- The private demo data never enters the repo. `scripts/seed.mjs` seeds `seed/example.json` (a placeholder Sample Bar) and refuses production; a private file is accepted only from outside the repo and only for `--target local|preview`.

## Migrations

`0001_booth.sql` holds the whole schema. Later migrations are additive only (a new table or column, never a drop or rewrite) and use the owner's range: **P1 0100s, P2 0200s, P3 0300s, P4 0400s, P5 0500s**. Apply with `npm run migrate:local|preview|production`.

## API and page contract

`who` = the proof the middleware demands (see `ROUTE_POLICY` in `core/auth.js`; the middleware does it, a handler never re-checks).

| Route | Methods | Who | Owner | State |
|---|---|---|---|---|
| `/login` | GET page, POST | open | P0 | built |
| `/booth/<slug>` | GET (door shell) | gate | P0 | built |
| `/api/state` | GET | gate, pass (own booth), venue (own venue), hq | P0 | built |
| `/api/device/pair` | POST | gate or acct | P0 | built: returns a device token once; only its hash is stored |
| `/api/device/heartbeat` | POST | Bearer device token | P0 | built: records a check-in for the token's own booth; 401 unknown/revoked/inactive, 400 bad kind or version, 413 over 4096 bytes of details |
| `/api/stripe/webhook` | POST | Stripe signature | P1 | stub |
| `/api/checkout`, `/api/door`, `/pay/<booth>` | | gate or pass `b` | P1 | stub |
| `/api/session`, `/s/<song>` | | gate or pass `s` | P2 | stub |
| `/venue`, `/api/venue`, `/api/connect` | | venue_owner, hq | P3 | stub |
| `/vote/<contest>`, `/api/contest`, `/api/brand` | | pass `c`, hq | P4 | stub |
| `/admin`, `/api/admin`, `/api/demo` | | hq (viewer read-only) | P5 | stub |

Front-end stubs the owner replaces: `public/js/door.js` (P1), `public/js/session/index.js` (P2), `public/js/heartbeat.js` (P5), `public/js/venue-contest.js` (P4). The Start button on the door stays disabled until P1 lands.

Known gap, deliberate: `/api/device/pair` and `/api/device/heartbeat` have no rate limit yet (P5 owns it). The heartbeat takes its booth from the device row and ignores any booth in the body.

The device-side WAV mix of the beat and the voice is a departure from the panel's server-side plan; P2 records the decision in its own PR.

## The bar's dashboard (P3)

Built; this section replaces the "stub" row for `/venue`, `/api/venue` and `/api/connect` in the table above. All of it needs the bar's own account; the venue comes from the session and nothing else.

| Route | Methods | Who | What |
|---|---|---|---|
| `/venue` | GET page | venue owner, manager | the page; it holds no data itself |
| `/api/venue/live?view=live\|sample` | GET | owner, manager | the whole dashboard, asked every 2 seconds |
| `/api/venue/price` `{booth, price_cents}` | POST | owner, manager | a new `prices` row from now; 400 `price_range` |
| `/api/venue/schedule` `{booth, name, days, start, end, price_cents}` or `{stop}` | POST | owner, manager | a happy hour in the bar's time; stopping keeps the row |
| `/api/venue/pause` `{booth, paused}` | POST | owner, manager | `booths.sales_paused` |
| `/api/venue/contest` `{name, prompt, prize, ends}` or `{end}` | POST | owner, manager | the quick contest; 409 `already_live`; 400 `real_prize_refused` |
| `/api/venue/song?take=&view=` | GET | owner, manager | plays a PUBLIC song of this bar; a private one is 404 |
| `/api/connect?view=` | GET | owner only | available, on the way, paid out, the bank's state |
| `/api/connect/onboard` `{result}`, `/api/connect/payout` `{fail?}` | POST | owner only | SIMULATED; no Stripe call exists here |

- **Sessions = paid orders**, so a FREETEST or brand-paid session counts as one session and $0. Totals read the split saved on each order. "Top Barz's share" is before card fees unless the bar pays them.
- **Live and sample** are two views of the same queries; each query takes `sample` as its own argument. P5's `scripts/sample.mjs` fills the sample side.
- **`sponsorship_lines` contract (P4):** a row with a `venue_id` is what THAT BAR earns. What the brand pays Top Barz goes in a row with `venue_id` NULL. Sponsorship is shown on its own line and is not part of a payout.
- **Contest contract (P4):** the dashboard writes one `contests` row (`kind` `bar`, `status` `live`, `ends_at` in UTC); a contest past `ends_at` counts as ended even while its row says `live`. P4 adds the flyer, entries, votes, the leaderboard and the winner to `public/js/venue-contest.js`.
- **Payouts** are worked out when someone looks (no cron): a simulated payout is `pending` until `settles_at` (`sim_payout_seconds`), then becomes `settles_as`. The amount is computed inside the INSERT, so two taps pay once. `connect_accounts.state` holds `not_connected`, `more_info_needed` or `ready`; `paid` and `failed` are read from the latest payout.
- `boothStatus()` in `functions/_lib/venue/report.js` keeps the same rule as the door's `boothHealth()`; when P5 owns health, both should read one function.

## Tests

- `npm test` (all rules, in memory, no network, no Stripe) and `npm run test:e2e` (Playwright, iPad, iPhone and 320 px) run on GitHub CI. Run one test file at a time on a laptop: `node --test --test-force-exit tests/<file>.test.mjs`.
- `tests/hygiene.test.mjs` fails on the strings the repo must never hold: the owner's confidential partner name, secret literals, real email domains (test addresses end `.invalid`), voting-site ids, an inline script or third-party host in `public/`, a second place that prepares SQL, and any number on a private deny-list. Build that list on your machine with `node scripts/make-denylist.mjs <pdf>`; it writes outside the repo and prints only a count.
- `tests/helpers.mjs` gives later PRs an in-memory D1 and R2 (`makeEnv`), a request sender (`send`) and cookie makers (`gateCookie`, `passCookie`, `acctCookie`) so their journeys seed their own preconditions.

## Docs read for this build

Cloudflare Pages Functions (developers.cloudflare.com/pages/functions), D1 (developers.cloudflare.com/d1), R2 Workers API (developers.cloudflare.com/r2/api/workers/workers-api-reference), Wrangler commands (developers.cloudflare.com/workers/wrangler/commands), Stripe API keys (docs.stripe.com/keys).
