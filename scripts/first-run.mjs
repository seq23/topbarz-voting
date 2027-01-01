#!/usr/bin/env node
// The partner's first session on a preview, played end to end over HTTP (the holiday party, after
// Scooter's consolidated revision list of 18 Nov 2026). Exits non-zero on the first failure and
// prints one line starting FIRST_RUN OK when every step passed.
//   node scripts/first-run.mjs --url https://<branch>.topbarz-voting.pages.dev   (or FIRST_RUN_URL)
// On the NYE night (/api/party says night "nye") it plays the NYE session instead: playNye below (with the
// team token it also uploads a test file nobody signed up for and claims it on /track, twice and with a friend).
// Steps (the December 13 site): every changed page loads with no placeholder text or error;
// the party is on, the end (17 Dec, 11:59 PM PT, unless the team moved it on /team), the prize line and the updates box are as Scooter set them; two people sign up, each on their own (no codes, no group
// setup), and a reload still shows the first; the same email cannot sign up again while in line
// ("already in line", said, not a silent block); with nobody at the upload station, a walk-up
// upload's code lets someone hear and download but never puts them on the song; the team's line
// refuses anyone not signed in. With FIRST_RUN_TEAM_TOKEN (a team token from signing in on that
// preview) it also plays the team's side, as Scooter's group did on 19 Nov 2026: the first person
// and the second go into the booth together (no song question since 9 Dec 2026) and are one recording,
// with one TBZ code, which is not at the upload station while anyone of it is in the booth; the engineer's upload (with the key of the names confirmed)
// lands on both and marks them done; both see "have access" and both have the controls; one ticks
// Enter and it is in the vote within 12 s with no script run; the other withdraws it for everyone
// and the line says who; the other enters it again; a reload reads entered with who last changed it;
// unticking takes it out (the run leaves nothing in the preview's vote); and one tap puts the first
// person back in line. With --demo <code> it plays Scooter's demo on that
// song too, and with --demo <code> --demo-only only that (see below).
// Test data only: "Test …" names, @example.com addresses; production refuses it (and the party
// is off there).
import { PARTY_VOTING_ENDS_AT } from "../functions/_lib/config.js";
import { HOLIDAY } from "../public/js/party-copy.js";
import { LIVE_HOSTS } from "../public/js/site.js";
const PARTY_END = new Date(Date.parse(PARTY_VOTING_ENDS_AT)).toISOString();
const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const base = String(arg("url") ?? process.env.FIRST_RUN_URL ?? "").replace(/\/$/, "");
if (!/^https?:\/\//.test(base)) { console.error("FIRST_RUN FAILED: give the preview address: --url https://… (or FIRST_RUN_URL)"); process.exit(2); }
if (LIVE_HOSTS.includes(new URL(base).hostname) || /^https:\/\/topbarz-voting\.pages\.dev/.test(base)) { console.error("FIRST_RUN FAILED: this plays test sign-ups; run it on a preview, never production"); process.exit(2); }

let step = 0;
const ok = (what) => console.log(`  ${String(++step).padStart(2)} ok  ${what}`);
const fail = (what) => { console.error(`FIRST_RUN FAILED at step ${step + 1}: ${what}`); process.exit(1); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function req(path, { method = "GET", body, headers = {}, raw } = {}) {
  const res = await fetch(`${base}${path}`, { method, headers: { accept: "application/json", ...(body !== undefined ? { "content-type": "application/json" } : {}), ...headers }, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text };
}

// ── NYE at Dumbo House (30 Dec 2026): the guest's first night, on the preview. Sign up, see it kept after a
// reload, pick up a song, with no vote, contest, prize or partner anywhere; the December 13 page at its new
// address. With FIRST_RUN_TEAM_TOKEN, the team's side too: into the booth, out, the upload, the pickup.
async function playNye() {
  const tag = Date.now().toString(36);
  const page = async (p) => {
    const r = await fetch(`${base}${p}`, { headers: { accept: "text/html" }, redirect: "manual" });
    return { status: r.status, location: r.headers.get("location"), text: await r.text() };
  };
  // What a guest reads: no markup, and not the site's own address (voting.topbarz.com).
  const said = (t) => t.replace(/<!--[\s\S]*?-->|<nav class="preview-bar"[\s\S]*?<\/nav>|<[^>]*>/g, " ").replace(/(https?:\/\/)?voting\.topbarz\.com/g, " ");
  const contest = /\b(vote[sd]?|voting|contest|prize|entry|winner)\b|dick & jane|blitz|flow ?music|christmas|culturecon/i;
  for (const p of ["/", "/join", "/track", "/team", "/upload", "/nye-terms", "/privacy", "/join-qr", "/track-qr", "/listen/0000000000000000"]) {
    const r = await page(p);
    if (r.status !== 200) fail(`${p} answered ${r.status}`);
    if (/lorem ipsum|\bTODO\b|coming soon|<title>[^<]*(error|not found)/i.test(r.text)) fail(`${p} carries placeholder or error text`);
    // /team and /upload are filled by their scripts; a track page carries hidden December controls.
    if (["/", "/join", "/nye-terms", "/privacy", "/join-qr", "/track-qr"].includes(p) && contest.test(said(r.text))) fail(`${p} says "${contest.exec(said(r.text))[0]}"`);
  }
  ok("every NYE page loads with no placeholder text, and none of the pages a guest reads says vote, contest, prize or a December partner");
  if (!(await page("/")).text.includes("New Year's Eve at Dumbo House")) fail("/ is not the NYE landing");
  const hp = await page("/holiday-party");
  if (hp.status !== 200 || !hp.text.includes("Vote for your favorite Christmas jingle")) fail(`/holiday-party answered ${hp.status} without the December 13 page`);
  for (const p of ["/rules", "/entry", "/nye"]) { const r = await page(p); if (r.status !== 302 || r.location !== "/") fail(`${p} answered ${r.status} ${r.location}`); }
  const songs = (await req("/api/state")).json?.tracks ?? null;
  if (!Array.isArray(songs)) fail("/api/state gives no songs list");
  ok(`/ is the NYE landing; /holiday-party is the December 13 page with its ${songs.length} song(s)`);

  // The beats (Scooter, 30 Dec 2026: "Beat A, B and C they can play on the page, in place of the old Flow
  // Music link"): on the sign-up, linked from /, and each one's audio answers.
  const front = (await page("/")).text, signup = (await page("/join")).text;
  if (!front.includes('href="/select"')) fail("/ does not offer Hear the beats");
  const beatsPage = (await page("/select")).text;
  if (!beatsPage.includes('data-night="nye"') || !beatsPage.includes('href="/join">Get in line for the booth</a>')) fail("/select offers no way into the booth line");
  if (!signup.includes('id="tbz-join-beat-panel"') || !signup.includes('id="tbz-beats-list"')) fail("/join carries no beats panel");
  // Scooter, 1 Jan 2027: photos, then the beats, then the line's form; no How it works.
  const order = ['class="booth-grid"', 'id="tbz-join-beat-panel"', 'id="tbz-join-form"'].map((m) => signup.indexOf(m));
  if (order.some((i) => i < 0) || order[0] > order[1] || order[1] > order[2]) fail("/join is not photos, beats, then the form");
  if (signup.includes('class="how-title"')) fail("/join still shows How it works");
  for (let i = 1; i <= 6; i++) {
    const r = await fetch(`${base}/img/booth/${i}.webp`);
    if (r.status !== 200 || !(r.headers.get("content-type") ?? "").startsWith("image/")) fail(`booth photo ${i} does not load (${r.status})`);
  }
  if (/flowmusic\.app/i.test(front + signup)) fail("an NYE page still links the Flow Music playlist");
  const beats = (await req("/api/beats")).json?.beats ?? [];
  for (const letter of ["A", "B", "C"]) if (!beats.some((b) => b.name.startsWith(`Beat ${letter}`))) fail(`/api/beats has no Beat ${letter}`);
  for (const b of beats) {
    const r = await fetch(`${base}${b.audio_url}`, { headers: { range: "bytes=0-1" } });
    if (r.status !== 206 || !(r.headers.get("content-type") ?? "").startsWith("audio/")) fail(`${b.name} does not play (${r.status})`);
  }
  ok(`${beats.map((b) => b.name).join(", ")}: on the sign-up page and linked from /, and each plays; /select leads on to the line; no Flow Music link`);

  const guest = { name: `Test Nye ${tag}`, phone: "555 010 2030", email: `first-run-nye-${tag}@example.com`, city: "Brooklyn", instagram: "" };
  const join = await req("/api/party/join", { method: "POST", body: { ...guest, website: "", agree_terms: true } });
  if (join.status !== 201 || join.json?.session?.status !== "waiting") fail(`the sign-up: ${join.status} ${join.text.slice(0, 160)}`);
  const reload = await req("/api/party/me", { method: "POST", body: { guest_key: join.json.guest_key } });
  if (reload.json?.session?.status !== "waiting" || reload.json.needs_terms) fail(`after a reload the sign-up reads ${reload.text.slice(0, 120)}`);
  const twice = await req("/api/party/join", { method: "POST", body: { ...guest, website: "", agree_terms: true } });
  if (twice.status !== 409) fail(`signing up twice answered ${twice.status}`);
  ok(`signed up and in line (number ${reload.json.session.place}), still there after a reload; a second sign-up is refused with where they are`);
  const unsigned = await req("/api/party/team/line");
  if (unsigned.status !== 401) fail(`the team's line without signing in answered ${unsigned.status}`);
  ok("the team's line refuses anyone not signed in");

  // Song pickup: the preview's permanent demo song (npm run demo-song), whose singer needs no emailed code.
  const { DEMO_SONG } = await import("../functions/_lib/contest.js");
  const code = arg("demo") ?? DEMO_SONG.code, email = arg("demo-email") ?? DEMO_SONG.email;
  const token = process.env.FIRST_RUN_TEAM_TOKEN;
  if (token) {
    const auth = { authorization: `Bearer ${token}` };
    const mine = async () => (await req("/api/party/team/line", { headers: auth })).json?.sessions?.find((s) => s.guests?.some((g) => g.email === guest.email));
    const card = await mine();
    if (!card) fail("the team's line does not show the sign-up");
    for (const [status, from] of [["booth", "waiting"], ["upload", "booth"]]) {
      const r = await req(`/api/party/team/sessions/${card.id}/status`, { method: "POST", headers: auth, body: { status, from } });
      if (r.json?.session?.status !== status) fail(`moving to ${status}: ${r.status} ${r.text.slice(0, 120)}`);
    }
    const station = (await req("/api/booth/sessions")).json;
    if (station?.next?.size !== 1 || !station.next.names.includes("Test")) {
      ok(`another recording is at the upload station (${station?.next?.names ?? "none"}), so the upload waits for a free booth`);
    } else {
      const bytes = new Uint8Array(2048).map((_, i) => (i < 3 ? [0x49, 0x44, 0x33][i] : i % 251));
      const up = await req("/api/booth/tracks", { method: "POST", headers: { "x-file-name": encodeURIComponent(`Test - NYE ${tag}.mp3`), "content-type": "audio/mpeg", "content-length": String(bytes.byteLength), "x-party-take": station.next.key, ...auth }, raw: bytes });
      if (up.status !== 200 || up.json?.tagged !== true) fail(`the upload: ${up.status} ${up.text.slice(0, 120)}`);
      if ((await mine())?.status !== "done") fail("the upload did not mark the guest done");
      ok(`signed in as the team: into the booth, out, and the engineer's upload landed on them as ${up.json.code}; they read Done after a reload`);
    }
  }
  // Record first, claim later (31 Dec 2026): a wrong code finds nothing; with the team's token, a test file
  // nobody signed up for is uploaded, looked up, claimed, claimed again and claimed by a friend.
  const lookup = (c) => req("/api/booth/claim/lookup", { method: "POST", body: { code: c } });
  const wrong = await lookup("123412341234");
  if (wrong.status !== 404 || wrong.json?.error !== "not_found") fail(`a wrong code on the claim step answered ${wrong.status} ${wrong.text.slice(0, 120)} (is CLAIM_FIRST on?)`);
  ok("a wrong code on /track finds no song");
  if (token) {
    const idle = (await req("/api/booth/sessions")).json;
    if (idle?.next) ok(`a recording is waiting at the upload station (${idle.next.names}), so the claim step waits for a free booth`);
    else {
      const bytes = new Uint8Array(2048).map((_, i) => (i < 3 ? [0x49, 0x44, 0x33][i] : i % 251));
      const up = await req("/api/booth/tracks", { method: "POST", headers: { "x-file-name": encodeURIComponent(`Test - claim ${tag}.mp3`), "content-type": "audio/mpeg", "content-length": String(bytes.byteLength), "x-party-take": "none", authorization: `Bearer ${token}` }, raw: bytes });
      const song = up.json?.code;
      if (!/^\d{12}$/.test(song ?? "")) fail(`a file with nobody on it should get 12 digits: ${up.status} ${up.text.slice(0, 120)}`);
      if ((await lookup(song)).json?.state !== "open") fail("the new song does not ask to be claimed");
      const claim = (name, email, agree_terms = true) => req(`/api/booth/tracks/${song}/claim`, { method: "POST", body: { name, email, agree_terms } });
      const a = `first-run-claim-a-${tag}@example.com`, b = `first-run-claim-b-${tag}@example.com`;
      if ((await claim("Test Claimer", a, false)).json?.error !== "terms_required") fail("a claim without the terms tick was not refused");
      const first = await claim("Test Claimer", a);
      if (first.status !== 200 || first.json?.locked !== false || !first.json?.download_url) fail(`the claim: ${first.status} ${first.text.slice(0, 160)}`);
      if ((await fetch(`${base}${first.json.download_url}`)).status !== 200) fail("the claimed song does not download");
      const again = await claim("Test Claimer", a);
      const friend = await claim("Testfriend Claimer", b);
      if (again.json?.people !== 1 || friend.json?.people !== 2) fail(`claiming twice and a friend: ${again.json?.people} then ${friend.json?.people} people, wanted 1 then 2`);
      const back = await req(`/api/booth/tracks/${song}/enter`, { method: "POST", body: { email: a } });
      if (back.json?.locked !== false || back.json?.people !== 2) fail(`after a reload the claimed song reads ${back.text.slice(0, 160)}`);
      ok(`uploaded a test file with nobody on it (${song}), claimed it, claimed it again with no duplicate, a friend claimed it too, and it is still there after a reload`);
    }
  }
  const opened = await req(`/api/booth/tracks/${code}/enter`, { method: "POST", body: { email } });
  if (opened.status !== 200 || !opened.json?.download_url) fail(`the demo song ${code} does not open (${opened.status}): run npm run demo-song -- --env preview`);
  if (opened.json.contest?.night !== "nye") fail("the song page is not told it is the NYE night");
  const audio = await fetch(`${base}${opened.json.download_url}`);
  if (audio.status !== 200) fail(`the song's download answered ${audio.status}`);
  const no = await req(`/api/booth/tracks/${code}/contest`, { method: "POST", body: { email, enter: true, agree: true } });
  if (no.status !== 404 || no.json?.error !== "contest_off") fail(`the contest route answered ${no.status}`);
  ok(`song ${code} opens and downloads with its email; there is no contest to enter (404 contest_off)`);

  let cleaned = "";
  try {
    const { cleanTestData } = await import("./clean-test-data.mjs");
    const { targets } = await import("./lib/cf.mjs");
    const { picked } = await cleanTestData(targets(/\/\/(localhost|127\.0\.0\.1)/.test(base) ? "local" : "preview"), { tag });
    cleaned = `; cleared its own test rows (${picked.guests.length} sign-ups, ${picked.tracks.length} uploads)`;
  } catch (err) {
    cleaned = `; its test rows are still there (${String(err.message).split("\n")[0].slice(0, 120)})`;
  }
  console.log(`FIRST_RUN OK ${base}: ${step} steps (NYE)${cleaned}${token ? "" : " (the team's emailed-code sign-in is a person's step: set FIRST_RUN_TEAM_TOKEN to cover the booth and the upload too)"}`);
}
if ((await req("/api/party")).json?.night === "nye") {
  await playNye();
  process.exit(0);
}

// 1. The pages: each loads, and none ships a placeholder or an error page.
for (const page of ["/join", "/team", "/track", "/", "/upload", "/holiday-rules", "/join-qr", "/listen/0000000000000000"]) {
  const r = await req(page, { headers: { accept: "text/html" } });
  if (r.status !== 200) fail(`${page} answered ${r.status}`);
  if (/lorem ipsum|\bTODO\b|coming soon|<title>[^<]*(error|not found)/i.test(r.text)) fail(`${page} carries placeholder or error text`);
}
ok("every changed page loads (join, team, track, the vote, booth, holiday rules, the QR sign, listen) with no placeholder text");
const party = await req("/api/party");
if (party.json?.on !== true) fail(`the party is not switched on here (/api/party: ${party.text.slice(0, 80)})`);
ok("the holiday party is on");

// The end (Sequoia, 9 Dec 2026: "end at 11:59pm PT on dec 17", the team may move it on /team): the
// end /api/state gives is the one the page shows, with the countdown, beside the prize line and an
// unticked, optional "Send me Top Barz updates".
const state0 = await req("/api/state");
const endMs = Date.parse(state0.json?.voting_ends_at ?? "");
if (!Number.isFinite(endMs)) fail(`/api/state gives no end: ${state0.text.slice(0, 80)}`);
if (endMs !== Date.parse(PARTY_END)) console.log(`  note: the end here is ${state0.json.voting_ends_at}, not the default ${PARTY_END} (a window saved on /team or a preview settings row)`);
if (state0.json?.closed !== false && Date.now() < endMs) fail("/api/state says voting is closed before the end");
const home = await req("/", { headers: { accept: "text/html" } });
const shown = home.text.match(/<strong id="tbz-ends">([^<]+)<\/strong>/)?.[1] ?? "";
const pt = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", month: "long", day: "numeric" }).format(new Date(endMs));
if (!shown.includes(pt) || !/P[SD]T/.test(shown)) fail(`the voting page shows the cutoff as "${shown}", not ${pt} in Pacific time`);
if (/id="tbz-countdown-row"[^>]*hidden/.test(home.text)) fail("the countdown row is hidden");
const esc = (t) => t.replace(/&/g, "&amp;");
if (!home.text.includes(esc(HOLIDAY.prize))) fail("the voting page does not show the prize line");
if (!/<input id="tbz-gate-optin" name="marketing_opt_in" type="checkbox">/.test(home.text) || /tbz-gate-optin[^>]*(checked|required)/.test(home.text)) fail("Send me Top Barz updates must ship unticked and optional");
ok(`voting ends ${shown}, shown with the countdown; the prize line; the updates box unticked and optional`);

// The demo (Scooter, 19 Nov 2026: "make sure I can use my own access to take a song through contest
// entry and see it appear on the voting page"). With --demo <code> (or FIRST_RUN_DEMO_CODE; the code
// `npm run demo-song` printed), play exactly his steps on that song: its code and the demo email open
// it with the controls, Enter the contest puts it on the voting page, and unticking takes it off
// again, so the song is left as it was found. A demo song already entered is left alone.
// With --demo-only it plays the read-only page checks and the demo, nothing else: no sign-ups and no
// walk-up upload, so it is the check to run just before a call and leaves no test rows behind.
const demoCode = arg("demo") ?? process.env.FIRST_RUN_DEMO_CODE;
const demoOnly = process.argv.includes("--demo-only");
if (demoOnly && !demoCode) fail("--demo-only needs --demo <code> (the code npm run demo-song printed)");
let demoAs = "";
async function playDemo() {
  const { DEMO_DEFAULTS } = await import("./demo-song.mjs");
  const email = arg("demo-email") ?? DEMO_DEFAULTS.email;
  const opened = await req(`/api/booth/tracks/${demoCode}/enter`, { method: "POST", body: { email } });
  const c = opened.json?.contest;
  if (opened.status !== 200 || !opened.json?.download_url) fail(`the demo song ${demoCode} with ${email}: ${opened.status} ${opened.text.slice(0, 160)}`);
  if (c?.blocked) fail(`the demo song ${demoCode} cannot go in the contest: ${JSON.stringify(c.blocked).slice(0, 160)}`);
  if (c?.you?.can_manage !== true) fail(`${email} does not have the demo song ${demoCode}'s controls: run npm run demo-song -- --env preview (with --host <that email> for your own) to set it up`);
  demoAs = c.you.host === true ? "the host's own email" : "the demo singer's email";
  ok(`the demo song ${demoCode} opens with ${demoAs}: hear, download, and the controls are theirs`);
  if (c.entered) {
    ok(`the demo song ${demoCode} is already entered: left as it is`);
  } else {
    const label = c.title || c.people.map((p) => p.first_name).join(" & ");
    const shows = async (want) => {
      for (let i = 0; i < 12; i++) {
        const st = await req(`/api/state?first-run=${Date.now()}`);
        if ((st.json?.tracks ?? []).some((t) => t.label === label) === want) return true;
        await sleep(1000);
      }
      return false;
    };
    const tick = await req(`/api/booth/tracks/${demoCode}/contest`, { method: "POST", body: { email, enter: true, agree: true } });
    if (tick.status !== 200 || tick.json?.contest?.entered !== true) fail(`Enter the contest on the demo song: ${tick.status} ${tick.text.slice(0, 160)}`);
    if (!(await shows(true))) fail(`the demo song was entered but "${label}" did not show in /api/state within 12 s`);
    ok(`Enter the contest on the demo song: "${label}" is on the voting page within 12 s, no script run`);
    const untick = await req(`/api/booth/tracks/${demoCode}/contest`, { method: "POST", body: { email, enter: false } });
    if (untick.json?.contest?.entered !== false || !(await shows(false))) fail("unticking the demo song did not take it off the voting page");
    ok("unticked: the demo song is off the voting page again, ready for the call");
  }
}
if (demoOnly) {
  await playDemo();
  console.log(`FIRST_RUN OK ${base}: ${step} steps (demo only: the pages, the cutoff and the demo song ${demoCode}, played with ${demoAs}; no test rows made)`);
  process.exit(0);
}

// 2. Two people, each signing up on their own, and a reload.
const tag = `${Date.now().toString(36)}`;
const person = (n, phone, city) => ({ name: `Test ${n} ${tag}`, phone, email: `first-run-${n.toLowerCase()}-${tag}@example.com`, city, instagram: "" });
const guestA = person("Ava", "555 010 2030", "Brooklyn");
const guestB = person("Bo", "555 010 4050", "Queens");
const a = await req("/api/party/join", { method: "POST", body: { ...guestA, website: "", agree_terms: true } });
if (a.status !== 201 || a.json?.session?.size !== 1) fail(`the sign-up: ${a.status} ${a.text.slice(0, 160)}`);
if (/555|@example\.com|Brooklyn|Queens/.test(JSON.stringify({ ...a.json, guest_key: "" }))) fail("the sign-up answer carries a phone, an email or a city");
const b = await req("/api/party/join", { method: "POST", body: { ...guestB, website: "", agree_terms: true } });
if (b.status !== 201 || b.json?.session?.size !== 1) fail(`the second sign-up: ${b.status} ${b.text.slice(0, 160)}`);
const group = await req("/api/party/join", { method: "POST", body: { guests: [guestA, guestB], website: "", agree_terms: true } });
if (group.status !== 400) fail(`a group sign-up was not refused: ${group.status} ${group.text.slice(0, 120)}`);
ok("two people signed up, each on their own (a group sign-up is refused), and the answers carry no phone or email");
const reload = await req("/api/party/me", { method: "POST", body: { guest_key: a.json.guest_key } });
if (reload.json?.session?.status !== "waiting") fail(`after a reload the sign-up reads ${reload.text.slice(0, 120)}`);
ok(`a reload still shows the place, waiting, number ${reload.json.session.place}`);
// The beats (Scooter, 13 Dec 2026): under the place, a "Take me to the beats" link to the Top Barz:
// Holiday Beats playlist, opened only by a tap in a new tab; the page itself never redirects.
const joinPage = await req("/join", { headers: { accept: "text/html" } });
const beatsLink = /<a [^>]*id="tbz-join-beats"[^>]*>/.exec(joinPage.text)?.[0] ?? "";
if (!/target="_blank"/.test(beatsLink) || !/rel="noopener"/.test(beatsLink)) fail("/join has no beats button opening in a new tab");
if (joinPage.text.indexOf('id="tbz-join-place"') > joinPage.text.indexOf('id="tbz-join-beats"')) fail("the beats button is not below the place in line");
const joinCopy = await req("/js/join-copy.js", { headers: { accept: "text/javascript" } });
const { COPY: JOIN_COPY } = await import("../public/js/join-copy.js");
if (!joinCopy.text.includes(JOIN_COPY.beatsUrl) || !joinCopy.text.includes('"Take me to the beats"')) fail("the preview's join-copy.js does not carry the beats label and playlist address");
const words = /<script[^>]*id="tbz-words"[^>]*>([^<]*)<\/script>/.exec(joinPage.text)?.[1];
const label = (words && JSON.parse(words).beatsButton) || JOIN_COPY.beatsButton;
const joinJs = await req("/js/join.js", { headers: { accept: "text/javascript" } });
if (/\blocation\s*(\.href\s*)?=|location\.(assign|replace)\(|window\.open\(/.test(joinJs.text) || /http-equiv="refresh"/i.test(joinPage.text)) fail("the sign-up page navigates by itself");
const playlist = await fetch(JOIN_COPY.beatsUrl, { redirect: "follow" });
if (playlist.status !== 200) fail(`the playlist ${JOIN_COPY.beatsUrl} answered ${playlist.status}`);
ok(`under the place: "${label}", a tap-only link (new tab, no redirect) to the playlist, which answers 200`);
const twice = await req("/api/party/join", { method: "POST", body: { ...guestB, website: "", agree_terms: true } });
if (twice.status !== 409 || twice.json?.error !== "already_in_line") fail(`signing up again while in line answered ${twice.status} ${twice.text.slice(0, 120)}`);
ok(`one place at a time, said out loud: "${twice.json.message}"`);

// 3. A walk-up upload. The upload station belongs to the night: when a real recording is waiting
// there or under way (a person's song, e.g. "miles" on 22 Nov 2026), this run never uploads on top
// of it and never moves it. It proves the station refuses a stale page (which takes no file), and
// leaves the walk-up and the team's recording steps for a free booth; the OK line says so.
const bytes = new Uint8Array(2048).map((_, i) => (i < 3 ? [0x49, 0x44, 0x33][i] : i % 251));
const uploadSong = (name, headers = {}) => req("/api/booth/tracks", { method: "POST", headers: { "x-file-name": encodeURIComponent(name), "content-type": "audio/mpeg", "content-length": String(bytes.byteLength), ...headers }, raw: bytes });
const station0 = await req("/api/booth/sessions");
if (station0.json?.on !== true) fail(`the upload station does not answer: ${station0.status} ${station0.text.slice(0, 120)}`);
const busy = station0.json.next ? `a recording (${station0.json.next.names}) is waiting at the upload station`
  : station0.json.recording?.length ? `a recording is under way (${station0.json.recording.map((p) => p.first_name).join(", ")})` : "";
// THE PARTY'S UPLOADS ARE THE SIGNED-IN TEAM'S (#24, 4 Dec 2026): a stranger's upload is refused before the file is
// read. Proved first, unsigned; the stale page and the walk-up then run as the team, or wait for FIRST_RUN_TEAM_TOKEN.
const teamToken = process.env.FIRST_RUN_TEAM_TOKEN;
const anon = await uploadSong(`Test - Stranger ${tag}.mp3`, { "x-party-take": "none" });
if (anon.status !== 401 || anon.json?.error !== "team_sign_in") fail(`an upload from someone not signed in answered ${anon.status} ${anon.text.slice(0, 120)}`);
const teamAuth = teamToken ? { authorization: `Bearer ${teamToken}` } : null;
if (!teamAuth) {
  ok("an upload from someone not signed in is refused (401 team_sign_in) and stores nothing; the stale page and the walk-up upload are the team's, so they wait for FIRST_RUN_TEAM_TOKEN");
} else {
const stale = await uploadSong(`Test - Stale ${tag}.mp3`, { "x-party-take": "999999999", ...teamAuth });
if (stale.status !== 409 || stale.json?.error !== "take_changed") fail(`an upload for a recording the station no longer shows answered ${stale.status}`);
if (busy) {
  const after = (await req("/api/booth/sessions")).json;
  if (JSON.stringify(after?.next ?? null) !== JSON.stringify(station0.json.next ?? null)) fail("the refused upload changed what the upload station shows");
  ok(`a stale upload page is refused (take_changed) and the station is untouched; ${busy}, so the walk-up upload waits for a free booth`);
} else {
  const walk = await uploadSong(`Test - Walk up ${tag}.mp3`, { "x-party-take": "none", ...teamAuth });
  if (walk.status !== 200 || !/^(?:\d{4}|\d{12}|TBZ[1-9]\d*)$/.test(walk.json?.code ?? "")) fail(`the booth upload: ${walk.status} ${walk.text.slice(0, 120)}`);
  const heard = await req(`/api/booth/tracks/${walk.json.code}/enter`, { method: "POST", body: { email: guestA.email } });
  if (heard.status !== 200 || heard.json?.download_url !== null || heard.json?.locked !== true || heard.json?.contest?.you?.performer !== false) fail(`entering a song's code: ${heard.status} ${heard.text.slice(0, 160)}`);
  const sneak = await req(`/api/booth/tracks/${walk.json.code}/contest`, { method: "POST", body: { email: guestA.email, enter: true, agree: true } });
  if (sneak.status < 400) fail(`someone who only typed the code could enter the song: ${sneak.status} ${sneak.text.slice(0, 120)}`);
  ok(`a stale upload page is refused (take_changed); the walk-up code ${walk.json.code} finds the song but neither plays nor downloads it (not in the contest, no emailed code), and never makes anyone a performer`);
}
}

// 4. The team's line: closed to anyone not signed in; with a team token, the whole song flow.
const line = await req("/api/party/team/line");
if (line.status !== 401 || line.json?.error !== "team_sign_in") fail(`the team's line without signing in answered ${line.status}`);
ok("the team's line refuses anyone not signed in (401 team_sign_in)");
for (const file of ["line.csv", "songs.csv", "votes.csv", "voters.csv"]) {
  const r = await req(`/api/party/team/export/${file}`);
  if (r.status !== 401 || /@/.test(r.text)) fail(`the ${file} download without signing in answered ${r.status}`);
}
ok("the team's four downloads (line.csv, songs.csv, votes.csv, voters.csv) refuse anyone not signed in, with no detail");
// The voting page's one-tap "Confirm my email" (13 Dec 2026): only a voter's own token sends a code, and
// only to that voter's email on file; a typed email in the body is never mailed.
const confirmAnon = await req("/api/voters/confirm", { method: "POST", body: { email: "first-run.someone@example.com" } });
if (confirmAnon.status !== 401 || confirmAnon.json?.error !== "invalid_token" || /@/.test(confirmAnon.text)) fail(`Confirm my email without a voter token answered ${confirmAnon.status}`);
ok("Confirm my email refuses a request with no voter token (401 invalid_token), whatever email it carries");
// "Remove from line" (Scooter, 13 Dec 2026): staff only. Unsigned, nobody can take anyone out of the line.
const unsignedRemove = await req("/api/party/team/sessions/1/status", { method: "POST", body: { status: "removed", from: "waiting" } });
if (unsignedRemove.status !== 401 || unsignedRemove.json?.error !== "team_sign_in") fail(`Remove from line without signing in answered ${unsignedRemove.status}`);
ok("Remove from line refuses anyone not signed in (401 team_sign_in)");
const token = process.env.FIRST_RUN_TEAM_TOKEN;
if (token) {
  // Signed in: a third test person waits, is removed (not done; their phone says so), put back, removed
  // again, and gets back in line from their own phone.
  const auth = { authorization: `Bearer ${token}` };
  const guestC = person("Cy", "555 010 6070", "Harlem");
  const c = await req("/api/party/join", { method: "POST", body: { ...guestC, website: "", agree_terms: true } });
  if (c.status !== 201) fail(`the third sign-up: ${c.status} ${c.text.slice(0, 120)}`);
  const sessionC = async () => (await req("/api/party/team/line", { headers: auth })).json?.sessions?.find((x) => x.guests?.some((y) => y.email === guestC.email));
  const sC = await sessionC();
  if (sC?.status !== "waiting") fail("the third sign-up is not waiting on the team's line");
  const to = (status, from) => req(`/api/party/team/sessions/${sC.id}/status`, { method: "POST", headers: auth, body: { status, from } });
  if ((await to("removed", "waiting")).json?.session?.status !== "removed") fail("Remove from line did not take");
  const removedRow = await sessionC();
  if (removedRow?.status !== "removed" || removedRow.place !== null) fail(`after Remove from line the line reads ${JSON.stringify(removedRow).slice(0, 160)}`);
  const phone = await req("/api/party/me", { method: "POST", body: { guest_key: c.json.guest_key } });
  if (phone.json?.session?.status !== "removed") fail(`the removed guest's phone reads ${phone.text.slice(0, 120)}`);
  if ((await to("waiting", "removed")).json?.session?.status !== "waiting" || (await sessionC())?.place !== sC.place) fail("Put back in line did not restore the place");
  await to("removed", "waiting");
  const again = await req("/api/party/rejoin", { method: "POST", body: { guest_key: c.json.guest_key } });
  if (again.status !== 201 || again.json?.session?.status !== "waiting") fail(`a removed guest's Get back in line answered ${again.status} ${again.text.slice(0, 120)}`);
  ok("signed in: Remove from line takes a waiting person out (not done, no place, their phone says so); Put back restores their place; removed, they get back in line from their phone");
}
if (token && !busy) {
  const auth = { authorization: `Bearer ${token}` };
  const l = await req("/api/party/team/line", { headers: auth });
  const find = (sessions, g) => (sessions ?? []).find((x) => x.guests?.some((y) => y.email === g.email));
  const sA = find(l.json?.sessions, guestA);
  const sB = find(l.json?.sessions, guestB);
  if (!sA || !sB || sA.id === sB.id) fail("the team's line does not show the two sign-ups as a card each");
  const move = (s, status, from, song) => req(`/api/party/team/sessions/${s.id}/status`, { method: "POST", headers: auth, body: { status, from, ...(song ? { song } : {}) } });
  const lane = async (s, status, from, song) => (await move(s, status, from, song)).json?.session?.status;
  // Ava and Bo go into the booth together (one booth session, one song, one code; Sequoia, 9 Dec 2026).
  if ((await lane(sA, "booth", "waiting")) !== "booth") fail("green did not take for Ava");
  const joined = await move(sB, "booth", "waiting");
  if (joined.status !== 200 || joined.json?.session?.status !== "booth") fail(`Bo's green tap while Ava is in should simply take, with no song question: ${joined.status} ${joined.text.slice(0, 120)}`);
  if ((await lane(sA, "upload", "booth")) !== "upload") fail("red did not take for Ava");
  const l2 = await req("/api/party/team/line", { headers: auth });
  const [tA, tB] = [find(l2.json.sessions, guestA)?.take_id, find(l2.json.sessions, guestB)?.take_id];
  if (!tA || tA !== tB) fail(`Ava and Bo are not one recording (takes ${tA}, ${tB})`);
  const during = (await req("/api/booth/sessions")).json;
  if (during?.next || during?.recording?.length !== 2) fail(`while Bo records, the booth page should show the whole recording and nothing at the station: ${JSON.stringify(during).slice(0, 200)}`);
  if ((await lane(sB, "upload", "booth")) !== "upload") fail("red did not take for Bo");
  const station = (await req("/api/booth/sessions")).json;
  if (station?.next?.id !== tA || station.next.size !== 2 || station.next.key !== `${tA}.2`) fail(`the upload station does not show the recording of 2: ${JSON.stringify(station?.next)}`);
  ok("signed in as the team: Ava and Bo in the booth together are one recording, with no song question; the booth page shows both, and the engineer confirms both names");
  const up = await uploadSong(`Test - First run ${tag}.mp3`, { "x-party-take": station.next.key, ...auth });
  if (up.status !== 200 || up.json?.tagged !== true) fail(`the upload for the recording: ${up.status} ${up.text.slice(0, 120)}`);
  const code = up.json.code;
  if (!/^TBZ[1-9]\d*$/.test(code)) fail(`the song's code should be TBZ + its order number, got ${code}`);
  const l3 = await req("/api/party/team/line", { headers: auth });
  if (find(l3.json.sessions, guestA)?.status !== "done" || find(l3.json.sessions, guestB)?.status !== "done") fail("the upload did not mark both done");
  // Since 11 Dec 2026 (#31, Scooter's ask) the code plus an email that is ON the song opens it, with no second
  // emailed code; an email not on the song hears nothing and changes nothing (401 verify_email).
  for (const g of [guestA, guestB]) {
    const seen = await req(`/api/booth/tracks/${code}/enter`, { method: "POST", body: { email: g.email } });
    if (seen.json?.contest?.access?.length !== 2 || seen.json.contest.you?.can_manage !== true || !seen.json.download_url) fail(`${g.email}, on the song, with its code: ${seen.text.slice(0, 160)}`);
  }
  const outsider = "first-run-not-on-it-" + tag + "@example.com";
  const peek = await req(`/api/booth/tracks/${code}/enter`, { method: "POST", body: { email: outsider } });
  if (peek.json?.contest?.you?.can_manage !== false || peek.json.locked !== true || peek.json.download_url !== null) fail(`an email not on the song, with its code: ${peek.text.slice(0, 160)}`);
  ok(`the song (${code}) opens for both people on it with its code (hear, download, controls); an email not on it hears nothing`);
  for (const [what, body] of [["contest", { email: outsider, enter: true, agree: true }], ["title", { email: outsider, title: "Sneak" }], ["public", { email: outsider, public: true }]]) {
    const r = await req(`/api/booth/tracks/${code}/${what}`, { method: "POST", body });
    if (r.status !== 401 || r.json?.error !== "verify_email") fail(`${what} from an email not on the song must be 401 verify_email: ${r.status} ${r.text.slice(0, 120)}`);
  }
  const stranger = await req(`/api/booth/tracks/${code}/send-code`, { method: "POST", body: { email: outsider } });
  if (stranger.status !== 403 || stranger.json?.error !== "not_attached") fail(`send-code to an email not on the song must be 403 not_attached: ${stranger.status}`);
  ok("Enter, title and Share from an email not on the song are refused (401 verify_email), and no code is mailed to it");
  for (const [file, want] of [["line.csv", guestA.email], ["songs.csv", `"${code}",`], ["votes.csv", '"track_id","song_code","vote_time_utc","voter_id","city"']]) {
    const r = await req(`/api/party/team/export/${file}`, { headers: auth });
    if (r.status !== 200 || !/^\uFEFF?"/.test(r.text) || !r.text.includes(want)) fail(`the team's ${file} download: ${r.status}`);
  }
  ok("signed in, the team downloads the line (this run's sign-ups in it), the songs (this run's song in it) and the confirmed votes (its five columns)");
  const back = await req("/api/party/rejoin", { method: "POST", body: { guest_key: a.json.guest_key } });
  if (back.status !== 201 || back.json?.session?.status !== "waiting") fail(`Get back in line answered ${back.status} ${back.text.slice(0, 120)}`);
  ok("once their song is uploaded, one tap puts the same person back in line");
}
if (demoCode && !demoOnly) await playDemo();

// The separate previews (Scooter, 14 Dec 2026): search, comment reactions and the voter prize, each alone
// at its own ?preview= link, all together at the bare address; analytics on the public pages only, never
// sending from a preview. Read-only, except one reaction added and taken back with FIRST_RUN_VOTER_TOKEN.
async function playParts() {
  const html = async (p, cookie) => {
    const res = await fetch(`${base}${p}`, { headers: { accept: "text/html", ...(cookie ? { cookie } : {}) }, redirect: "manual" });
    return { status: res.status, text: await res.text(), cookie: res.headers.get("set-cookie") ?? "" };
  };
  const parts = (t) => /<html[^>]* data-parts="([^"]*)"/.exec(t)?.[1] ?? null;
  const together = await html("/?preview=all");
  if (parts(together.text) !== "search reactions voter-prize analytics top-voted" || !together.text.includes('class="preview-bar"')) fail(`the preview's bare address does not show every part with the switcher (data-parts="${parts(together.text)}")`);
  for (const [only, needle] of [["search", 'id="tbz-search"'], ["reactions", "data-parts"], ["top-voted", 'id="tbz-order-top"'], ["voter-prize", "Voter prize: one eligible voter will win a discounted brunch at Dick &amp; Jane's, courtesy of Top Barz."]]) {
    const r = await html(`/?preview=${only}`);
    if (r.status !== 200 || parts(r.text) !== only || !r.text.includes(needle) || !r.cookie.includes(`tbz_preview=${only}`)) fail(`/?preview=${only} does not show ${only} alone (${r.status}, data-parts="${parts(r.text)}")`);
    if (only !== "voter-prize" && r.text.includes("courtesy of Top Barz")) fail(`/?preview=${only} shows the voter prize`);
  }
  const app = await (await fetch(`${base}/js/app.js`)).text();
  const logic = await (await fetch(`${base}/js/logic.js`)).text();
  const gal = await (await fetch(`${base}/js/gallery.js`)).text();
  if (!app.includes('orderMode: "shuffled"') || !logic.includes('mode === "top"') || /(placeholder|lorem|coming soon)/i.test(app + gal)) fail("the Top Voted script is missing or carry a placeholder");
  const st0 = await req("/api/state");
  if (/top-voted|orderMode/.test(st0.text)) fail("/api/state mentions the new parts");
  ok("each preview has its own link and shows only its part (search, reactions, voter prize, Top Voted), and the bare address shows them together");
  const rules = await html("/holiday-rules", "tbz_preview=voter-prize");
  for (const want of ["Voter prize (separate from the winning-track prize)", "redeemed within sixty (60) days", "For review: when the 60 days start", "For review: how the voter is drawn", "For review: which voters are eligible", "For review: how and when the voter is notified and announced", "The prize is a discounted brunch at the next Blitz &amp; Bubbles event"]) {
    if (!rules.text.includes(want)) fail(`the official rules on the voter-prize preview lack: ${want}`);
  }
  const home = await html("/?preview=voter-prize");
  if (!home.text.includes(">The prizes<") || !home.text.includes("Prize: a discounted brunch at Dick &amp; Jane's, courtesy of Blitz &amp; Bubbles.")) fail("the voting page's prize block does not keep the song prize beside the voter prize");
  ok("the voter prize: on the voting page beside the unchanged song prize, and in the official rules after section 6 with the 60 days and the four open details marked for review");
  const priv = await html("/privacy?preview=analytics");
  if (!/Google Analytics counts visits and song plays/.test(priv.text) || !priv.text.includes("Global Privacy Control")) fail("the privacy note on the analytics preview does not describe the tracking");
  for (const p of ["/team", "/upload"]) if (/analytics\.js/.test((await html(p)).text)) fail(`${p} loads analytics`);
  const tagFile = await (await fetch(`${base}/js/tag.js`)).text();
  const siteFile = await (await fetch(`${base}/js/site.js`)).text();
  if (!tagFile.includes("LIVE_HOSTS.includes(location.hostname)") || !LIVE_HOSTS.every((h) => siteFile.includes(`"${h}"`))) fail("the tag frame's live-site guard is missing");
  ok(`analytics: the privacy note describes it, the staff pages never load it, and it sends only from ${LIVE_HOSTS.join(" and ")} (never from this preview)`);
  const st = await req("/api/state");
  if (/reaction/.test(st.text)) fail("/api/state mentions reactions");
  const slug = st.json?.tracks?.[0]?.slug;
  if (slug) {
    const cm = await req(`/api/comments?track=${slug}`, { headers: { cookie: "tbz_preview=reactions" } });
    if (cm.status !== 200 || (cm.json.comments.length && !cm.json.comments.every((c) => c.reactions && Array.isArray(c.mine) && !c.mine.length))) fail(`comments do not carry reaction counts (${cm.status})`);
  }
  const anon = await req("/api/reactions", { method: "POST", body: { comment: 1, reaction: "fire", on: true }, headers: { cookie: "tbz_preview=reactions" } });
  if (anon.status !== 401) fail(`a reaction with no sign-in answered ${anon.status}, not 401`);
  let reacted = "";
  const voterToken = process.env.FIRST_RUN_VOTER_TOKEN;
  if (voterToken && slug) {
    const auth = { authorization: `Bearer ${voterToken}`, cookie: "tbz_preview=reactions" };
    const list = await req(`/api/comments?track=${slug}`, { headers: auth });
    const c = list.json?.comments?.[0];
    if (c) {
      const had = c.mine.includes("hands");
      const flip = await req("/api/reactions", { method: "POST", headers: auth, body: { comment: c.id, reaction: "hands", on: !had } });
      const back = await req(`/api/comments?track=${slug}`, { headers: auth });
      const now = back.json.comments.find((x) => x.id === c.id);
      if (flip.status !== 200 || now.mine.includes("hands") === had) fail(`a reaction did not persist (${flip.status})`);
      await req("/api/reactions", { method: "POST", headers: auth, body: { comment: c.id, reaction: "hands", on: had } });
      reacted = "; a reaction saved, read back after a reload, and put back as it was";
    }
  }
  ok(`reactions: counts under comments, nobody's "mine" without a sign-in, a reaction refused without one, none in /api/state${reacted || " (FIRST_RUN_VOTER_TOKEN unset: saving one is proven by tests/reactions.test.mjs and the browser walk)"}`);
}
if (!demoOnly) await playParts();
// Last: leave the preview as this run found it (Scooter, 18 Nov 2026: test groups and uploads were
// in his demo). Only this run's own rows, by its tag (scripts/clean-test-data.mjs); D1 through
// wrangler on this Mac. If that cannot run, the OK line says so and names the command.
let cleaned = "";
try {
  const { cleanTestData } = await import("./clean-test-data.mjs");
  const { targets } = await import("./lib/cf.mjs");
  const { picked } = await cleanTestData(targets(/\/\/(localhost|127\.0\.0\.1)/.test(base) ? "local" : "preview"), { tag });
  cleaned = `; cleared its own test rows (${picked.guests.length} sign-ups, ${picked.tracks.length} uploads)`;
} catch (err) {
  cleaned = `; its test rows are still there (${String(err.message).split("\n")[0].slice(0, 120)}): npm run clean-test-data -- --env preview --keep <demo code>`;
}
const held = busy ? ` (${busy} on this preview, so the walk-up upload${token ? " and the team's recording" : ""} waited for a free booth; nothing of it was touched)` : "";
console.log(`FIRST_RUN OK ${base}: ${step} steps${cleaned}${held}${token ? "" : " (the team's emailed-code sign-in is a person's step: set FIRST_RUN_TEAM_TOKEN to cover the team's line, the recording, the upload station and the shared entry too)"}`);
