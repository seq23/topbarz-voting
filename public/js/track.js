// The rapper's page (/track): the code first ("Find my song"), then the email → the track, the vote's
// player, and Download. A song nobody signed up for (31 Dec 2026) asks for name, email and the NYE
// recording terms instead and puts the person on it. ?code=1234 fills the code on load and looks it up. The track can be made public (a switch,
// off until someone attached flips it), shared (the listen link through the share sheet, a text,
// or the clipboard) and given artwork (a 1024 px square JPEG made on the device). Everyone who
// enters the code with their email is attached to the song and has their own switch for the
// public vote (share is anyone's call; the vote is everyone's consent; 4 Oct 2026). Nothing here
// reads the vote. The device remembers ONE thing, the email typed here (localStorage
// tbz.booth.email), never the code; the only email it shows is that one (`you.email`).
//
// While the holiday party is on (Scooter's preview notes, 17 Nov 2026, and his notes of 18 and 19 Nov)
// the page is simpler: anyone with the code and their email sees who has access, and hears and downloads a song in
// the contest; the song's own people confirm their email with an emailed 6-digit code (9 Dec 2026) to hear it before
// that and to change it
// ("Jeff, John and Scooter have access to this song"); everyone on the song (the people the
// ambassador tapped in for it) has the rest: album artwork, Enter the contest (then the song title),
// and Share. The entry is the whole song's: anyone on it enters or withdraws it for everyone, and the
// line under it says who last did, and when. There is no Make public switch: Share publishes the
// listen page itself. The buttons are small and square: Download Song, Share Song, View Contest.
import { api } from "./api.js";
import { $, h } from "./dom.js";
import { boothShareMessage, detectPlatform, listenLink, safeMediaUrl, smsHref, voterTokenLive } from "./logic.js";
import { CODE_INPUT_MAX, artworkFor, cleanEmail, cleanPeople, cleanTrack, codeFrom, codeFromSearch, isCode, safeArtUrl, shareRoute, squareCrop, voteWords } from "./booth-rules.js";
import { createControls, createPlayer } from "./player.js";
import { COPY, NYE_COPY } from "./track-copy.js";
import { COPY as JOIN } from "./join-copy.js";
import { festive } from "./festive.js";
import { LINE_POLL_MS, accessLine, cleanContest, contestLine } from "./party-rules.js";

const els = {
  headline: $("tbz-track-headline"),
  intro: $("tbz-track-intro"),
  form: $("tbz-code-form"),
  label: $("tbz-code-label"),
  code: $("tbz-code"),
  emailLabel: $("tbz-email-label"),
  email: $("tbz-email"),
  name: $("tbz-name"),
  nameLabel: $("tbz-name-label"),
  agree: $("tbz-agree"),
  agreeLabel: $("tbz-agree-label"),
  go: $("tbz-go"),
  msg: $("tbz-code-msg"),
  wait: $("tbz-code-wait"),
  found: $("tbz-found"),
  foundTitle: $("tbz-found-title"),
  you: $("tbz-you"),
  list: $("tbz-found-list"),
  art: $("tbz-art"),
  artPick: $("tbz-art-pick"),
  artFile: $("tbz-art-file"),
  artMsg: $("tbz-art-msg"),
  artRow: document.querySelector(".art-row"),
  listenOnly: $("tbz-listen-only"),
  publicRow: $("tbz-public-row"),
  voteRow: $("tbz-vote-row"),
  publicLabel: $("tbz-public-label"),
  publicBtn: $("tbz-public"),
  publicNote: $("tbz-public-note"),
  publicGroup: $("tbz-public-group"),
  voteLabel: $("tbz-vote-label"),
  voteBtn: $("tbz-vote"),
  voteNote: $("tbz-vote-note"),
  download: $("tbz-download"),
  share: $("tbz-share"),
  shareMsg: $("tbz-share-msg"),
  another: $("tbz-another"),
  notYou: $("tbz-not-you"),
  // The holiday contest (17 Nov 2026)
  contest: $("tbz-contest"),
  contestTitle: $("tbz-contest-title"),
  titleForm: $("tbz-title-form"),
  titleLabel: $("tbz-title-label"),
  title: $("tbz-title"),
  titleSave: $("tbz-title-save"),
  titleMsg: $("tbz-title-msg"),
  contestHelp: $("tbz-contest-help"),
  contestBox: $("tbz-contest-box"),
  contestLabel: $("tbz-contest-label"),
  contestLine: $("tbz-contest-line"),
  contestMsg: $("tbz-contest-msg"),
  access: $("tbz-access"),
  onSong: $("tbz-on-song"),
  viewContest: $("tbz-view-contest"),
  actions: document.querySelector(".found-actions"),
  // The song owner's emailed code (9 Dec 2026)
  verify: $("tbz-verify"),
  verifyTitle: $("tbz-verify-title"),
  verifyNote: $("tbz-verify-note"),
  verifySend: $("tbz-verify-send"),
  verifyForm: $("tbz-verify-form"),
  verifyCodeLabel: $("tbz-verify-code-label"),
  verifyCode: $("tbz-verify-code"),
  verifyGo: $("tbz-verify-go"),
  verifyMsg: $("tbz-verify-msg"),
};

const app = { looking: null, track: null, row: null, platform: detectPlatform(navigator), flipping: false, voting: false, entering: false, contestTimer: null, step: "code", stepCode: "", claimCode: "" };

// ── The remembered email: the one thing kept on the device, so the box is filled in next time.
const EMAIL_KEY = "tbz.booth.email";
function rememberedEmail() {
  try { return cleanEmail(localStorage.getItem(EMAIL_KEY)); } catch { return ""; }
}
function rememberEmail(email) {
  try { localStorage.setItem(EMAIL_KEY, email); } catch {}
}
// The song owner's session (9 Dec 2026): the token POST /api/voters/verify gave for the emailed code, kept with
// the email it proved (localStorage tbz.booth.session). It is sent only with that same email: typing
// another email is asking as that person, who needs their own code.
const SESSION_KEY = "tbz.booth.session";
function sessionFor(email) {
  try {
    const s = JSON.parse(localStorage.getItem(SESSION_KEY) ?? "null");
    // An ended session (12 hours, functions/_lib/token.js) is never sent: the code step shows again.
    return s && voterTokenLive(s.token, Date.now()) && cleanEmail(s.email) === email ? s.token : undefined;
  } catch { return undefined; }
}
function rememberSession(email, token) {
  try { localStorage.setItem(SESSION_KEY, JSON.stringify({ email, token })); } catch {}
}
const tokenOf = (track) => sessionFor(track?.you?.email);
const isNye = (track) => track?.contest?.night === "nye";
const wordsFor = (track) => (isNye(track) ? { ...COPY, ...NYE_COPY } : COPY);

// ── The words (track-copy.js)
document.title = `${COPY.headline.replace(/\.$/, "")} | Top Barz`;
els.headline.textContent = COPY.headline;
els.intro.textContent = COPY.intro;
els.label.textContent = COPY.codeLabel;
els.emailLabel.textContent = COPY.emailLabel;
els.go.textContent = COPY.go;
els.nameLabel.textContent = COPY.nameLabel;
// The terms box is /join's, word for word, with its link to the NYE terms (claiming is on that night only).
els.agreeLabel.replaceChildren(JOIN.agreeBefore, h("a", { href: "/nye-terms", target: "_blank", rel: "noopener", text: JOIN.agreeLink }), JOIN.agreeAfter);
els.foundTitle.textContent = COPY.found;
els.download.textContent = COPY.download;
els.share.textContent = COPY.share;
els.publicLabel.textContent = COPY.publicLabel;
els.publicGroup.textContent = COPY.publicNote;
els.voteLabel.textContent = COPY.voteLabel;
els.another.textContent = COPY.another;
els.notYou.textContent = COPY.notYou;
els.contestTitle.textContent = COPY.contestTitle;
els.titleLabel.textContent = COPY.titleLabel;
els.titleSave.textContent = COPY.titleSave;
els.contestHelp.textContent = COPY.contestHelp;
els.contestLabel.replaceChildren(`${COPY.contestBox} `, h("a", { href: "/holiday-rules", target: "_blank", rel: "noopener", text: COPY.contestRules }), ".");
els.listenOnly.textContent = COPY.listenOnly;
els.viewContest.textContent = COPY.viewContest;
els.verifyTitle.textContent = COPY.verifyTitle;
els.verifySend.textContent = COPY.verifySend;
els.verifyCodeLabel.textContent = COPY.verifyCodeLabel;
els.verifyGo.textContent = COPY.verifyGo;

// ── The player: one for the page
const player = createPlayer((slug, audio) => {
  if (app.row?.slug !== slug) return;
  app.row.audio = audio;
  app.row.render();
});

function createRow(track) {
  const slug = `booth-${track.code}`;
  const row = { slug, audio: { status: "idle", slow: false, time: 0, duration: 0 } };
  // The source is read at each play, so artwork added after the first play reaches the lock screen too.
  const source = () => ({ slug, url: safeMediaUrl(track.audio_url), hint: 0, title: track.file_name, artist: "Top Barz", artwork: artworkFor(app.track?.art_url, location.href) });
  const controls = createControls(player, { slug, what: () => "your track", source, words: { none: COPY.audioNone, failed: COPY.audioFailed } });
  row.el = h("article", { class: "track", "data-audio": "idle" },
    h("div", { class: "track-top" }, controls.playBtn,
      h("div", { class: "track-main" },
        h("div", { class: "track-title" }, h("h3", { class: "track-label", text: track.contest?.title || track.file_name })),
        controls.scrubRow,
        controls.note)));
  row.render = () => controls.render(row.el, row.audio);
  row.render();
  return row;
}

// ── The share state, drawn from what the server last said
function drawShare() {
  const t = app.track;
  const pub = Boolean(t?.public && t.share_id);
  els.publicBtn.setAttribute("aria-checked", pub ? "true" : "false");
  els.publicNote.textContent = pub ? COPY.publicOn : COPY.publicOff;
  // The party's page has no switch: Share by anyone on the song publishes it; once it is shared,
  // anyone with the code can share the same link.
  const canShare = t?.contest ? (t.contest.you.can_manage || (t.contest.you.performer && pub)) : pub;
  els.share.hidden = !canShare;
  if (!canShare) { els.shareMsg.hidden = true; els.shareMsg.textContent = ""; }
}
// The people: this device's own email (the only one ever shown), its own vote switch, and where
// the group stands, as numbers.
function drawPeople() {
  const t = app.track;
  // "You are in as …" only once that is true: a typed email on a party song is not in until its code (9 Dec 2026).
  const proven = t && (t.you.verified || !(t.locked || t.contest));
  els.you.textContent = proven ? COPY.you.replace("{email}", t.you.email) : "";
  // A friend on the same phone: a claimable song offers the claim again under their own name.
  els.notYou.hidden = !(t && app.claimCode === t.code);
  els.voteBtn.setAttribute("aria-checked", t?.you.vote_opt_in ? "true" : "false");
  els.voteNote.textContent = t ? voteWords(COPY, t) : "";
}
function drawArt() {
  const url = safeArtUrl(app.track?.art_url);
  if (url) els.art.src = url; else els.art.removeAttribute("src");
  els.art.hidden = !url;
  els.artPick.textContent = url ? COPY.changeArt : COPY.addArt;
}

// ── Entering a code, with an email
function say(text) {
  els.msg.textContent = text;
  els.msg.hidden = !text;
}
// Why the server said no to a change, in the page's words.
const refusal = (err, fallback) => (err?.code === "verify_email" ? COPY.verifyFirst : err?.status === 403 || err?.code === "not_attached" ? COPY.notAttached : err?.status === 429 || err?.code === "rate_limited" ? COPY.tooMany : fallback);
function clearTrack() {
  if (app.row) { player.drop(app.row.slug); app.row.el.remove(); }
  app.row = null;
  app.track = null;
  els.found.hidden = true;
  els.download.removeAttribute("href");
  els.artMsg.hidden = true;
  els.artFile.value = "";
  drawVerify();
  drawShare();
  drawPeople();
  drawArt();
  drawContest();
}
function showTrack(track) {
  clearTrack();
  app.track = track;
  if (track.locked) {
    // Not theirs to hear yet: no player and no Download, only the line that says why.
    els.list.replaceChildren(h("p", { class: "switch-note", text: wordsFor(track).locked }));
    els.download.hidden = true;
  } else {
    app.row = createRow(track);
    els.list.replaceChildren(app.row.el);
    els.download.hidden = false;
    els.download.href = track.download_url;
    els.download.setAttribute("download", track.file_name);
  }
  drawVerify();
  drawShare();
  drawPeople();
  drawArt();
  drawContest();
  els.title.value = track.contest?.title ?? "";
  els.found.hidden = false;
  els.found.scrollIntoView({ block: "start" });
  els.foundTitle.focus({ preventScroll: true });
}

async function enter(code, rawEmail, { again = false } = {}) {
  if (!isCode(code)) { say(COPY.needCode); els.code.focus(); return; }
  const email = cleanEmail(rawEmail);
  if (!email) { say(String(rawEmail ?? "").trim() ? COPY.badEmail : COPY.needEmail); els.email.focus(); return; }
  if (app.looking === code) return;
  if (!again && app.track?.code === code && app.track.you.email === email) { els.foundTitle.focus(); return; }
  app.looking = code;
  say("");
  els.wait.textContent = COPY.looking;
  els.wait.hidden = false;
  els.go.disabled = true;
  try {
    const { data } = await api(`/api/booth/tracks/${code}/enter`, { method: "POST", body: { email }, token: sessionFor(email), timeout: 10000 });
    const track = cleanTrack(data);
    if (!track) throw new Error(COPY.notFound);
    track.contest = cleanContest(data.contest);
    rememberEmail(track.you.email);
    showTrack(track);
  } catch (err) {
    clearTrack();
    say(err?.status === 404 || err?.code === "not_found" ? COPY.notFound : err?.status === 429 || err?.code === "rate_limited" ? COPY.tooMany : err?.code === "bad_email" ? COPY.badEmail : err?.message || COPY.notFound);
  } finally {
    app.looking = null;
    els.wait.hidden = true;
    els.go.disabled = false;
  }
}
// ── The two steps. "code": only the code box. "email": a song with its people already. "claim": a song
// nobody signed up for. The step belongs to one code: typing another goes back to the first step.
function setStep(step, code = "") {
  app.step = step;
  app.stepCode = code;
  els.name.closest(".field").hidden = step !== "claim";
  els.email.closest(".field").hidden = step === "code";
  els.agree.closest(".check").hidden = step !== "claim";
  els.agree.checked = false;
  els.go.textContent = step === "claim" ? COPY.claim : COPY.go;
}
const whyNot = (err) => (err?.code === "not_found" ? COPY.notFound : err?.status === 429 || err?.code === "rate_limited" ? COPY.tooMany : err?.code === "bad_email" ? COPY.badEmail : err?.code === "terms_required" ? JOIN.needAgree : err?.message || COPY.notFound);
const busy = (on) => {
  els.wait.textContent = COPY.looking;
  els.wait.hidden = !on;
  els.go.disabled = on;
};

// "Find my song": what does this code ask of us? A remembered email opens a song with people at once.
async function findSong(code) {
  if (!isCode(code)) { say(COPY.needCode); els.code.focus(); return; }
  if (app.looking) return;
  app.looking = code;
  say("");
  busy(true);
  let state = "email";
  try {
    const email = cleanEmail(els.email.value);
    const { data } = await api("/api/booth/claim/lookup", { method: "POST", body: { code, ...(email ? { email } : {}) }, timeout: 10000 });
    if (data?.state === "open") state = "open";
    app.claimCode = state === "open" || data?.claim === true ? code : "";
  } catch (err) {
    clearTrack(); setStep("code"); say(whyNot(err)); return;
  } finally {
    app.looking = null;
    busy(false);
  }
  if (codeFrom(els.code.value) !== code) return; // another code was typed meanwhile
  if (app.track && (state === "open" || app.track.code !== code)) clearTrack();
  if (state === "open") { setStep("claim", code); (els.name.value.trim() ? els.agree : els.name).focus(); return; }
  setStep("email", code);
  if (cleanEmail(els.email.value)) enter(code, els.email.value); else els.email.focus();
}

async function claim(code) {
  const name = els.name.value.trim();
  const email = cleanEmail(els.email.value);
  if (!name) { say(COPY.needName); els.name.focus(); return; }
  if (!email) { say(els.email.value.trim() ? COPY.badEmail : COPY.needEmail); els.email.focus(); return; }
  if (!els.agree.checked) { say(JOIN.needAgree); els.agree.focus(); return; }
  if (app.looking) return;
  app.looking = code;
  say("");
  busy(true);
  try {
    const { data } = await api(`/api/booth/tracks/${code}/claim`, { method: "POST", body: { name, email, agree_terms: true }, timeout: 10000 });
    const track = cleanTrack(data);
    if (!track) throw new Error(COPY.notFound);
    track.contest = cleanContest(data.contest);
    rememberEmail(track.you.email);
    // The next person on this phone starts with an empty name: their tick is never recorded under this one.
    els.name.value = "";
    app.claimCode = code;
    setStep("code");
    showTrack(track);
  } catch (err) {
    if (err?.code === "not_claimable" || err?.code === "claim_off") setStep("email", code);
    say(whyNot(err));
  } finally {
    app.looking = null;
    busy(false);
  }
}

function submit() {
  const code = codeFrom(els.code.value);
  if (code && code === app.stepCode && app.step === "claim") return claim(code);
  // Any other email is asked about again: a friend typing theirs on the same phone gets the claim step.
  return findSong(code);
}

// ── The song owner's code: "Email me a code", then the 6 digits; a right code keeps the session and opens
// the song again with it. Shown to anyone who has found a song with a code but not proven their email.
const verifyState = { sending: false, checking: false };
function drawVerify() {
  const t = app.track;
  const show = Boolean(t) && !t.you.verified && (t.locked || Boolean(t.contest));
  els.verify.hidden = !show;
  if (!show) { els.verifyForm.hidden = true; els.verifyMsg.hidden = true; els.verifySend.hidden = false; return; }
  els.verifyNote.textContent = (t.locked ? COPY.verifyLocked : wordsFor(t).verifyOpen).replace("{email}", t.you.email);
}
function verifySay(text) {
  els.verifyMsg.textContent = text;
  els.verifyMsg.hidden = !text;
}
async function sendSongCode() {
  const track = app.track;
  if (!track || verifyState.sending) return;
  verifyState.sending = true;
  verifySay("");
  els.verifySend.disabled = true;
  els.verifySend.textContent = COPY.verifySending;
  try {
    const { data } = await api(`/api/booth/tracks/${track.code}/send-code`, { method: "POST", body: { email: track.you.email }, timeout: 15000 });
    if (app.track !== track) return;
    const minutes = Math.max(1, Math.round(Number(data?.expires_in_seconds) / 60) || 10);
    els.verifyNote.textContent = COPY.verifySent.replace("{email}", track.you.email).replace("{minutes}", String(minutes));
    els.verifySend.hidden = true;
    els.verifyForm.hidden = false;
    els.verifyCode.value = "";
    els.verifyCode.focus();
  } catch (err) {
    if (app.track !== track) return;
    verifySay(err?.code === "not_attached" ? COPY.verifyNotOn : err?.code === "code_unavailable" ? COPY.verifyFailed : err?.message || COPY.verifyFailed);
  } finally {
    verifyState.sending = false;
    els.verifySend.disabled = false;
    els.verifySend.textContent = COPY.verifySend;
  }
}
async function checkSongCode() {
  const track = app.track;
  const code = els.verifyCode.value.replace(/[\s-]/g, "");
  if (!track || verifyState.checking) return;
  if (!/^\d{6}$/.test(code)) { verifySay(COPY.verifyNeedCode); els.verifyCode.focus(); return; }
  verifyState.checking = true;
  verifySay("");
  els.verifyGo.disabled = true;
  els.verifyGo.textContent = COPY.verifyChecking;
  try {
    const { data } = await api("/api/voters/verify", { method: "POST", body: { email: track.you.email, code }, timeout: 12000 });
    if (typeof data?.token !== "string") throw new Error(COPY.verifyFailed);
    rememberSession(track.you.email, data.token);
    if (app.track === track) await enter(track.code, track.you.email, { again: true });
  } catch (err) {
    if (app.track === track) { verifySay(err?.message || COPY.verifyFailed); els.verifyCode.focus(); }
  } finally {
    verifyState.checking = false;
    els.verifyGo.disabled = false;
    els.verifyGo.textContent = COPY.verifyGo;
  }
}

// ── The switch: drawn at once, put back if the server says no. Anyone attached may flip it.
async function flipPublic() {
  const track = app.track;
  if (!track || app.flipping) return;
  const was = { public: track.public, share_id: track.share_id };
  const next = !track.public;
  app.flipping = true;
  track.public = next;
  if (!next) track.share_id = null;
  drawShare();
  try {
    const { data } = await api(`/api/booth/tracks/${track.code}/public`, { method: "POST", body: { email: track.you.email, public: next }, token: tokenOf(track), timeout: 10000 });
    if (app.track !== track) return;
    const confirmed = cleanTrack({ ...track, public: data?.public, share_id: data?.share_id });
    if (!confirmed) throw new Error(COPY.publicFailed);
    track.public = confirmed.public;
    track.share_id = confirmed.share_id;
    drawShare();
  } catch (err) {
    if (app.track !== track) return;
    track.public = was.public;
    track.share_id = was.share_id;
    drawShare();
    els.shareMsg.textContent = refusal(err, COPY.publicFailed);
    els.shareMsg.hidden = false;
  } finally {
    app.flipping = false;
  }
}

// ── This person's own vote switch: drawn at once, put back if the server says no; the counts
// under it come from the server's answer.
async function flipVote() {
  const track = app.track;
  if (!track || app.voting) return;
  const was = track.you.vote_opt_in;
  const next = !was;
  app.voting = true;
  track.you.vote_opt_in = next;
  drawPeople();
  try {
    const { data } = await api(`/api/booth/tracks/${track.code}/vote`, { method: "POST", body: { email: track.you.email, opt_in: next }, token: tokenOf(track), timeout: 10000 });
    if (app.track !== track) return;
    const confirmed = cleanPeople(data);
    if (!confirmed || confirmed.you.email !== track.you.email) throw new Error(COPY.voteFailed);
    Object.assign(track, confirmed);
    drawPeople();
  } catch (err) {
    if (app.track !== track) return;
    track.you.vote_opt_in = was;
    drawPeople();
    els.voteNote.textContent = refusal(err, COPY.voteFailed);
  } finally {
    app.voting = false;
  }
}

// ── The holiday contest: the song's entry, made by someone on it, and its status, the same on
// every phone. While the party is on, it takes the place of both switches above.
function drawContest() {
  const c = app.track?.contest ?? null;
  clearTimeout(app.contestTimer);
  const performer = Boolean(c?.you.performer);
  const manages = Boolean(c?.you.can_manage);
  // The party's three square buttons; off (production), the page's own two as before.
  els.actions.classList.toggle("is-square", Boolean(c));
  els.download.textContent = c ? COPY.downloadSong : COPY.download;
  els.share.textContent = c ? COPY.shareSong : COPY.share;
  els.viewContest.hidden = !c || isNye(app.track);
  if (c) els.viewContest.href = c.vote_url;
  for (const el of [els.publicRow, els.publicNote, els.publicGroup, els.voteRow, els.voteNote]) el.hidden = Boolean(c);
  els.artRow.hidden = Boolean(c) && !manages;
  els.access.hidden = !c;
  els.access.textContent = c ? accessLine(COPY, c.access) : "";
  // "You can hear and download this song" only when it is true: never on a locked song, never before the code step.
  els.listenOnly.hidden = !c || performer || Boolean(app.track?.locked) || !app.track?.you.verified;
  els.listenOnly.textContent = COPY.listenOnly;
  els.onSong.textContent = manages ? wordsFor(app.track).youreOn : "";
  els.onSong.hidden = !manages;
  // The entry's status is everyone's to see; its box is everyone's on the song.
  els.contest.hidden = !c || c.nobody || isNye(app.track);
  drawShare();
  if (!c) return;
  els.contestBox.closest(".contest-check").hidden = !manages;
  els.contestHelp.hidden = !manages;
  els.contestBox.checked = c.ticked;
  els.contestBox.disabled = c.closed || Boolean(c.blocked) || app.entering;
  els.titleForm.hidden = !(manages && c.ticked);
  els.title.disabled = c.closed;
  els.titleSave.disabled = c.closed;
  els.contestLine.textContent = contestLine(COPY, c);
  els.contestLine.dataset.entered = c.entered ? "yes" : "no";
  // The 5 s refresh is the verified asker's (contest-status needs the session); anyone else sees what enter said.
  if (app.track?.you.verified) app.contestTimer = setTimeout(refreshContest, LINE_POLL_MS);
}
async function refreshContest() {
  const track = app.track;
  if (!track?.contest) return;
  if (document.hidden || app.entering) { app.contestTimer = setTimeout(refreshContest, LINE_POLL_MS); return; }
  try {
    const { data } = await api(`/api/booth/tracks/${track.code}/contest-status`, { method: "POST", body: { email: track.you.email }, token: tokenOf(track), timeout: 10000 });
    if (app.track !== track) return;
    track.contest = cleanContest(data?.contest) ?? track.contest;
  } catch {}
  if (app.track === track) drawContest();
}
// Enter (with the rules) or withdraw: anyone on the song, for everyone on it.
async function sendContest(body, box) {
  const track = app.track;
  if (!track?.contest || app.entering) return;
  const was = !box.checked;
  app.entering = true;
  els.contestMsg.hidden = true;
  els.contestBox.disabled = true;
  try {
    const { data } = await api(`/api/booth/tracks/${track.code}/contest`, { method: "POST", body: { email: track.you.email, ...body }, token: tokenOf(track), timeout: 10000 });
    if (app.track !== track) return;
    track.contest = cleanContest(data?.contest) ?? track.contest;
  } catch (err) {
    if (app.track !== track) return;
    box.checked = was;
    els.contestMsg.textContent = err?.code === "not_signed_up" ? COPY.contestSignUp : err?.code === "voting_closed" ? COPY.contestClosed : refusal(err, err?.message || COPY.contestFailed);
    els.contestMsg.hidden = false;
  } finally {
    app.entering = false;
    if (app.track === track) drawContest();
  }
  if (app.track === track && track.contest?.ticked && body.enter) els.title.focus();
}
const flipContest = () => sendContest(els.contestBox.checked ? { enter: true, agree: true } : { enter: false }, els.contestBox);
async function saveTitle() {
  const track = app.track;
  if (!track?.contest) return;
  els.titleMsg.hidden = true;
  els.titleSave.disabled = true;
  try {
    const { data } = await api(`/api/booth/tracks/${track.code}/title`, { method: "POST", body: { email: track.you.email, title: els.title.value }, token: tokenOf(track), timeout: 10000 });
    if (app.track !== track) return;
    track.contest = cleanContest(data?.contest) ?? track.contest;
    els.title.value = track.contest.title;
    const label = els.list.querySelector(".track-label");
    if (label) label.textContent = track.contest.title || track.file_name;
    els.titleMsg.textContent = COPY.titleSaved;
  } catch (err) {
    els.titleMsg.textContent = err?.code === "voting_closed" ? COPY.contestClosed : refusal(err, err?.message || COPY.contestFailed);
  } finally {
    els.titleMsg.hidden = false;
    els.titleSave.disabled = false;
    if (app.track === track) drawContest();
  }
}

// ── Share: the share sheet, else a text, else the clipboard
async function share() {
  const track = app.track;
  if (!track) return;
  // The party's page: sharing is what makes the listen page (there is no switch).
  if (track.contest?.you.can_manage && !(track.public && track.share_id)) {
    els.shareMsg.hidden = true;
    try {
      const { data } = await api(`/api/booth/tracks/${track.code}/public`, { method: "POST", body: { email: track.you.email, public: true }, token: tokenOf(track), timeout: 10000 });
      if (app.track !== track) return;
      track.public = data?.public === true;
      track.share_id = typeof data?.share_id === "string" ? data.share_id : null;
    } catch (err) {
      els.shareMsg.textContent = refusal(err, COPY.publicFailed);
      els.shareMsg.hidden = false;
      return;
    }
  }
  if (!track.public || !track.share_id) return;
  const link = listenLink(location.origin, track.share_id);
  const message = boothShareMessage(COPY.shareMessage, link);
  const route = shareRoute(navigator, app.platform);
  els.shareMsg.hidden = true;
  if (route === "share") {
    try {
      await navigator.share({ text: COPY.shareMessage, url: link });
      return;
    } catch (err) {
      if (err?.name === "AbortError") return; // the sheet was closed: nothing to say
    }
  }
  const href = smsHref(app.platform, message);
  if (href) { try { location.href = href; } catch {} return; }
  try {
    await navigator.clipboard.writeText(link);
    els.shareMsg.textContent = COPY.copied;
  } catch {
    els.shareMsg.textContent = COPY.copyFailed;
  }
  els.shareMsg.hidden = false;
}

// ── Artwork: cut to a square and scaled on the device, then sent as a JPEG
async function squareJpeg(file) {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    const { sx, sy, side, out } = squareCrop(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = out;
    canvas.height = out;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(bitmap, sx, sy, side, side, 0, 0, out, out);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    if (!blob || !blob.size) throw new Error("no picture");
    return blob;
  } finally {
    bitmap.close?.();
  }
}
async function addArt(file) {
  const track = app.track;
  if (!track || !file) return;
  els.artMsg.hidden = true;
  els.artPick.textContent = COPY.artWorking;
  let blob;
  try {
    blob = await squareJpeg(file);
    if (blob.size > 2 * 1024 * 1024) throw new Error("too big");
  } catch {
    if (app.track === track) { els.artMsg.textContent = COPY.artUnreadable; els.artMsg.hidden = false; drawArt(); }
    return;
  }
  try {
    const res = await fetch(`/api/booth/tracks/${track.code}/art`, { method: "POST", headers: { "content-type": "image/jpeg", accept: "application/json", "x-email": track.you.email, ...(tokenOf(track) ? { authorization: `Bearer ${tokenOf(track)}` } : {}) }, credentials: "same-origin", body: blob });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(refusal({ status: res.status, code: data?.error }, data?.message || COPY.artFailed));
    const url = safeArtUrl(data?.art_url);
    if (!url) throw new Error(COPY.artFailed);
    if (app.track !== track) return;
    track.art_url = url;
    drawArt();
  } catch (err) {
    if (app.track !== track) return;
    els.artMsg.textContent = err?.message || COPY.artFailed;
    els.artMsg.hidden = false;
    drawArt();
  } finally {
    els.artFile.value = "";
  }
}

// The code is typed any way ("TBZ1", "tbz 1", or the number alone): codeFrom reads it. Nothing moves
// on by itself (a code has no fixed length now); Enter on the code box goes to the email box.
els.code.addEventListener("input", () => {
  if (els.code.value.length > CODE_INPUT_MAX) els.code.value = els.code.value.slice(0, CODE_INPUT_MAX);
  say("");
  if (app.step !== "code" && codeFrom(els.code.value) !== app.stepCode) setStep("code");
});
for (const el of [els.name, els.email, els.agree]) el.addEventListener("input", () => say(""));
els.form.addEventListener("submit", (ev) => {
  ev.preventDefault();
  submit();
});
els.publicBtn.addEventListener("click", flipPublic);
els.contestBox.addEventListener("change", flipContest);
els.titleForm.addEventListener("submit", (ev) => { ev.preventDefault(); saveTitle(); });
document.addEventListener("visibilitychange", () => { if (!document.hidden && app.track?.contest) refreshContest(); });
festive();
els.voteBtn.addEventListener("click", flipVote);
els.share.addEventListener("click", share);
els.verifySend.addEventListener("click", sendSongCode);
els.verifyForm.addEventListener("submit", (ev) => { ev.preventDefault(); checkSongCode(); });
els.artFile.addEventListener("change", () => addArt(els.artFile.files?.[0]));
els.another.addEventListener("click", () => {
  clearTrack();
  els.code.value = "";
  els.name.value = "";
  setStep("code");
  els.code.focus();
});
els.notYou.addEventListener("click", () => {
  const code = app.claimCode;
  clearTrack();
  els.code.value = code;
  els.name.value = "";
  els.email.value = "";
  say("");
  setStep("claim", code);
  els.name.focus();
});

// On load: the remembered email fills its box; ?code= fills the code box and looks the song up.
els.email.value = rememberedEmail();
const fromAddress = codeFromSearch(location.search);
if (fromAddress) {
  els.code.value = fromAddress;
  findSong(fromAddress);
}
