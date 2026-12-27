# Top Barz booth app: how it works, in plain words (26 Dec 2026)

A plain-words version of `BOOTH.md` (the contract wins where they differ). **TEST mode only: no real money moves.** Every page asks for the booth password; team members sign in with their own email.

## Links (all test, all behind the booth password)

| What | Link |
|---|---|
| Test booth (door + booth list) | https://staging.topbarz-booth.pages.dev |
| Headquarters (the owners' dashboard) | https://staging.topbarz-booth.pages.dev/admin |
| Headquarters test controls / demo | https://staging.topbarz-booth.pages.dev/admin/demo |
| Bar owner's dashboard | https://staging.topbarz-booth.pages.dev/venue |
| Lost your song? | https://staging.topbarz-booth.pages.dev/lost |
| Sign in | https://staging.topbarz-booth.pages.dev/login |
| Terms / Refunds / Privacy (DRAFT) | https://staging.topbarz-booth.pages.dev/terms, /refunds, /privacy |
| Real (production) booth | https://topbarz-booth.pages.dev — never deployed; once it is, it says "Coming soon" |

GitHub also gives every pull request its own preview link.

## The guest's journey, start to finish
1. **Arrives.** The door screen shows the price and a QR code. The door swaps in a fresh code by itself every 15 minutes, so the code on the wall never runs out. The 2 hours is how long a phone that scanned it can keep using the pay page (at least 1 h 45 min), so a link someone texts a friend or posts online stops working. If the bar is closed, has no beats or the booth is down, the screen says so instead.
2. **Pays,** on their phone (after scanning) or on the bar's iPad. The price locks when the page opens. A promo code is optional, then name, email and one consent tick. Pressing Pay takes a place in line (10 at most). $0 and sponsor-paid orders go straight to a code. Every other payment is **simulated** today, because there's no Stripe key.
3. **Waits.** Their page shows their code, the people ahead and "about N minutes" (10 per person). They get one "your turn" email if they had to wait. If they walk off, staff press "Not here, next guest", and the guest can tap "I'm back" to rejoin at the end. The shared iPad asks "Still there?" and wipes itself after a minute with no touch.
4. **Enters the code** at the door. They have 15 minutes to use it, and wrong tries get a cooldown.
5. **Records.** They pick a beat and record up to a set number of takes. Each take is saved on the iPad first, then uploaded. The iPad mixes voice and beat, and both the raw voice and the mix are kept.
6. **Finishes.** They name the song and get a private song link (/s/...) by email, good for 30 days, to play or download.
7. **Contest (optional).** They can enter the bar's contest or a brand challenge. Entering makes the song public, and ad use is a separate tick.
8. **Voters** scan the contest QR code. Each voter gets one vote per song, and a singer can't vote for their own.
9. **Lost the link, or wants it deleted?** At /lost: email, 6-digit code, then see or delete their own songs. Deleting removes the files and blanks the name; money records stay.

**When something breaks:** a booth that's down pauses waiting clocks. Each paid guest who hasn't sung gets one make-good: a new code or a refund. A code that ran out, or a turn with no song saved, gets one replacement within 24 hours.

## The bar's side (/venue)
It updates every 2 seconds. The bar can:
- set prices, happy hours, specials, promo codes and opening hours
- pause sales and use the "Not here" button
- run a quick contest and track the prize
- upload its own beats (headquarters approves them)
- change its name, colour and logo
- see payouts (simulated)

## Headquarters (/admin: the owners and team)
Sign-in needs a password plus an authenticator code. Headquarters covers:
- every booth's health, timeline and full check
- refunds and new codes
- songs (a private one plays only after a reason is written down)
- adding bars and running sponsor challenges
- inviting the team by one-time links
- demo data and reset
- the Go live checklist

## Not live or not finished
- Production has never been deployed; only staging and previews run.
- Real money can't be switched on yet: there's no Stripe key, the policies are DRAFT, and Top Barz needs its own Stripe account. Go live needs every checklist row green.
- The voice-to-beat timing has never been measured on the real iPad and headphones.
- The sponsor report sits behind the booth password. Opening it to sponsors is the owners' call.
- Live email is capped at 90 a day, and which Resend plan the account is on isn't recorded.
- Not proven yet: a real iPad, a real door, Apple Pay on a real iPhone.

## What the owners need to provide (business only)
1. Their own Stripe account, in the business name.
2. Fee and refund wording, after their lawyer reads it.
3. Who handles sales tax.
4. Proof of rights to every beat.
5. Which bar goes first, and the date.
6. An OK on a paid email plan before opening.

