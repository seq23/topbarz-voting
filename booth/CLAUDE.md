# Top Barz booth app (`booth/`)

A separate app from the voting site that shares this repo: own Pages project `topbarz-booth`, own D1 and R2, own workflows (`booth-validate.yml`, `booth-deploy.yml`). **Read `docs/BOOTH.md` before changing anything**: it holds the guard order, the roles, the data rules and the route contract. `docs/HOW-IT-WORKS.md` is the same app in plain words, with every test link.

- TEST mode only. Live mode (real money) is built and switched off (`docs/BOOTH.md`, "Live mode"); never add a live key or mark a database live. No Stripe key exists; payments are simulated. Production deploys only by a manual dispatch and has never been deployed; once it is, it answers "Coming soon".
- Never import from, name or touch the voting site (`../functions`, `../public`, its D1 or R2, `topbarz-voting`). A test fails if a booth file does.
- The repo is public: no secrets, owner emails, real brand or partner names, or deal numbers. Test addresses end `.invalid`. The private demo data and the confidential strategy PDF stay on the owner's machine; `scripts/seed.mjs` loads them from outside the repo into the preview database only.
- Every query goes through `functions/_lib/core/db.js`; the venue always comes from the session.
- A new migration uses the owner's range (P1 0100s, P2 0200s, P3 0300s, P4 0400s, P5 0500s), additive only.
- Run tests one file at a time on a laptop; the full suite and the browser journeys run on GitHub CI.
