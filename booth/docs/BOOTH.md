# Top Barz booth app: runbook and contract

The booth app is a separate app that lives in `booth/` of this repo. It shares nothing with the voting site at runtime: its own Cloudflare Pages project (`topbarz-booth`), its own D1 and R2, its own workflows and secrets. It is **TEST mode only** until the real go-live: no Stripe key exists and every payment is simulated. **Production has never been deployed**: until the first manual production deploy, `topbarz-booth.pages.dev` answers Cloudflare's "Deployment Not Found" (checked 24 Dec 2026: the Pages project has no production deployment).

This file is the contract the five build PRs (P1 to P5) share. Change a row here in the PR that changes the route.

## Where things run

| Name | What | Mode |
|---|---|---|
| `topbarz-booth.pages.dev` (production branch `main`) | Pages project, D1 `topbarz-booth`, R2 `topbarz-booth-media` | not deployed yet. Once deployed, `BOOTH_MODE=closed`: pages answer 200 "Coming soon" (noindex), the API answers 503 `BOOTH_CLOSED` |
| `staging.topbarz-booth.pages.dev` and every PR preview | D1 `topbarz-booth-preview`, R2 `topbarz-booth-media-preview` | `BOOTH_MODE=test`, behind the booth password |
| `topbarz-booth-clock-preview` (`clock/`) | a small Worker that calls staging's `/api/clock/tick` every 5 minutes; no data, no logic. Production has none | test |
| `npm run dev` | `wrangler pages dev` on a local D1 | test, with a non-secret local password from the dev script |

Deploys: `booth-validate.yml` (tests, browser journeys, a PR preview) and `booth-deploy.yml` (staging on a green `main`; production **only** by a manual dispatch from `main` with `target=production`). The voting `validate.yml` ignores `booth/**`, so a booth-only change never runs or deploys the vote. The voting `deploy.yml` fires only when that Validate finishes on `main`, and GitHub allows no paths filter on that trigger, so it carries no edit.

Staging deploys only from `main`: on a green `Booth validate` push run whose branch is `main`, or a manual dispatch with `target=staging` run from `main`. A dispatch from any other branch or tag skips the job (`tests/hygiene.test.mjs` fails if either way in loses its main check). To try a branch, open a PR: its preview deploys by itself.

### Branch previews of the voting project (harmless, wasted builds)

The Cloudflare Pages project `topbarz-voting` builds a preview for every branch pushed to this repo, including a booth-only branch, because Pages watches the whole repo and has no path filter. Those previews serve the voting site, never the booth, and touch no booth data, so they are harmless; they only spend build minutes. To skip one, put `[CI Skip]` (or `[CF-Pages-Skip]`) in the commit message; Pages then does not build that commit (Cloudflare Pages, Branch build controls). This repo cannot turn them off from a file: the switch lives in the Pages project's Settings, Build, Branch control (Preview branch: Custom branches, with an Exclude rule such as `booth-*`), which is the owner's to change.

## The guard (money safety)

`functions/_lib/core/guard.js` runs first on every request and refuses with status 503 and a named stop. There are three modes: closed, test and live (below). Order outside live mode:

1. a live key in any string value of the environment: `BOOTH_LIVE_KEY_REFUSED`
2. `BOOTH_MODE=closed`: `BOOTH_CLOSED` (pages answer "Coming soon")
3. any mode other than `test`: `BOOTH_MODE_NOT_TEST`
4. `APP_ENV=production`: `BOOTH_ENV_PRODUCTION`
5. a Stripe key that is not a test key: `BOOTH_KEY_NOT_TEST`
6. a Stripe key without a webhook secret: `BOOTH_WEBHOOK_SECRET_MISSING`
7. the database `meta` row: `BOOTH_DB_UNKNOWN` (cannot read), `BOOTH_META_MISSING`, `BOOTH_MODE_NOT_TEST`

Any failed read ends refused, never open. Test-mode screens carry a "TEST MODE" label; the door screen also says "SIMULATED: no real payment".

## Live mode (real money): built, switched off

Nothing in the repo or in any setting turns it on. Production ships `BOOTH_MODE = "closed"`, has no Stripe key, its database `meta` mode is `test`, there is no switch row (which reads as off) and no bar has a tax answer. No code writes the database's mode row.

- **The live guard.** With `BOOTH_MODE=live` the guard needs, all at once: `APP_ENV=production`; a live secret key, under its own two names only; both webhook secrets; the database marked `live`. Anything missing or unreadable refuses. `stripeSecretKey()` hands out a live key only to a production deployment in live mode, and test tools are off there.
- **Two questions.** The guard asks whether the app may run live. `saleStop` (`functions/_lib/live/gate.js`) asks, at every sale, whether this booth may sell now.
- **The Go live page** (owners only, `/api/admin/golive`). A checklist from the real state: mode, production, key, webhook secrets, policies, email, database, public contact, Stripe account, each real bar (hours, tax answer, share, price, beats, bank), the payment check, the clock and the daily ceiling. A venue with no opening hours is a red row (in test it means no limit). Turning on needs every row green, the password again and the bar's name. The policies are DRAFT (`functions/_lib/live/policies.js`), so this build cannot be turned on. The public contact on `/terms`, `/refunds` and `/privacy` is typed by an owner on this page and kept in the database, never in the repo; until one is saved the pages say to ask the team at the bar and the row stays red.
- **Stops by itself:** two card disputes in 30 days, a failed refund, a paid Stripe session with no booth order (read from Stripe's own list of the last two days; the clock then books it, or refunds it when the amount is wrong or another page already paid), books that do not match Stripe, two failed payment checks in a row, a key for another account, a clock dead for 30 minutes, or a booth over its daily ceiling. Stopping closes the open payment pages and emails the owner. A key, environment, secret or database mismatch latches the switch off; a database that did not answer refuses that request only.
- **The money.** A destination charge: the bar's share goes to its connected account with the sale, the ledger books what was sent, and a refund reverses the transfer. The tax on the price is taken out first. Stripe emails the receipt.
- **Pages and mail.** Live pages carry `<html data-mode="live">` and no TEST label; live mail has no `TEST:` and goes to the person, for turn, song, code and staff mail only, at most 90 a day.
- **Mail plan, settle before opening.** The app sends at most 90 live emails per UTC day (it starts again at midnight UTC, early evening in the US): turn and code mail together at most 20, staff alerts at most 10 with 5 always held for them, so songs always have at least 60. The owner gets an alert at 63 (70%) and the Go live page shows the day's count. Resend's free plan allows 100 a day and 3,000 a month, counting every recipient and received mail ([Resend limits](https://resend.com/docs/knowledge-base/account-quotas-and-limits)); paid plans have no daily limit. This repo does not record which plan the account is on: check it, and check that nothing else sends from the same account, because the booth cannot see their use of the 100. More than about 60 paid songs in one day needs a higher cap in `functions/_lib/core/mail.js` and a paid plan; that is the owner's decision.
- **Not built:** a payment check after each deploy; a daily test-key check while live is off (the button on the page runs one).

## Who gets in

| Proof | Cookie | Lasts | Opens |
|---|---|---|---|
| booth password (the gate) | `booth_gate` | 30 days | every page and `/api/*` except `/admin`, `/venue` and their APIs; changing the password signs every device out |
| link pass (the QR) | `booth_pass` | 2 hours | ONE page family only: `/pay/<booth>`, `/s/<song>` or `/vote/<contest>`, matching the pass's claim `b`, `s` or `c`, and `/api/state`, `/api/checkout`, `/api/contest` for its own scope. A pass holder never sees the gate password and never reaches `/booth/*` or `/api/device/*` |
| team account | `booth_acct` | 12 hours | `hq_owner`, `hq_viewer` (read-only: 403 `BOOTH_ROLE_READONLY` on any write) reach `/admin`; `venue_owner` reaches only its own venue |
| emailed 6-digit code (lost song) | `booth_me` | 30 minutes | that one address's own songs (`/api/lost/songs`) and its delete (`/api/lost/erase`), nothing else; no door password is needed for `/lost` |

`?pass=` in an address is accepted only on a GET of a pass page, and is swapped for the HttpOnly cookie at once. A venue is always taken from the signed session, never from the request. Unauthenticated API calls get 401 `BOOTH_GATE_CLOSED`; pages get a 302 to `/login?next=`, except the three guest pages (`/pay`, `/s`, `/vote`): a guest whose link or code does not open gets a plain page (401, or 403 for another thing's pass), with a small "Booth staff: sign in" link. For paying and voting it says to scan the code again or ask the bar staff; for a song, which the bar staff cannot fetch, it says to open the full link again and links to `/lost` ("Lost your song?"). The song page's `/info` call gets a refusal in the same spirit as data.

**Test bars.** A bar whose name, or booth name, starts with `TEST ` in capitals (what every automated check types) is left off the booth list the gate sees (`/api/state`, the shared iPad) and is never where signing the iPad in lands. A signed-in account still sees it, its booth address still opens, and nothing is deleted. Paths with a backslash, NUL, bad percent-encoding or `..` get 400 `BOOTH_BAD_PATH`. The login page counts failures (10 in 15 minutes locks that caller out).

Secrets (Pages secrets, never in a file): `BOOTH_SESSION_SECRET`, `BOOTH_GATE_PASSWORD`. Without the gate password every route answers 503 `BOOTH_GATE_UNCONFIGURED`. Role passwords (`BOOTH_HQ_OWNER_PASSWORD`, `BOOTH_VENUE_OWNER_PASSWORD`) exist only in the vault and are used only to seed accounts. Create all four with `scripts/make-secrets.mjs` (prints names only).

**The master password** (`BOOTH_MASTER_PASSWORD`, a Pages secret in production and preview; the value is only in the vault and Cloudflare). Owner's ruling, 25 Dec 2026: one password held by the app's two owners opens everything. It opens the door, and with the email of any active account it opens that account with no second step; the Go live page takes it where it asks for the owner's password. Unset or shorter than 12 characters it opens nothing. Every use is a `login` row in `audit_log` with `master: true`, wrong tries count toward the same ten-try lock, and changing the secret ends every session it opened. The door password is a different value, because bar staff type that one.

## Data rules every PR keeps

- Every query goes through `functions/_lib/core/db.js`. `.prepare(` appears nowhere else (hygiene test).
- `scopedDb(env, session)` refuses any statement without `venue_id = ?1`, bound from the session, one statement only. Head office reads other venues only with `adminRead` (an hq role plus a written reason, audit row written first).
- `audit_log` is insert-only (database triggers). No UPDATE or DELETE on it, ever.
- Every business row has `is_sample` (0 or 1, no default). Demo and sample rows are 1; reports and payouts exclude them.
- Money is integer cents, split by `core/money.js` (`splitSale`; the parts always add up to the price). Prices resolve through `core/price.js`. Rates and limits come from `settings` (`requireIntSetting` throws `SETTING_MISSING:<key>` rather than guess).
- Email goes through `core/mail.js` only: allowlist `BOOTH_EMAIL_ALLOW`, subject prefix "TEST: ", at most 20 accepted per UTC day, recipient stored as a SHA-256 hash. Statuses: `team_only`, `unconfigured`, `cap`, `failed`, `accepted`.
- A person can be erased (`functions/_lib/customers/erase.js`): their files go, their name and email are blanked, money rows stay. An erased visit takes no more uploads.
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
| an address with nothing behind it | GET | as the address asks (unchanged) | P0 | built: a page a person can read (`functions/_lib/core/page.js`, `public/404.html`), with a link to the booth list for the gate and none for a pass; API paths answer JSON `not_found`; a database that cannot be read is a 503 page that retries, never "not found". `public/404.html` also turns off Pages' single-page fallback, so an unknown address no longer shows the booth list |
| `/api/state` | GET | gate, pass (own booth), venue (own venue), hq | P0 | built |
| `/api/device/pair` | POST | gate or acct | P0 | built: returns a device token once; only its hash is stored |
| `/api/device/heartbeat` | POST | Bearer device token | P0 | built: records a check-in for the token's own booth; 401 unknown/revoked/inactive, 400 bad kind or version, 413 over 4096 bytes of details |
| `/pay/<booth>` (`?here=1` on the booth's iPad) | GET page | gate or pass `b` | P1 | built |
| `/api/checkout/open` `{booth}` | POST | gate or pass `b` | P1 | built: locks the price in a `checkouts` row; 409 `booth_down`, `sales_paused` or `line_full` |
| `/api/checkout/promo` `{checkout, code}` | POST | gate or pass `b` | P1 | built: a `promo_codes` row; 404 `promo_unknown` |
| `/api/checkout/pay` `{checkout, name, email, consents, here?}` | POST | gate or pass `b` | P1 | built: takes the guest's place in the line, then answers `next`: `code` ($0), `stripe` (+`url`) or `simulate`; 409 `line_full` (nothing charged) or `payment_open` (an earlier payment page could not be closed) |
| `/api/checkout/simulate` `{checkout}` | POST | gate or pass `b` | P1 | built: only while no Stripe key exists |
| `/api/checkout/status?checkout=` | GET | gate or pass `b` | P1 | built: the code, its state, `people_ahead`, `wait_minutes` (an estimate, always shown as "about"), `busy`, the order's `refunds` and what a lost turn may do (`remedy`) |
| `/api/checkout/remedy` `{checkout, choose}` | POST | gate or pass `b` | money | built: `new_code` (one replacement per order) or `refund` (only after a make-good); the order comes from the checkout id; 409 `not_offered` or `not_paid` |
| `/api/checkout/rejoin` `{checkout}` | POST | gate or pass `b` | no-show | built: "I'm back"; a passed-over code joins the end of the line, once however often it is pressed; 409 `not_paid` |
| `/api/stripe/webhook` | POST | Stripe signature | P1 | built: payments, refunds and disputes; 400 `bad_signature`, `amount_mismatch`, `live_event_refused`; 503 `webhook_unconfigured` |
| `/api/stripe/connect-webhook` | POST | Stripe signature (its own secret) | money | built: `account.updated` from connected (test) accounts |
| `/api/door/state?booth=` | GET | gate | P1 | built: `state` idle, occupied, finishing or down; price, contest, health, `shut` (`closed` or `no_beats`: the door says so in place of the price), `pay_url` (the QR) |
| `/api/door/unlock` `{booth, code}` | POST | gate | P1 | built: 403 invalid, 410 expired, 409 occupied, 429 `cooldown` |
| `/api/session/current?booth=` | GET | gate | P2 | built: `phase` none, door_opened or active; takes, beats, limits |
| `/api/session/start` `{booth}`, `/finish` `{booth, session?}` | POST | gate | P2 | built |
| `/api/session/beat?booth=&id=` | GET | gate | P2 | built: the beat's audio |
| `/api/session/takes/start` `{session, beat_id}` | POST | gate | P2 | built: 409 `no_attempts_left` |
| `/api/session/takes/upload?session=&take=&part=vocal\|mix` | PUT | gate | P2 | built: 16-bit WAV, 24 MB at most, safe to repeat, accepted after the session ends; a stored file is never replaced by a different one (409 `already_saved`), and storage not answering is 503 `storage_unavailable` (send again) |
| `/api/session/takes/audio?session=&take=` | GET | gate | P2 | built: only while that session is open |
| `/api/session/song` `{session, take, title}`, `/send` `{session}` | POST | gate | P2 | built: `sent` is true only when the mail service accepted it |
| `/s/<song>`, `/s/<song>/info`, `/s/<song>/audio` (`?download=1`) | GET | gate or pass `s` | P2 | built: song ids are 64 lower-case hex characters |
| `/api/contest/enter` `{session, contest, public_ok, ad_use_ok}` | POST | gate | P4 | built: the song comes from the session, the venue from the song; entering needs the song public; `ad_use_ok` counts only on a brand challenge that asked for it; 409 `already_in`, `closed` |
| `/venue`, `/api/venue`, `/api/connect` | | venue_owner, hq | P3 | stub |
| `/vote/<contest>`, `/api/contest/{state,vote,flyer,audio}` | GET, POST | pass `c` | P4 | built: one vote per voter per song, a song's own singer cannot vote for it, nothing after the end (409 `closed`); a draft or unknown contest is 404 |
| `/api/brand` | GET, POST | hq (viewer read-only) | P4 | built: launch `{brand_name, name, prompt, prize, hours, session_paid_by, brand_pays_cents, venue_share_bps, booths}`, `{end}`, `{new_report_link}`; 409 `booth_busy` leaves nothing running |
| `/brand/<token>`, `/api/report/<token>` | GET | booth password AND the token | P4 | built: the sponsor's report holds counts only; the token is stored as a sha256 and shown once. Both addresses sit behind the booth password, in test and in live, so a sponsor cannot open the link from outside yet; opening it to them is the owner's decision |
| `/api/venue/flyer`, `/api/contest/flyer` | POST, GET | venue (own contest), pass `c` | P4 | built: a JPEG up to 1.5 MB, checked by its first bytes; a contest with none gets a drawn one |
| `/admin`, `/admin/demo`, `/api/admin/*`, `/api/demo` | | hq (viewer read-only) | P5 | built: see "Headquarters" |
| `/api/venue/special`, `/api/venue/promo` | POST | owner, manager | migration 0900: add or stop a special or a code (rows are kept) |
| `/api/venue/hours` `{hours}` | POST | owner, manager | opening hours on the bar's clock; sales stop at closing |
| `/api/venue/look`, `/api/venue/logo` | POST, GET | owner | the bar's name, accent color and logo (PNG or JPEG, read from its bytes) on guest screens |
| `/api/venue/beats` | GET, POST | owner, manager | this bar's beats: on, off, featured first. Nothing here approves one |
| `/api/venue/beat` | POST (MP3 body), GET `?id=` | upload: owner | 15 MB at most, checked by its frames; stored off until headquarters approves |
| `/api/admin/beat` | GET, POST | hq (viewer read-only) | every beat and its rights record; approve, refuse, take down (no file is deleted) |
| `/api/venue/contest` `{contest, disqualify, reason}`, `{contest, prize_status}`, `{feature}` | GET, POST | owner, manager (`feature`: owner) | disqualify, track the prize, pin one song |


## Money, the line and lost turns (migration 0800)

TEST only. A live key is refused by its prefix wherever a key is read. No real money moves in this build.

- **One ledger.** Every total (the bar's share, headquarters, refunds) comes from the append-only `ledger` table. Only `functions/_lib/money/db.js` writes to it, and each row has a unique `ref`, so a repeated event adds nothing. A row holds `gross_cents`, `fee_cents`, `venue_cents` and `platform_cents`. Orders made before the ledger existed are read into it once.
- **Payments webhook** (`/api/stripe/webhook`, `STRIPE_WEBHOOK_SECRET`): `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `refund.created`, `refund.updated`, `refund.failed`, `charge.dispute.created`, `charge.dispute.closed`. **Connected accounts webhook** (`/api/stripe/connect-webhook`, `STRIPE_CONNECT_WEBHOOK_SECRET`): `account.updated`. A test payment is booked only from the signed webhook. The secrets `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` and `STRIPE_CONNECT_WEBHOOK_SECRET` are not set yet, so everything runs on the labelled simulated path.
- **Refunds.** A refund says `refunded` only when the card company says it succeeded. Until then it says it is not confirmed, and it is sent again with the same idempotency key from the pay page or headquarters. Two presses make one refund, and it can never be larger than what is left. A dispute or an open refund holds the person's delete request (`erase_jobs.state` stays `pending`).
- **The line.** `line_max` (10) is the most people a booth takes at once, counted when the guest presses Pay, so two people cannot take the last place. The wait is `line_minutes` times the people ahead and always says "about". One "your turn" email per code, only to someone who had to wait; in this build email reaches team addresses only.
- **Wait times.** `access_code_minutes` (15, a guest's time to get in), `unpaid_minutes` (10, an unpaid payment page's hold) and `line_minutes` (10, per guest, for the wait we say). An owner changes them for one booth on its Location tab; no code.
- **One phone.** A guest's phone gets a random cookie when the pay page opens. It can have `free_places_per_phone` (3) free codes waiting at a booth (409 `free_limit`), and one unpaid place: going on to pay again closes its last payment page at Stripe first, and if that page had just been paid the guest is shown that code (409 `already_paid` with `paid_checkout`). Nothing is counted by internet address, so a group on the bar's wifi is not held back, and the bar's iPad is not limited. Clearing cookies or a private window gets past it; the bar's "Not here" button frees those places.
- **A guest who has left.** The bar's dashboard and headquarters show the first name and last two digits of the next code, with "Not here, next guest" (never the whole code, which opens the door). One press passes over that one code: it stops holding a place and a clock, and is not used, refunded or expired. The guest's page says their turn was passed and offers "I'm back"; typing the code at the keypad does the same. Either way they join the end of the line.
- **A broken booth** (silent, closed, or a blocked microphone on the iPad) pauses waiting clocks. Once it has lasted (silent long enough to be down, or closed for five minutes), each paid order that has not started gets one make-good per outage: a new code, or the guest picks a refund on the pay page (offered until they have sung). Failing payments alone do not count, because a paid guest can still sing.
- **One replacement.** A code that ran out, or a turn that ended with no song saved, gets one new code per order, from the guest's own pay page, within `replacement_hours` (24) of the order. The database refuses a second (`remedies` is unique per order and incident).

## Uploads

Every take is saved on the iPad first. A file that has failed for a whole day stops being sent, stays on the iPad, and the check-in lists it: the booth's admin page shows "Recordings kept on the iPad" with a Retry button. A file the server can never take (400, 404, 413) is kept for a day and then dropped.

## Money, codes and sessions (P1, P2)

- **One road to an order.** `fulfil()` in `functions/_lib/pay/fulfil.js` is the only place an order and a door code are made. The webhook, the simulated payment (a signed event through the same `handlePaymentEvent`), a $0 order and P4's brand-paid order all end there. The order id is fixed when the pay page opens, so calling it twice makes one order. For a brand-paid session P4 writes a `checkouts` row with `campaign_id`, `price_cents` 0 and `price_source` `brand`, saves the customer and consents, then calls `fulfil(env, { checkout_id, payment_kind: "brand" })`.
- **`is_sample` is 0 for everything a person does at a booth** (orders, codes, sessions, takes, songs, events), even though the seeded venue and booth rows are 1. Live totals read facts with `is_sample = 0`; do not filter them by the booth's own flag.
- **The line has no cron.** `settleBooth()` in `functions/_lib/door/line.js` runs whenever a door, pay or session route is called: it frees a door nobody walked through, closes a forgotten session, starts the next person's clock and expires codes.
- **The shared iPad forgets a guest who walked away.** On `/pay/<booth>?here=1` (`public/js/pay.js`), a minute after the last touch on a typing screen (two minutes after paying) the page is wiped and goes back to the door; 15 seconds before that a "Still there?" prompt asks, and a tap anywhere on it starts the clock again; Terms, Refunds and Privacy open there in a panel on the same page (a phone still gets a new tab) and the clock waits while it is open, though a panel nobody touches for 5 minutes closes and the usual wait starts; a page the browser kept and brought back goes at once; with no internet it is wiped first and goes when the internet returns. Only a touch restarts the clock, never a redraw. A guest’s own phone never does any of this.
- **Health.** A booth that never checked in is `unknown` (it sells, and no screen may show it green). Once it has checked in, silence past `health_down_after_seconds` (900) or a `closing` check-in older than 2 minutes makes it Down and checkout is refused.
- **Card fees are an estimate** (`card_fee_bps`, `card_fee_fixed_cents`) until Stripe reports the real one.
- **Events for the feed and the timeline:** `sale`, `door_opened`, `code_refused`, `code_blocked`, `code_while_occupied`, `code_expired`, `door_timeout`, `left_before_start`, `session_started`, `take_started`, `take_uploaded`, `song_finished`, `song_sent`, `song_not_sent`, `session_finished`, `session_left`, `session_timeout`, `payment_mismatch`, `payment_duplicate`.
- **Settings added** (migrations 0100, 0200): `checkout_minutes`, `code_wrong_tries`, `code_cooldown_seconds`, `door_open_seconds`, `session_max_minutes`, `card_fee_bps`, `card_fee_fixed_cents`, `calibration_ms`, `song_link_days`.
- **Two devices.** One page plays the door and the recording screen. For two devices open `/booth/<slug>?screen=door` outside and `?screen=session` inside.
- **Song links** carry a pass for that one song for `song_link_days` (30). The QR on the door carries a 2-hour pass for that one booth.

### Beats

Seeding writes beat names only. A beat with no file plays a stand-in drum loop and says so on its card. Load the audio (never in the repo) with `npm run load-beats -- --target preview --beat beat-beat-01=<file> --beat beat-beat-02=<file> ...`, through the vault. It cuts each file to 60 seconds and makes an MP3.

### Sound

`public/js/session/audio/`: one AudioContext, made on the START tap; a worklet stamps every block of the voice with the frame it began at, on the clock the beat plays from. The voice is moved back by the output, base and input delay the browser reports plus `calibration_ms`. **`calibration_ms` is 0 until someone measures it on the real iPad and headphones**: record the click beat once with the microphone against a headphone cup, and set the leftover delay for that booth (`scope` `booth:<id>`).

Limits: 200 pairings an hour for one booth, 60 check-ins a minute for one iPad (429 `slow_down`). The heartbeat takes its booth from the device row and ignores any booth in the body.

**Decision (panel, 22 Dec 2026): the booth mixes the song itself** (an OfflineAudioContext, a 16-bit 44.1 kHz WAV) instead of the server the spec asks for, because Workers have no ffmpeg. The raw voice and the mix are both kept (`live/<session>/<take>-vocal.wav`, `-mix.wav`), so a server remix and a smaller AAC file can come in Phase 2.

## The bar's dashboard (P3)

Built; this section replaces the "stub" row for `/venue`, `/api/venue` and `/api/connect` in the table above. All of it needs the bar's own account; the venue comes from the session and nothing else.

| Route | Methods | Who | What |
|---|---|---|---|
| `/venue` | GET page | venue owner, manager | the page; it holds no data itself |
| `/api/venue/live?view=live\|sample` | GET | owner, manager | the whole dashboard, asked every 2 seconds |
| `/api/venue/price` `{booth, price_cents}` | POST | owner, manager | a new `prices` row from now; 400 `price_range` |
| `/api/venue/schedule` `{booth, name, days, start, end, price_cents}` or `{stop}` | POST | owner, manager | a happy hour in the bar's time; stopping keeps the row |
| `/api/venue/pause` `{booth, paused}` | POST | owner, manager | `booths.sales_paused`; 409 `not_opened_yet` when a bar tries to restart a booth headquarters has never opened |
| `/api/venue/line` `{booth, code_id, undo?}` | POST | owner, manager | "Not here, next guest" for this bar's own booth: only the code that is first right now; 409 `line_moved`; `undo` for 60 seconds; audit `guest_not_here` |
| `/api/venue/contest` `{name, prompt, prize, ends}` or `{end}` | POST | owner, manager | the quick contest; 409 `already_live`; 400 `real_prize_refused` |
| `/api/venue/song?take=&view=` | GET | owner, manager | plays a PUBLIC song of this bar; a private one is 404 |
| `/api/connect?view=` | GET | owner only | available, on the way, paid out, the bank's state |
| `/api/connect/onboard` `{result}`, `/api/connect/payout` `{fail?}` | POST | owner only | with a test key, onboarding opens a Stripe TEST connected account; with none it is SIMULATED. Payouts are SIMULATED either way |

- **Sessions = paid orders**, so a FREETEST or brand-paid session counts as one session and $0. Totals read the split saved on each order. "Top Barz's share" is before card fees unless the bar pays them.
- **Live and sample** are two views of the same queries; each query takes `sample` as its own argument. P5's `scripts/sample.mjs` fills the sample side.
- **`sponsorship_lines` contract (P4):** a row with a `venue_id` is what THAT BAR earns. What the brand pays Top Barz goes in a row with `venue_id` NULL. Sponsorship is shown on its own line and is not part of a payout.
- **Contest rules (P4):** a bar's contest is one `contests` row (`kind` `bar`); a sponsored challenge is a `campaigns` row plus a `kind` `brand` contest plus one `campaign_booths` row per booth (migration `0400_brand.sql`). A contest past `ends_at` counts as ended even while its row says `live`. `vote_events` is append-only; the leader is the song that reached its count first, then the earlier entry. The winner is written once by `settle` and confirmed once by the bar (bar contests only). A booth holds one live challenge of each data kind (sample and live-test never block each other); a refused launch ends what it wrote and answers 409 `booth_busy`. The prize is always a demo prize; a real one is refused (400 `real_prize_refused`).
- **Brand-paid sessions:** the checkout shows $0, takes no promo code (409 `brand_pays`), and `fulfil(..., payment_kind: "brand")` writes one order and one `sponsorship_lines` row (unique on `order_id`, so a repeat writes nothing). A campaign that cannot be read refuses the session (`FULFIL_BRAND_NO_CAMPAIGN`); it is never given for free.
- **What a sponsor and a voter can see:** the report holds counts, the top songs by the name the singer gave, and spend. Never an email, a phone or a voter. A voter's email is stored only on their vote; the singer's order email is used only to stop a person voting for their own song.
- **The simulator is never a production path.** `paymentsMode(env)` is `stripe_test` with a test key, `simulated` with none outside production, and `not_set_up` in production (`APP_ENV` `production`) whatever the keys: `/api/checkout/pay` answers 409 `payments_not_set_up`, `/api/checkout/simulate` answers 409 `simulator_off`, and the pay page says "Payments are not set up yet. Nothing was charged." (`tests/payments-env.test.mjs`). Taking real money later needs a Top Barz Stripe account of its own (one Stripe account per business); today's test charges use a shared test account.
- **Payouts** are worked out when someone looks (no cron): a simulated payout is `pending` until `settles_at` (`sim_payout_seconds`), then becomes `settles_as`. The amount is computed inside the INSERT, so two taps pay once. `connect_accounts.state` holds `not_connected`, `more_info_needed` or `ready`; `paid` and `failed` are read from the latest payout.
- `boothStatus()` reads the one health rule, `reachability()` in `functions/_lib/health/rules.js`, like the door and headquarters.

## Specials, codes, bar beats, the bar's look, prizes and the featured song (migration 0900)

- **Specials.** A dated price beside the weekly happy hours, typed on the bar's clock, a month long at most. Where two run at once the lower price applies and the bar is told. The price is fixed when the pay page opens, so stopping a special does not change what that guest was shown (`tests/specials.test.mjs`).
- **Bar codes.** A bar's own code has a price, an optional number of uses and an optional end; 20 at most. A use is a paid checkout, or an unpaid one still holding its price, and is counted by one statement, so two people cannot both take the last one.
- **Closing time.** No payment is taken when the bar is closed, and near closing only as many places as still fit are sold. No hours set means always open.
- **Bar beats.** A bar's upload needs the rights box ticked and waits for headquarters. A beat with no rights record never plays. Taking one down stops new recordings over it at once; songs already recorded over it stay as they are.
- **Prize.** `owed`, `contacted`, `claimed`, `handed_over`, each with who and when, only after a confirmed winner. A disqualified entry keeps its row and votes but no longer stands, and the next song waits for the bar to confirm it. No answer to the bar carries a singer's or a voter's email.
- **Featured song.** One per venue, a public song already in a contest, marked by headquarters or the bar's owner. Whether it still qualifies is checked every time it is read: hidden, deleted, private or disqualified, it stops showing. It grants no permission to use the song in advertising.

## Headquarters, health and test controls (P5)

| Route | Methods | Who | What |
|---|---|---|---|
| `/admin`, `/admin/demo` | GET page | hq | the pages hold no data |
| `/api/admin/overview?range=today\|week\|month\|all\|custom&from=&to=&view=live\|sample` | GET | hq | the front page, asked every 3 seconds |
| `/api/admin/booth?slug=&visit=` | GET | hq | health, checks, commands, timeline, visits (a viewer gets no email and no code); `visit` is an order id and answers that one visit's whole timeline, however old |
| `/api/admin/check` `{booth}` | POST | owner, support | RUN FULL CHECK, kept in `diagnostic_runs` |
| `/api/admin/line` `{booth, code_id, undo?}` | POST | owner, support | the same button for headquarters; a look-only account is refused and is shown no names |
| `/api/admin/waits` `{booth, access_code_minutes, unpaid_minutes, line_minutes}` | POST | owner | the three wait times for one booth (5 to 60, 5 to 30, 1 to 60); all three or none; on the booth page under Location, "Wait times" |
| `/api/admin/command` `{booth, type, confirmed?}` | POST | owner, support | the fixed list in `_lib/admin/commands.js`; 409 `confirm_first`, `someone_inside`, `booth_in_use` |
| `/api/admin/order` `{order, action, reason, confirmed?}` | POST | owner, support | `new_code`; `refund` is owner only: a Stripe TEST refund when the order was paid with a test card, otherwise SIMULATED |
| `/api/admin/songs`, `/song` `{take, action}`, `/listen` `{take, reason}`, `/audio` | | hq (writes: owner, support) | a private song plays only after a reason from the list is written down; the link lasts 10 minutes for that account |
| `/api/admin/locations`, `/location` `{booth, details | hours | contact | repair}` | | hq (writes: owner, support) | contacts, details, opening hours, repairs; a Wi-Fi password is refused |
| `/api/admin/add-bar` `{name, city, state, timezone, booth_name, price_cents, recording_seconds, share_percent, hours}` | POST | hq owner | a new bar with one booth, closed; 400 names the box, 409 `bar_exists` or `booth_name_taken` |
| `/api/demo` | GET, POST `{action}` | hq (reset: owner) | `reset` (live test visits and files, with their "your turn" email records), `sample_load`, `sample_clear`, `simulate`, `contest`, `votes`, `challenge`; each asks the test-mode guard again |

- **One health rule**: `functions/_lib/health/rules.js`. Worked out when someone looks, when the iPad checks in, and on staging every 5 minutes by the clock (production has no clock); looking also opens and closes `incidents`, one alert per problem. Test mode checks in every 10 seconds (`health_rules.test_mode` in the seed file). Silent for 5 minutes (`QUIET_SECONDS`): still selling, the dashboards show Watch and waiting guests' code clocks hold. Silent for 15 (`health_down_after_seconds`): Down. The wait is long on purpose: a sleeping iPad or a booth tab in the background goes quiet and comes back at a touch, and stopping sales for that loses them. The price: a booth that has really died can still take a payment for up to 15 minutes; that guest's code waits, and a make-good or refund follows as for any outage.
- **A booth page that closes says so**, and the booth is Down once it has stayed closed for 2 minutes (`GOODBYE_SECONDS`), so a reload or a quick look elsewhere stops nothing. Going to the iPad's own pay page is not closing: that page keeps checking in. A late goodbye from a page that was reloaded is ignored.
- **The clock** (`clock/worker.js`, migration 0620). `/api/clock/tick` answers only the bearer `BOOTH_CLOCK_TOKEN` (made by `booth-deploy.yml` on each staging deploy; 401 wrong, 503 unset). A booth that cannot be checked makes the run answer 500 and is named; the booth's admin page shows when the clock last ran and says when it has not. Anything timed hangs on this one call.
- **Down and back alerts** (`functions/_lib/health/alerts.js`). A booth that cannot serve opens one outage: one email to each person responsible, and one all-clear when it serves again, however many pages or clock runs look. A failed send is tried again by the clock for 24 hours and shows on the booth's page. In test mode mail reaches team accounts only. **An outage is always written down; the email waits until it is worth sending** (`hours.js`, table `venue_hours`, migration 0700; set on the location's card under Set opening hours for alerts, in the bar's own time). With hours set: nothing outside them or in the first 15 minutes after opening, and a page closed by hand in the last hour is the night ending. With no hours set: a booth that went silent is reported, a page closed by hand only after it has been closed for 24 hours. An outage that began outside hours is mailed once the bar is open and the booth is still down. "Back" goes only to someone who was sent "down".
- **Green needs a measurement.** Simulated, unavailable and unmeasured parts are never green.
- **Simulated faults run the real paths** (`booth_sims`): a stuck upload is refused by the upload route until Retry, a failed email is written down as failed until Resend, an offline booth or failing payments stop sales at the door. The action that would fix the real one clears it.
- **The challenge screen** shows the sponsor's words to say (`must_include`, 100 letters) and three starter ideas: the ones headquarters typed (80 letters each), or three fixed house lines. No model writes them. A bar's flyer photo is cropped to 4:5 on the device, where the person moves the frame.
- **Commands** go sent, received, finished or failed, and fail after 5 minutes unanswered so none is replayed later. None can keep a person inside.
- **Songs are named by their take** in every admin answer: the song id is the customer's private link.
- **Sample data** comes from the seed file's `sample_booths` and `sample_history`, kept in `meta.sample_spec` when seeding, so `/admin/demo` can load and clear it. Made-up booths are `active = 0`: no door, pay page or iPad opens one.
- **Reset** deletes every `is_sample = 0` row and the `live/` files. It keeps booths, accounts, pairings, check-ins, the audit log, the beats and their rights records (`beat_rights` is also left alone by Load and Clear sample data: a beat with no record never plays), and the email log (it holds the daily limit).
- Headquarters' days are New York days and weeks start Monday.

### The team: invites and sign-in links (migration 0600)

- **Who can open `/admin`.** An `hq_owner` invites people on `#/team` (list, change role, remove access, last sign-in). Only an owner may call `/api/admin/team/*`, reads included; the other roles get 403. Roles: `hq_owner`, `hq_support`, `hq_viewer` (headquarters) and the two bar roles, which must be tied to one bar and never see headquarters.
- **The link.** An invite is a one-time link `/invite/<token>` (open route; the link is the proof). Only the SHA-256 of the token is stored (`team_invites`); the link works once, ends after 72 hours, and a newer link for the same address cancels the older one. A dead link (used, expired, cancelled, never existed) shows one and the same page. The person sets their own password (12 or more characters) and is signed in. Nobody, the owner included, ever sees or sets another person's password.
- **Mail.** The invite goes through the same sender as every booth email (`sendMail`: subject marked TEST, team addresses only, 20 a day). If it is not accepted, the owner is shown the link once to pass on by hand; when it is accepted the link is never shown to the owner.
- **Forgotten password.** The owner presses New sign-in link for the member; the member sets a new password through the same page. Removing someone's access signs them out at once (the account is reloaded each request) and cancels any live link.
- **Guards.** You cannot change or remove your own access; the last active owner can never be demoted or removed (checked in the SQL). Every change is a row in `audit_log` (`team_invite`, `team_role`, `team_revoke`, `team_restore`, `team_link`, `team_cancel`, `invite_accepted`, `password_reset`); a token or password is never in it.
- **Inviting from a script.** `scripts/team-invite.mjs` signs in as the existing owner on a staging or preview host (secrets from `vault:run`) and posts one invite; the address is an argument and is never stored. With the second step on (below) it also needs `BOOTH_HQ_OWNER_CODE`, the owner's current six-digit code, and stops with exit 2 `NEEDS_CODE` without it. `--enrol-owner` (the never-set-up placeholder owner only) lets the run enrol that owner itself from the key on the page, with no browser step, so an invite needs no ordering against a deploy. Foot-gun: the key is used once and discarded, so every later run needs `BOOTH_HQ_OWNER_CODE`; if nobody holds the key, recovery is the deploy-side D1 reset described under Deviations, never a new script flag.

### The first account (migration 1060)

A database with no account has nobody who can send an invitation. `node scripts/first-owner.mjs --where staging|production --email <address> --name "<name>"` (run by whoever holds the Cloudflare account) makes a one-time link, shown once, that dies after 60 minutes. The person opens it and types their own password; no password is ever made, sent or printed. The link is refused if any account exists (the script, the page and the write each check), making a new one cancels the old one, and both the making and the use are in the activity log. A production booth that is still "closed" answers "Coming soon" for this page too.

### The second step and the activity log (migration 0610)

- **What it is.** After a right password (or a redeemed invite) a headquarters person (`hq_*`) is held at `/second-step`, with only a five-minute signed note (`booth_second`) and no session, until they type the six-digit code from an authenticator app (RFC 6238: HMAC-SHA1, 30 seconds, 6 digits, one step of drift either way). Bar roles are unchanged. A person who has no app yet sees the QR and the key on that page and proves the app with its first code.
- **Where it is on.** Required unless `APP_ENV` is `local` or `test` (anything else, unset or misspelt included, requires it: fail closed). `BOOTH_SECOND_STEP=required` forces it on in tests. No setting turns it off in production.
- **No secret stored.** A person's key is HMAC-SHA256 of `BOOTH_SESSION_SECRET` with their id and `second_epoch`. An owner's Reset second step (`POST /api/admin/team/second-step`, owners only, never yourself, hq roles only) bumps the epoch: the old app stops working and every session of theirs ends, and they enrol again at their next sign-in. Rotating `BOOTH_SESSION_SECRET` does the same for everyone, so rotate it only on purpose.
- **Abuse guards.** A code works once (`second_last_step`, an atomic update); five wrong codes in 15 minutes stop that person (429, even for the right code); ten failures from one caller lock that caller (the sign-in's own limit); every wrong code is a row in `audit_log` (`second_step_failed`). An old headquarters cookie from before the second step, one with an old epoch, or one for a person who has not enrolled is refused when the step is required.
- **Deviations (named).** Existing headquarters accounts enrol on trust at their next sign-in (whoever has the password first gets the QR); the owner should sign in first after deploy and watch `second_step_enrolled` on the activity page. A sole owner who loses their phone is recovered by a deploy-side reset (set `second_on = 0` and add 1 to `second_epoch` in D1), because nobody else can reset them.
- **Activity (`#/activity`, `GET /api/admin/audit`).** Owners and support read it (viewers 403); newest first, filter by action and by person, paged. Details never show an email, key, link, token or password, and a failed sign-in's caller fingerprint is hidden. Nobody can edit or delete a row (database triggers).

## Looking after customers (migration 0710)

- **Lost song (`/lost`).** The singer types the email they paid with; a 6-digit code is mailed to it. The answer is the same whether or not the address has anything here. A code lasts `lost_code_minutes` (10), allows `lost_code_tries` (5) wrong tries and works once; at most `lost_codes_per_address_hour` (3) and `lost_codes_per_network_hour` (10). The code is stored signed, the address and network hashed. If mail cannot be sent the page says so (503 `mail_down`). The right code sets `booth_me` for 30 minutes and lists that address's own songs, each with a fresh private link; "Done on this phone" clears it.
- **Delete my details.** From the same page, in two presses. Removes the person's recordings, song pages, contest entries and the votes on them, their name and email, and the mark of the phone they booked from (a hash of the `booth_phone` cookie, kept only to limit free places). Payment records stay (amount, date, ticked boxes) with no name or email. It waits (409) while a paid session is unused or a payment page is still open. A half-finished delete is `erase_jobs.state = 'pending'`: the clock tries it again and nobody is told it is finished until it is.
- **Delete when no code can be emailed (migration 1040).** While no code can be emailed, `/lost` and `/lost?delete=1` say so before asking for anything: songs cannot be brought up there, so `/lost` offers only the delete ask. That ask takes the address and writes it to `delete_requests`. Nothing is deleted or mailed: anyone can type any address, so a person at headquarters checks it is them and deletes (Customers, "Asked to be deleted"; a count on the admin home). The page promises 7 days (`ASK_DAYS`); after that the row is marked OVERDUE. Nobody is alerted by mail: someone has to open the admin. One open ask per address, `lost_codes_per_network_hour` per network, the same answer whether or not the address has anything. The address is blanked when the ask is answered or closed.
- **Add a bar (`/admin`, Locations, "Add a bar"; HQ owner only).** Nothing about money is filled in. Limits: price $1 to $50 a visit; song 30 to 120 seconds; the bar's share 0 to 100 percent with up to two decimals; names 60 letters (booth 40); a state of two letters; one of the listed US time zones; at least one open day. The booth is created with sales paused and stays that way until headquarters presses "Restart sales" on it: the bar's own accounts can pause it, but not start it before that. The same request twice makes one bar. It gets every beat already approved for all bars, and every creation is in the activity log. It does not turn real money on. An empty database gets its booth-wide settings from `migrations/1030_new_bar_settings.sql`; it still has no `meta` mode row and no first headquarters account.
- **Headquarters (`/admin`, Customers).** Owners and support see each address with a visit and any unfinished delete; a viewer sees names and counts with no address. Owners and support can delete with a written reason; only an owner can download the list, and the download holds only people who ticked the offers box. Every download and delete is in the activity log.
- **The bar (`/venue`, Customers).** A bar owner sees and downloads only their own bar's visitors who ticked the offers box. Bar staff see none of it.
- **Not covered.** A contest flyer is the bar's and is not removed by a customer's delete. Production has no clock, so an unfinished delete there is retried only when the person or headquarters presses Delete again.

| Route | Methods | Who | State |
|---|---|---|---|
| `/lost` | GET page | open | built |
| `/api/lost/code` `{email}`, `/api/lost/verify` `{email, code}`, `/api/lost/done` | POST | open, rate limited | built |
| `/api/lost/songs`, `/api/lost/erase` `{confirm: "delete"}` | GET, POST | `booth_me` | built |
| `/api/lost/request` `{email}` | GET, POST | open, rate limited | built |
| `/api/admin/customers` (`export`, `erase`) | GET, POST | hq (export: owner; erase: owner, support) | built |
| `/api/venue/customers` | GET, POST (download) | venue owner | built |

## Tests

- `npm run e2e:prepare` first: it migrates and seeds the LOCAL database, loads one test beat and makes takes 4 seconds long.
- `npm test` (all rules, in memory, no network, no Stripe) and `npm run test:e2e` (Playwright, iPad, iPhone and 320 px) run on GitHub CI. Run one test file at a time on a laptop: `node --test --test-force-exit tests/<file>.test.mjs`.
- `tests/hygiene.test.mjs` fails on the strings the repo must never hold: the owner's confidential partner name, secret literals, real email domains (test addresses end `.invalid`), voting-site ids, an inline script or third-party host in `public/`, a second place that prepares SQL, and any number on a private deny-list. Build that list on your machine with `node scripts/make-denylist.mjs <pdf>`; it writes outside the repo and prints only a count.
- `tests/helpers.mjs` gives later PRs an in-memory D1 and R2 (`makeEnv`), a request sender (`send`) and cookie makers (`gateCookie`, `passCookie`, `acctCookie`) so their journeys seed their own preconditions.

## Docs read for this build

Cloudflare Pages Functions (developers.cloudflare.com/pages/functions), D1 (developers.cloudflare.com/d1), R2 Workers API (developers.cloudflare.com/r2/api/workers/workers-api-reference), Wrangler commands (developers.cloudflare.com/workers/wrangler/commands), Stripe API keys (docs.stripe.com/keys).
