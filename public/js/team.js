// The team's page (/team; Scooter, 17 Nov 2026, and his revision list of 18 Nov): sign in with an
// emailed code, then the line, live (every 5 s): one card per person, who is next and after that,
// big status buttons (green "In the booth", red "Out of the booth") that always ask first and can be
// undone for 10 s, a "Text them" button that opens Messages on this phone, and each person's details
// on a tap. The people in the booth together are one recording; when the last of them is out it
// waits at the upload station, whole, and the engineer's next upload goes to exactly them. A sign-up
// that looks like a test or an old one is flagged, with its email and phone, before anyone taps it
// in. Buttons only, no gestures. Below: the songs (Take out of the vote, and Change who's on it,
// kept with a note), the gallery's GIFs and who is on the team.
// Since 9 Dec 2026 (Sequoia: "cant get to everything not intuitive where everything is ... there needs to be a
// dashboard with quick links and directory"), the page opens on a Dashboard (live counts, quick links,
// a searchable directory of everyone who signed up) and each part is a tab (Line, Songs, Gallery, More:
// the voting window, downloads and the team), picked by the address's #hash so a link opens it. The
// green tap never asks "same song or new?" any more: the next person after an empty booth starts a new song.
// The phone keeps the team token and the member's own email (localStorage tbz.team), nothing else.
import { ApiError, api } from "./api.js";
import { $, closeModal, h, showModal } from "./dom.js";
import { festive } from "./festive.js";
import { detectPlatform } from "./logic.js";
import { HOLIDAY } from "./party-copy.js";
import { formatEndsLine } from "./logic.js";
import { LINE_POLL_MS, STATUS, TEAM_KEY, TEAM_TABS, UNDO_MS, clockWords, dashboardCounts, directory, fitWithin, flagWords, groupLabel, groupSmsHref, isTeamToken, moves, msToZoneLocal, nextTwo, recordings, tabFromHash, zoneLocalToMs } from "./party-rules.js";
import { COPY, NYE_COPY } from "./team-copy.js";

const els = Object.fromEntries([
  "headline", "loading", "off", "off-title", "off-note", "off-signed", "off-upload", "off-upload-link", "signin", "signin-title", "signin-intro", "email-form", "email", "email-label", "send", "code-form", "code-sent", "code", "code-label", "check", "resend", "change", "signin-error",
  "board", "who", "signout", "next-label", "next", "after-label", "after", "line-note", "line", "waiting-title", "removed-title", "removed", "booth-title", "booth-intro", "booth-none", "booth", "upload-title", "upload-intro", "upload-none", "upload", "done-title", "done",
  "songs-title", "songs-intro", "songs-none", "songs",
  "export-title", "export-intro", "export-line", "export-songs", "export-votes", "export-voters", "export-msg",
  "gifs-title", "gifs-intro", "gifs-chosen-title", "gifs-chosen", "gifs-none", "gif-search", "gif-search-label", "gif-status", "gif-results", "gif-by",
  "gifs-shown", "gifs-shown-label", "gifs-remove-all", "photos-title", "photos-intro", "photos-add", "photos-add-text", "photos-msg", "photos", "photos-none",
  "members-title", "members-intro", "members", "add-form", "add", "add-label", "add-go", "add-msg",
  "nav", "tab-dashboard", "tab-line", "tab-songs", "tab-gallery", "tab-more", "dash-title", "firstrun", "counts", "voting-now", "links-title", "links", "dir-title", "dir-find", "dir-find-label", "dir-note", "dir", "line-title", "line-help",
  "words-title", "words-intro", "words-form", "words-log-title", "words-log",
  "questions-title", "questions-intro", "questions", "question-new", "question-new-label", "question-required", "question-required-label", "questions-msg", "question-add",
  "window-title", "window-rules", "window-now", "window-form", "window-opens", "window-opens-label", "window-closes", "window-closes-label", "window-save", "window-default", "window-msg", "window-log",
  "person", "person-title", "person-list", "person-close", "confirm", "confirm-title", "confirm-note", "confirm-yes", "confirm-no", "toast", "toast-text", "undo",
  "repoint", "repoint-title", "repoint-intro", "repoint-find", "repoint-find-label", "repoint-list", "repoint-note", "repoint-note-label", "repoint-msg", "repoint-save", "repoint-cancel",
].map((id) => [id.replace(/-([a-z])/g, (_, c) => c.toUpperCase()), $(`tbz-team-${id}`)]));

const app = { token: null, me: "", sessions: [], takes: [], timer: null, pending: null, undo: null, undoTimer: null, resendTimer: null, platform: detectPlatform(navigator), gifs: [], gifsShown: true, gifTimer: null, songs: [], guests: [], repoint: null, window: null, photos: [], tab: "dashboard", loaded: false };
// The window in the zones the official rules use: it opens in Eastern time and closes in Pacific time.
const OPENS_ZONE = HOLIDAY.dates.opensZone;
const ZONE = HOLIDAY.dates.closesZone;

// ── The words
document.title = `${COPY.headline} | Top Barz`;
const words = { tabDashboard: "tabDashboard", tabLine: "tabLine", tabSongs: "tabSongs", tabGallery: "tabGallery", tabMore: "tabMore", dashTitle: "dashTitle", firstrun: "firstRun", linksTitle: "linksTitle", dirTitle: "dirTitle", dirFindLabel: "dirFind", lineTitle: "lineTitle", lineHelp: "lineHelp", wordsTitle: "wordsTitle", wordsIntro: "wordsIntro", wordsLogTitle: "wordsLogTitle", questionsTitle: "questionsTitle", questionsIntro: "questionsIntro", questionNewLabel: "questionNew", questionRequiredLabel: "questionRequired", questionAdd: "questionAdd", windowTitle: "windowTitle", windowRules: "windowRules", windowOpensLabel: "windowOpens", windowClosesLabel: "windowCloses", windowSave: "windowSave", windowDefault: "windowDefault", photosTitle: "photosTitle", photosIntro: "photosIntro", photosAddText: "photosAdd", photosNone: "photosNone", gifsShownLabel: "gifsShown", gifsRemoveAll: "gifsRemoveAll", headline: "headline", offNote: null, signinTitle: "signInTitle", signinIntro: "signInIntro", emailLabel: "emailLabel", send: "sendCode", codeLabel: "codeLabel", check: "check", change: "changeEmail", signout: "signOut", nextLabel: "nextUp", afterLabel: "afterThat", doneTitle: "doneTitle", waitingTitle: "waitingTitle", removedTitle: "removedTitle", boothTitle: "boothTitle", boothIntro: "boothIntro", boothNone: "boothNone", uploadTitle: "uploadTitle", uploadIntro: "uploadIntro", uploadNone: "uploadNone", repointIntro: "repointIntro", repointFindLabel: "repointFind", repointNoteLabel: "repointNote", repointSave: "repointSave", repointCancel: "cancel", songsTitle: "songsTitle", songsIntro: "songsIntro", songsNone: "songsNone", exportTitle: "exportTitle", exportIntro: "exportIntro", exportLine: "exportLine", exportSongs: "exportSongs", exportVotes: "exportVotes", exportVoters: "exportVoters", gifsTitle: "gifsTitle", gifsIntro: "gifsIntro", gifsChosenTitle: "gifsChosen", gifsNone: "gifsNone", gifSearchLabel: "gifsSearch", gifBy: "poweredBy", membersTitle: "teamTitle", membersIntro: "teamIntro", addLabel: "addLabel", addGo: "add", personClose: "close", confirmYes: "yes", confirmNo: "cancel", undo: "undo" };
const sayWords = () => { for (const [el, key] of Object.entries(words)) if (key) els[el].textContent = COPY[key]; };
sayWords();
els.offTitle.textContent = HOLIDAY.off;
els.offNote.textContent = HOLIDAY.offNote;
els.loading.textContent = COPY.loading;

// ── The kept sign-in
function saved() {
  try { const v = JSON.parse(localStorage.getItem(TEAM_KEY) ?? "null"); return v && isTeamToken(v.token) ? v : null; } catch { return null; }
}
const keep = (token, me) => { try { localStorage.setItem(TEAM_KEY, JSON.stringify({ token, email: me })); } catch {} };
const forget = () => { try { localStorage.removeItem(TEAM_KEY); } catch {} };
const call = (path, opts = {}) => api(path, { token: app.token, timeout: 10000, ...opts });

function view(which) {
  els.loading.hidden = which !== "loading";
  els.off.hidden = which !== "off";
  els.signin.hidden = which !== "signin";
  els.board.hidden = which !== "board";
}
const sayIn = (text) => { els.signinError.textContent = text || ""; els.signinError.hidden = !text; };

// ── Sign-in: email → code → token
function resendCountdown(seconds) {
  clearInterval(app.resendTimer);
  let left = seconds;
  const tick = () => {
    els.resend.disabled = left > 0;
    els.resend.textContent = left > 0 ? COPY.newCodeIn.replace("{s}", String(left)) : COPY.newCode;
    left -= 1;
    if (left < -1) clearInterval(app.resendTimer);
  };
  tick();
  app.resendTimer = setInterval(tick, 1000);
}
async function sendCode() {
  const email = els.email.value.trim().toLowerCase();
  if (!email) { sayIn(COPY.needEmail); els.email.focus(); return; }
  sayIn("");
  els.send.disabled = true;
  els.send.textContent = COPY.sending;
  try {
    const { data } = await api("/api/party/team/code", { method: "POST", body: { email }, timeout: 12000 });
    app.me = email;
    // sent: false = a code went to this email under a minute ago and no new one was sent: say so,
    // never "We sent a code" for an email that did not go out.
    els.codeSent.textContent = (data?.sent === false ? COPY.codeAlreadySent : COPY.codeSent).replace("{email}", email);
    els.emailForm.hidden = true;
    els.codeForm.hidden = false;
    els.code.value = "";
    els.code.focus();
    resendCountdown(data?.resend_in_seconds ?? 60);
  } catch (err) {
    sayIn(err?.message);
  } finally {
    els.send.disabled = false;
    els.send.textContent = COPY.sendCode;
  }
}
els.emailForm.addEventListener("submit", (ev) => { ev.preventDefault(); sendCode(); });
els.resend.addEventListener("click", () => { els.email.value = app.me; sendCode(); });
els.change.addEventListener("click", () => { els.codeForm.hidden = true; els.emailForm.hidden = false; sayIn(""); els.email.focus(); });
els.code.addEventListener("input", () => { const d = els.code.value.replace(/\D/g, "").slice(0, 6); if (els.code.value !== d) els.code.value = d; if (d.length === 6) els.codeForm.requestSubmit(); });
els.codeForm.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const code = els.code.value.replace(/\D/g, "");
  if (code.length !== 6) { sayIn(COPY.needCode); els.code.focus(); return; }
  els.check.disabled = true;
  els.check.textContent = COPY.checking;
  try {
    const { data } = await api("/api/party/team/verify", { method: "POST", body: { email: app.me, code }, timeout: 12000 });
    app.token = data.token;
    app.me = data.member.email;
    keep(app.token, app.me);
    sayIn("");
    if (app.partyOn) openBoard(); else showSignedOff();
  } catch (err) {
    sayIn(err?.message);
    els.code.focus();
  } finally {
    els.check.disabled = false;
    els.check.textContent = COPY.check;
  }
});
function signOut() {
  clearTimeout(app.timer);
  wordsSection.hidden = true;
  drawLinks(false);
  forget();
  app.token = null;
  els.codeForm.hidden = true;
  els.emailForm.hidden = false;
  view("signin");
  els.email.focus();
}
els.signout.addEventListener("click", signOut);
// A token the server no longer takes (30 days passed, or taken off the team): back to sign-in.
const signedOut = (err) => err instanceof ApiError && (err.status === 401 || err.code === "team_sign_in");

// ── The line: one card per person; the booth and the upload station by recording (take)
const namesOf = (s) => groupLabel(s.guests.map((g) => g.first_name));
function personDetails(g, s) {
  els.personTitle.textContent = COPY.detailsTitle.replace("{name}", g.name);
  const row = (k, v, href) => [h("dt", { text: COPY[k] }), h("dd", {}, href ? h("a", { href, text: v }) : (v || COPY.none))];
  const why = flagWords(COPY, g.flags);
  els.personList.replaceChildren(
    ...row("fName", g.name), ...row("fPhone", g.phone, `tel:${g.phone}`), ...row("fEmail", g.email, `mailto:${g.email}`), ...row("fCity", g.city),
    ...row("fInstagram", g.instagram, g.instagram ? `https://www.instagram.com/${encodeURIComponent(g.instagram.replace(/^@/, ""))}` : null),
    ...(g.answers ?? []).flatMap((a) => [h("dt", { text: a.label }), h("dd", { text: a.value })]),
    ...row("fGroup", STATUS[s.status]?.word ?? s.status), ...row("fJoined", clockWords(g.joined_at)),
    ...(why ? row("fFlags", why) : []),
  );
  showModal(els.person, () => closeModal(els.person));
  els.personClose.focus();
}
els.personClose.addEventListener("click", () => closeModal(els.person));
function textThem(s, note) {
  const href = groupSmsHref(app.platform, s.guests.map((g) => g.phone), COPY.textMessage);
  call(`/api/party/team/sessions/${s.id}/texted`, { method: "POST", body: {} }).then(({ data }) => { s.texted_at = data.texted_at; draw(); }).catch(() => {});
  if (href) { location.href = href; return; }
  note.textContent = COPY.textNoPhone.replace("{numbers}", s.guests.map((g) => g.phone).join(", "));
  note.hidden = false;
}
// The button that moves a person from one lane to another, in words.
function moveWords(from, to) {
  if (to === "booth") return from === "upload" ? COPY.backToBooth : COPY.toBooth;
  if (to === "upload") return from === "done" ? COPY.backToUpload : COPY.toUpload;
  if (to === "done") return COPY.toDone;
  if (to === "removed") return COPY.removeFromLine;
  return from === "removed" ? COPY.putBackInLine : COPY.toWaiting;
}
// A flag, with the contact details, so a test or old sign-up is seen before it is tapped in.
const flagLine = (g) => h("p", { class: "flag-note", text: `${flagWords(COPY, g.flags)}: ${g.email} · ${g.phone}` });
function card(s, { contact = false } = {}) {
  const tone = STATUS[s.status].tone;
  const note = h("p", { class: "switch-note", role: "status", hidden: true });
  const actions = h("div", { class: "line-actions" },
    ...moves(s.status).map((to) => h("button", { type: "button", class: `btn btn-status btn-${STATUS[to].tone}`, text: moveWords(s.status, to), onclick: () => ask(s, to) })),
    s.status === "waiting" || s.status === "booth" ? h("button", { type: "button", class: "btn btn-small btn-ghost", text: COPY.textThem, onclick: () => textThem(s, note) }) : null);
  const meta = [COPY.joined.replace("{time}", clockWords(s.created_at)), s.texted_at ? COPY.texted.replace("{time}", clockWords(s.texted_at)) : null].filter(Boolean).join(" · ");
  return h("li", { class: `line-item is-${tone}`, "data-status": s.status },
    h("div", { class: "line-head" },
      h("span", { class: `pill pill-${tone}`, text: s.status === "upload" && app.sessions.some((o) => o.status === "booth" && o.take_id && o.take_id === s.take_id) ? COPY.outWaiting : STATUS[s.status].word }),
      s.place ? h("span", { class: "line-size", text: `#${s.place}` }) : null),
    h("ul", { class: "line-people" }, ...s.guests.map((g) => h("li", {}, h("button", { type: "button", class: "person-btn", text: g.name, onclick: () => personDetails(g, s) })))),
    ...s.guests.filter((g) => contact || g.flags?.length).map((g) => (g.flags?.length ? flagLine(g) : h("p", { class: "line-meta", text: `${g.email} · ${g.phone}` }))),
    h("p", { class: "line-meta", text: meta }),
    actions, note);
}
// One recording: its people, each with their own buttons.
function takeCard(take, people, { title, contact }) {
  return h("li", { class: "take" },
    h("p", { class: "next-label", text: title }),
    h("p", { class: "next-names", text: groupLabel(people.flatMap((s) => s.guests.map((g) => g.first_name))) }),
    h("ol", { class: "line" }, ...people.map((s) => card(s, { contact }))));
}
function draw() {
  const waiting = app.sessions.filter((s) => s.status === "waiting");
  const done = app.sessions.filter((s) => s.status === "done");
  const removed = app.sessions.filter((s) => s.status === "removed");
  // The booth: the recording someone is in the booth for, with anyone of it already out. The upload
  // station: every recording nobody is in the booth for, the oldest first.
  const recs = recordings(app.takes, app.sessions);
  const now = recs.filter((r) => r.inBooth);
  const station = recs.filter((r) => !r.inBooth);
  const onRec = new Set(recs.flatMap((r) => r.people.map((s) => s.id)));
  // In the booth or out with no recording (from before 18 Nov 2026): shown on their own.
  const loneBooth = app.sessions.filter((s) => s.status === "booth" && !onRec.has(s.id));
  const loose = app.sessions.filter((s) => s.status === "upload" && !onRec.has(s.id));
  const { next, after, inBooth } = nextTwo(app.sessions);
  els.nextLabel.textContent = inBooth.length ? COPY.inBooth : COPY.nextUp;
  const nameOf = (s) => (s ? namesOf(s) : COPY.nobodyNext);
  els.next.textContent = inBooth.length ? groupLabel(inBooth.map((s) => namesOf(s))) : nameOf(next);
  els.afterLabel.textContent = inBooth.length ? COPY.nextUp : COPY.afterThat;
  els.after.textContent = inBooth.length ? nameOf(next) : nameOf(after);
  els.booth.replaceChildren(...now.map((r) => takeCard(r.t, r.people, { title: COPY.boothTitle, contact: false })), ...loneBooth.map((s) => card(s)));
  els.boothNone.hidden = now.length + loneBooth.length > 0;
  els.line.replaceChildren(...waiting.map((s) => card(s)));
  els.waitingTitle.hidden = waiting.length === 0;
  els.removed.replaceChildren(...removed.map((s) => card(s)));
  els.removedTitle.hidden = removed.length === 0;
  els.upload.replaceChildren(
    ...station.map((x, i) => takeCard(x.t, x.people, { title: i === 0 ? COPY.nextUpload : COPY.laterUpload, contact: true })),
    ...loose.map((s) => card(s, { contact: true })));
  els.uploadNone.hidden = station.length + loose.length > 0;
  els.done.replaceChildren(...done.map((s) => card(s)));
  els.doneTitle.hidden = done.length === 0;
  if (app.loaded) {
    if (!app.sessions.length && app.tab === "line") { els.lineNote.textContent = COPY.empty; els.lineNote.hidden = false; }
    else if (els.lineNote.textContent !== COPY.unreachable) els.lineNote.hidden = true; // loaded: no "Loading…"
  }
  drawDashboard();
}
async function poll() {
  clearTimeout(app.timer);
  if (!app.token) return;
  if (!document.hidden && !app.pending && !app.repoint) {
    try {
      const [{ data }, songs, win] = await Promise.all([call("/api/party/team/line"), call("/api/party/team/songs"), call("/api/party/team/window")]);
      app.sessions = data.sessions ?? [];
      app.takes = data.takes ?? [];
      app.songs = songs.data?.songs ?? [];
      app.guests = songs.data?.guests ?? [];
      app.loaded = true;
      setWindow(win.data);
      drawSongs();
      if (els.lineNote.textContent === COPY.unreachable) els.lineNote.hidden = true;
      draw();
    } catch (err) {
      if (signedOut(err)) { signOut(); return; }
      els.lineNote.textContent = COPY.unreachable;
      els.lineNote.hidden = false;
    }
  }
  app.timer = setTimeout(poll, LINE_POLL_MS);
}
document.addEventListener("visibilitychange", () => { if (!document.hidden && app.token) poll(); });

// ── A status change: always asked first (with any flag and its contact details), then Undo for 10 s.
// Into the booth there is no "same song or new?" question (Sequoia, 9 Dec 2026): someone of the open
// recording still in the booth → this person joins it; the booth empty → a new song.
function ask(s, to) {
  app.pending = { s, to };
  const flagged = to === "booth" ? s.guests.filter((g) => g.flags?.length) : [];
  const title = to === "removed" ? COPY.confirmRemove : s.status === "removed" ? COPY.confirmPutBackInLine : COPY.confirm;
  els.confirmTitle.textContent = title.replace("{names}", namesOf(s)).replace("{status}", STATUS[to].word);
  els.confirmNote.textContent = [to === "removed" ? COPY.confirmRemoveNote : null, ...flagged.map((g) => COPY.confirmFlagged.replace("{name}", g.name).replace("{email}", g.email).replace("{phone}", g.phone).replace("{why}", flagWords(COPY, g.flags)))].filter(Boolean).join(" ");
  els.confirmNote.hidden = !els.confirmNote.textContent;
  els.confirmYes.textContent = COPY.yes;
  els.confirmYes.className = `btn btn-status btn-${STATUS[to].tone}`;
  showModal(els.confirm, cancel);
  els.confirmNo.focus();
}
// Any other question with Yes / Cancel: `act` runs on Yes.
function confirmThen(title, act, { tone = "go", note = "" } = {}) {
  app.pending = { act };
  els.confirmTitle.textContent = title;
  els.confirmNote.textContent = note;
  els.confirmNote.hidden = !note;
  els.confirmYes.textContent = COPY.yes;
  els.confirmYes.className = `btn btn-status btn-${tone}`;
  showModal(els.confirm, cancel);
  els.confirmNo.focus();
}
function cancel() { app.pending = null; closeModal(els.confirm); }
function toast(text, undo = null) {
  clearTimeout(app.undoTimer);
  els.toastText.textContent = text;
  app.undo = undo;
  els.undo.hidden = !undo;
  els.toast.hidden = false;
  app.undoTimer = setTimeout(() => { els.toast.hidden = true; app.undo = null; }, UNDO_MS);
}

// ── The downloads (Scooter, 20 Nov 2026: "one for the line … and one for the songs"): a CSV made
// by the server at the tap, for the signed-in team only, saved by the browser. Nothing is kept on
// this phone but the file the person chose to save.
async function download(which, btn) {
  const say = (text) => { els.exportMsg.textContent = text; els.exportMsg.hidden = !text; };
  btn.disabled = true;
  say(COPY.exportMaking);
  try {
    const res = await fetch(`/api/party/team/export/${which}.csv`, { headers: { authorization: `Bearer ${app.token}` }, credentials: "same-origin", cache: "no-store" });
    if (res.status === 401) { signOut(); return; }
    if (!res.ok) throw new Error("export");
    const blob = await res.blob();
    const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? `Top Barz ${which}.csv`;
    const url = URL.createObjectURL(blob);
    const a = h("a", { href: url, download: name, hidden: true });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    say(COPY.exportSaved.replace("{file}", name));
  } catch {
    say(COPY.exportFailed);
  } finally {
    btn.disabled = false;
  }
}
els.exportLine.addEventListener("click", () => download("line", els.exportLine));
els.exportSongs.addEventListener("click", () => download("songs", els.exportSongs));
els.exportVotes.addEventListener("click", () => download("votes", els.exportVotes));
els.exportVoters.addEventListener("click", () => download("voters", els.exportVoters));

// ── The songs: "Take out of the vote" / "Put back", and "Change who's on it"
function songLine(s) {
  const ch = s.changed;
  const entry = ch ? (ch.action === "entered" ? COPY.songChangedIn : COPY.songChangedOut).replace("{name}", ch.by || COPY.someone).replace("{time}", clockWords(ch.at))
    : s.ticked ? COPY.songEntered.replace("{ticked}", s.ticked_by || COPY.someone) : COPY.songNotEntered;
  return [s.pulled ? COPY.songPulledNote : null, entry].filter(Boolean).join(" ");
}
const clock = (iso) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const firstNames = (names) => groupLabel(names.map((n) => String(n).split(" ")[0])) || COPY.nobodyOn;
function drawSongs() {
  const nye = app.night === "nye";
  els.songsNone.hidden = app.songs.length > 0;
  els.songs.replaceChildren(...app.songs.map((s) => {
    const tone = nye ? "wait" : s.pulled ? "stop" : s.entered ? "go" : "wait";
    const on = (s.members ?? []).map((p) => p.first_name || COPY.notSignedUp);
    return h("li", { class: `line-item is-${tone}` },
      h("div", { class: "line-head" },
        nye ? null : h("span", { class: `pill pill-${tone}`, text: s.pulled ? COPY.songPulled : s.entered ? COPY.inVote : COPY.notInVote }),
        h("span", { class: "line-size", text: s.code })),
      h("p", { class: "next-names", text: s.label }),
      h("p", { class: "line-meta", text: s.needs_people ? COPY.songNobody : COPY.songOn.replace("{names}", groupLabel(on)) }),
      h("p", { class: "line-meta", text: nye ? COPY.songUploaded.replace("{time}", new Date(s.uploaded_at).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })) : songLine(s) }),
      ...(s.repoints ?? []).map((r) => h("p", { class: "line-meta repoint-log", text: [COPY.repointLog.replace("{time}", clock(r.at)).replace("{by}", r.by || COPY.someone).replace("{before}", firstNames(r.before)).replace("{after}", firstNames(r.after)), r.note ? COPY.repointLogNote.replace("{note}", r.note) : null].filter(Boolean).join(" ") })),
      h("div", { class: "line-actions" },
        h("button", { type: "button", class: "btn btn-small", text: COPY.repoint, onclick: () => openRepoint(s) }),
        /^\/media\/booth\/[0-9a-f]{32}\.[a-z0-9]{2,4}\?dl=1$/.test(s.download_url ?? "") ? h("a", { class: "btn btn-small btn-ghost", href: s.download_url, download: "", text: COPY.songDownload }) : null,
        nye ? null : s.pulled
          ? h("button", { type: "button", class: "btn btn-small btn-ghost", text: COPY.putBack, onclick: () => askSong(s, false) })
          : s.entered ? h("button", { type: "button", class: "btn btn-status btn-stop", text: COPY.pullOut, onclick: () => askSong(s, true) }) : null));
  }));
}
// "Change who's on it": every sign-up, newest first, with email, phone and any flag; ticked are the
// song's people now. Saving asks nothing more (the dialog is the question) and is kept with a note.
function openRepoint(song) {
  const picked = new Set((song.members ?? []).map((m) => m.guest_id).filter(Boolean));
  app.repoint = { song, picked };
  els.repointTitle.textContent = COPY.repointTitle.replace("{code}", song.code);
  els.repointFind.value = "";
  els.repointNote.value = "";
  els.repointMsg.hidden = true;
  drawRepoint();
  showModal(els.repoint, closeRepoint);
  els.repointFind.focus();
}
function closeRepoint() { app.repoint = null; closeModal(els.repoint); }
function drawRepoint() {
  const r = app.repoint;
  if (!r) return;
  const q = els.repointFind.value.trim().toLowerCase();
  const list = app.guests.filter((g) => r.picked.has(g.id) || !q || `${g.name} ${g.email} ${g.phone}`.toLowerCase().includes(q));
  els.repointList.replaceChildren(...(list.length ? list.map((g) => {
    const id = `tbz-repoint-${g.id}`;
    const why = flagWords(COPY, g.flags);
    return h("li", { class: "check" },
      h("input", { type: "checkbox", id, checked: r.picked.has(g.id), onchange: (e) => { if (e.target.checked) r.picked.add(g.id); else r.picked.delete(g.id); } }),
      h("label", { for: id }, h("span", { text: g.name }), h("span", { class: "line-meta", text: ` ${g.email} · ${g.phone}` }), why ? h("span", { class: "flag-note", text: ` ${why}` }) : null));
  }) : [h("li", { class: "line-meta", text: COPY.repointNoneFound })]));
}
els.repointFind.addEventListener("input", drawRepoint);
els.repointCancel.addEventListener("click", closeRepoint);
els.repointSave.addEventListener("click", async () => {
  const r = app.repoint;
  if (!r) return;
  els.repointSave.disabled = true;
  try {
    const { data } = await call(`/api/party/team/songs/${r.song.code}/people`, { method: "POST", body: { guest_ids: [...r.picked], note: els.repointNote.value } });
    closeRepoint();
    toast(COPY.repointDone.replace("{code}", r.song.code).replace("{names}", groupLabel((data.song?.members ?? []).map((m) => m.first_name).filter(Boolean)) || COPY.nobodyOn));
    poll();
  } catch (err) {
    if (signedOut(err)) { closeRepoint(); signOut(); return; }
    els.repointMsg.textContent = err?.message || COPY.failed;
    els.repointMsg.hidden = false;
  } finally {
    els.repointSave.disabled = false;
  }
});
function askSong(song, pulled) {
  app.pending = { song, pulled };
  els.confirmTitle.textContent = (pulled ? COPY.confirmPull : COPY.confirmPutBack).replace("{label}", song.label);
  els.confirmNote.hidden = true;
  els.confirmYes.textContent = COPY.yes;
  els.confirmYes.className = `btn btn-status btn-${pulled ? "stop" : "go"}`;
  showModal(els.confirm, cancel);
  els.confirmNo.focus();
}
async function pullSong(song, pulled, { undoable }) {
  try {
    await call(`/api/party/team/songs/${song.code}/pull`, { method: "POST", body: { pulled } });
    toast((pulled ? COPY.pulledDone : COPY.putBackDone).replace("{label}", song.label), undoable ? { song, pulled: !pulled } : null);
  } catch (err) {
    if (signedOut(err)) { signOut(); return; }
    toast(err?.message || COPY.failed);
  }
  app.pending = null;
  poll();
}
async function change(s, from, to, { undoable }) {
  try {
    await call(`/api/party/team/sessions/${s.id}/status`, { method: "POST", body: { status: to, from } });
    s.status = to;
    if (undoable) toast(COPY.moved.replace("{names}", namesOf(s)).replace("{status}", STATUS[to].word), { s, from: to, to: from });
    else { els.toast.hidden = true; app.undo = null; }
  } catch (err) {
    if (signedOut(err)) { signOut(); return; }
    toast(err?.code === "changed" ? COPY.changed : err?.message || COPY.failed);
  }
  app.pending = null;
  poll();
}
els.confirmYes.addEventListener("click", () => {
  const p = app.pending;
  closeModal(els.confirm);
  if (p?.act) { app.pending = null; p.act(); }
  else if (p?.song) pullSong(p.song, p.pulled, { undoable: true });
  else if (p) change(p.s, p.s.status, p.to, { undoable: true });
});
els.confirmNo.addEventListener("click", cancel);
els.undo.addEventListener("click", () => {
  const u = app.undo;
  els.toast.hidden = true;
  app.undo = null;
  if (u?.act) u.act();
  else if (u?.song) pullSong(u.song, u.pulled, { undoable: false });
  else if (u) change(u.s, u.from, u.to, { undoable: false });
});

// ── Gallery GIFs
function gifTile(g, onclick, label) {
  return h("li", {}, h("button", { type: "button", class: "gif", "aria-label": `${label}: ${g.title || "GIF"}`, onclick }, h("img", { src: g.preview_url || g.url, alt: "", width: g.preview_width || g.width || null, height: g.preview_height || g.height || null, loading: "lazy" })));
}
function drawGifs() {
  els.gifsChosen.replaceChildren(...app.gifs.map((g) => gifTile(g, () => setGif(g, false), COPY.remove)));
  els.gifsNone.textContent = app.gifsShown ? COPY.gifsNone : COPY.gifsHiddenNote;
  els.gifsNone.hidden = app.gifs.length > 0 && app.gifsShown;
  els.gifsShown.setAttribute("aria-checked", String(app.gifsShown));
  els.gifsRemoveAll.hidden = app.gifs.length === 0;
}
const takeGifs = (data) => { app.gifs = data.gifs ?? []; app.gifsShown = data.shown !== false; drawGifs(); };
async function gifCall(path, body = {}) {
  try {
    const { data } = await call(path, { method: "POST", body });
    takeGifs(data);
    return data;
  } catch (err) {
    if (signedOut(err)) { signOut(); return null; }
    els.gifStatus.textContent = err?.message || COPY.failed;
    return null;
  }
}
const setGif = (g, add) => gifCall(add ? "/api/party/team/gifs" : `/api/party/team/gifs/${encodeURIComponent(g.id)}/remove`, add ? { id: g.id, url: g.url, width: g.width, height: g.height, title: g.title } : {});
// "toggle off all GIFs and leave photos": the switch is drawn at once and put back if the server says no.
els.gifsShown.addEventListener("click", async () => {
  const want = !app.gifsShown;
  app.gifsShown = want;
  drawGifs();
  if (!(await gifCall("/api/party/team/gifs/shown", { shown: want }))) { app.gifsShown = !want; drawGifs(); }
});
// "delete all gifs": asked first, Undo for 10 s (the rows are kept; Undo puts the same GIFs back).
els.gifsRemoveAll.addEventListener("click", () => confirmThen(COPY.confirmRemoveAll, async () => {
  const data = await gifCall("/api/party/team/gifs/remove-all");
  if (data) toast(COPY.removedAll.replace("{n}", String(data.removed ?? 0)), { act: () => gifCall("/api/party/team/gifs/restore", { batch: data.batch }) });
}, { tone: "stop" }));

// ── Event photos: each is cut down on this phone (upright, at most 1600 px and a 640 px thumbnail,
// JPEG, so no camera data or location goes up), then sent as two files in one request.
async function jpegAt(bitmap, max, quality) {
  const size = fitWithin(bitmap.width, bitmap.height, max);
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  canvas.getContext("2d").drawImage(bitmap, 0, 0, size.width, size.height);
  const blob = await new Promise((done) => canvas.toBlob(done, "image/jpeg", quality));
  if (!blob) throw new Error("encode");
  return { blob, ...size };
}
async function photoForm(file) {
  let bitmap;
  try { bitmap = await createImageBitmap(file, { imageOrientation: "from-image" }); } catch { throw new Error(COPY.photosBadFile); }
  try {
    const full = await jpegAt(bitmap, 1600, 0.85);
    const thumb = await jpegAt(bitmap, 640, 0.8);
    const form = new FormData();
    form.append("full", full.blob, "full.jpg");
    form.append("thumb", thumb.blob, "thumb.jpg");
    form.append("width", String(full.width)); form.append("height", String(full.height));
    form.append("thumb_width", String(thumb.width)); form.append("thumb_height", String(thumb.height));
    return form;
  } finally { bitmap.close?.(); }
}
const sayPhotos = (text) => { els.photosMsg.textContent = text; els.photosMsg.hidden = !text; };
function drawPhotos() {
  els.photos.replaceChildren(...app.photos.map((p) => h("li", {},
    h("img", { src: p.thumb_url, alt: "", width: p.thumb_width, height: p.thumb_height, loading: "lazy" }),
    h("button", { type: "button", class: "btn btn-small btn-ghost", text: COPY.photoRemove, onclick: () => removePhoto(p) }))));
  els.photosNone.hidden = app.photos.length > 0;
}
async function removePhoto(p) {
  try {
    app.photos = (await call(`/api/party/team/photos/${p.id}/remove`, { method: "POST", body: {} })).data.photos ?? [];
    drawPhotos();
    toast(COPY.photoRemoved, { act: async () => { app.photos = (await call(`/api/party/team/photos/${p.id}/restore`, { method: "POST", body: {} })).data.photos ?? []; drawPhotos(); } });
  } catch (err) {
    if (signedOut(err)) { signOut(); return; }
    sayPhotos(err?.message || COPY.failed);
  }
}
els.photosAdd.addEventListener("change", async () => {
  const files = [...(els.photosAdd.files ?? [])];
  els.photosAdd.value = "";
  if (!files.length) return;
  let ok = 0;
  const bad = [];
  for (const [i, file] of files.entries()) {
    sayPhotos(COPY.photosAdding.replace("{i}", String(i + 1)).replace("{n}", String(files.length)));
    try {
      const res = await fetch("/api/party/team/photos", { method: "POST", headers: { authorization: `Bearer ${app.token}` }, body: await photoForm(file), credentials: "same-origin" });
      if (res.status === 401) { signOut(); return; }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.message || COPY.failed);
      app.photos = data.photos ?? app.photos;
      drawPhotos();
      ok += 1;
    } catch (err) {
      bad.push(err?.message || COPY.failed);
    }
  }
  sayPhotos(bad.length ? COPY.photosSomeFailed.replace("{ok}", String(ok)).replace("{bad}", String(bad.length)).replace("{why}", bad[0]) : COPY.photosAdded.replace("{n}", String(ok)));
});
async function searchGifs() {
  const q = els.gifSearch.value.trim();
  try {
    const { data } = await api(q.length >= 2 ? `/api/giphy/search?q=${encodeURIComponent(q)}` : "/api/giphy/trending", { timeout: 10000 });
    if (data?.available === false) { els.gifStatus.textContent = COPY.gifsOff; els.gifResults.replaceChildren(); return; }
    els.gifStatus.textContent = data?.limited ? COPY.gifsBusy : "";
    els.gifResults.replaceChildren(...(data?.results ?? []).map((g) => gifTile(g, () => setGif(g, true), COPY.add)));
  } catch (err) {
    els.gifStatus.textContent = err?.message || COPY.gifsBusy;
  }
}
els.gifSearch.addEventListener("input", () => { clearTimeout(app.gifTimer); app.gifTimer = setTimeout(searchGifs, 450); });

// ── The team list, with the invitation (Sequoia, 9 Dec 2026: "they should get an email invitation")
const sayAdd = (text) => { els.addMsg.textContent = text; els.addMsg.hidden = !text; };
function inviteWords(invite, email) {
  if (!invite) return "";
  if (invite.sent) return COPY.inviteSent.replace("{email}", email);
  if (invite.reason === "already_on_team") return COPY.inviteAlready.replace("{email}", email);
  return COPY.inviteNotSent.replace("{email}", email).replace("{why}", COPY.inviteWhy[invite.reason] ?? COPY.inviteWhy.mail_error).replace("{link}", invite.link ?? `${location.origin}/team`);
}
async function memberCall(path, body, email) {
  try {
    const { data } = await call(path, { method: "POST", body });
    drawMembers(data.members ?? []);
    sayAdd(inviteWords(data.invite, email));
    return true;
  } catch (err) {
    if (signedOut(err)) { signOut(); return false; }
    sayAdd(err?.message || COPY.failed);
    return false;
  }
}
function drawMembers(members) {
  els.members.replaceChildren(...members.map((m) => h("li", { class: "member-row" },
    h("span", { class: "log-file", text: m.you ? `${m.email} (${COPY.you})` : m.email }),
    m.invited_at ? h("span", { class: "log-meta", text: COPY.invitedAt.replace("{time}", clockWords(m.invited_at)) }) : null,
    m.you ? null : h("div", { class: "line-actions" },
      h("button", { type: "button", class: "btn btn-small", text: COPY.invite, onclick: () => memberCall(`/api/party/team/members/${m.id}/invite`, {}, m.email) }),
      h("button", { type: "button", class: "btn btn-small btn-ghost", text: COPY.remove, onclick: () => memberCall(`/api/party/team/members/${m.id}/remove`, {}, m.email) })))));
}
els.addForm.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const email = els.add.value.trim().toLowerCase();
  if (!email) { sayAdd(COPY.needEmail); els.add.focus(); return; }
  els.addGo.disabled = true;
  if (await memberCall("/api/party/team/members", { email }, email)) els.add.value = "";
  els.addGo.disabled = false;
});

// ── The voting window: the opening in Eastern time, the close in Pacific time (official rules, section 3)
const when = (iso) => (iso ? formatEndsLine(Date.parse(iso), ZONE) : "");
const whenOpens = (iso) => (iso ? formatEndsLine(Date.parse(iso), OPENS_ZONE) : "");
function setWindow(w) {
  if (!w || typeof w !== "object") return;
  const first = !app.window;
  app.window = w;
  els.windowNow.textContent = COPY.windowNow.replace("{opens}", whenOpens(w.starts_at)).replace("{closes}", when(w.ends_at));
  // The boxes are filled from the server once, and again after a save: never over what someone is typing.
  if (first || !els.windowForm.contains(document.activeElement)) {
    els.windowOpens.value = msToZoneLocal(Date.parse(w.starts_at), OPENS_ZONE);
    els.windowCloses.value = msToZoneLocal(Date.parse(w.ends_at), ZONE);
  }
  els.windowLog.replaceChildren(...(w.changes ?? []).map((c) => h("li", {}, h("span", { class: "log-meta", text: COPY.windowLog.replace("{time}", clockWords(c.at)).replace("{by}", c.by || COPY.someone).replace("{after}", COPY.windowNow.replace("{opens}", whenOpens(c.after.starts_at)).replace("{closes}", when(c.after.ends_at))) }))));
  drawVotingNow();
}
const sayWindow = (text) => { els.windowMsg.textContent = text; els.windowMsg.hidden = !text; };
async function saveWindow(startsMs, endsMs) {
  els.windowSave.disabled = true;
  try {
    const { data } = await call("/api/party/team/window", { method: "POST", body: { starts_at: new Date(startsMs).toISOString(), ends_at: new Date(endsMs).toISOString() } });
    app.window = null;
    setWindow(data);
    sayWindow("");
    toast(COPY.windowSaved);
  } catch (err) {
    if (signedOut(err)) { signOut(); return; }
    sayWindow(err?.message || COPY.failed);
  } finally {
    els.windowSave.disabled = false;
  }
}
function askWindow(startsMs, endsMs) {
  if (!Number.isFinite(startsMs)) { sayWindow(COPY.windowOpens); els.windowOpens.focus(); return; }
  if (!Number.isFinite(endsMs)) { sayWindow(COPY.windowCloses); els.windowCloses.focus(); return; }
  sayWindow("");
  const title = COPY.confirmWindow.replace("{opens}", formatEndsLine(startsMs, OPENS_ZONE)).replace("{closes}", formatEndsLine(endsMs, ZONE));
  confirmThen(title, () => saveWindow(startsMs, endsMs), { tone: endsMs <= Date.now() ? "stop" : "go", note: endsMs <= Date.now() ? COPY.confirmWindowPast : "" });
}
els.windowForm.addEventListener("submit", (ev) => { ev.preventDefault(); askWindow(zoneLocalToMs(els.windowOpens.value, OPENS_ZONE), zoneLocalToMs(els.windowCloses.value, ZONE)); });
els.windowDefault.addEventListener("click", () => { const d = app.window?.default; if (d) askWindow(Date.parse(d.starts_at), Date.parse(d.ends_at)); });

// ── The words (Scooter, 11 Dec 2026): one form per page, one box per line of text, live on Save. Only a
// member who may edit gets the section and its quick link (the server answers 403 to anyone else).
const wordsSection = document.getElementById("tbz-words");
const wordsPath = { join: "/join", vote: "/" };
async function saveWords(words, say) {
  try {
    const { data } = await call("/api/party/team/words", { method: "POST", body: { words } });
    drawWords(data, Object.keys(words));
    toast(COPY.wordsSaved);
  } catch (err) {
    if (signedOut(err)) { signOut(); return; }
    say(err?.message || COPY.failed, err?.extra?.field);
  }
}
// `saved`: the boxes just saved take the server's words; any other box keeps what is being typed in it.
function drawWords({ words, changes }, saved = []) {
  const typed = new Map([...els.wordsForm.querySelectorAll("textarea")].filter((t) => !saved.includes(t.name) && t.value !== t.defaultValue).map((t) => [t.name, t.value]));
  els.wordsForm.replaceChildren(...Object.keys(COPY.wordsPages).map((page) => {
    const mine = words.filter((w) => w.page === page);
    const msg = h("p", { class: "field-error", role: "alert", hidden: true });
    const boxes = new Map();
    const say = (text, key) => {
      msg.textContent = text; msg.hidden = !text;
      for (const b of boxes.values()) b.removeAttribute("aria-invalid");
      const bad = boxes.get(key);
      if (bad) { bad.setAttribute("aria-invalid", "true"); bad.focus(); }
    };
    const fields = mine.map((w) => {
      const id = `tbz-team-word-${w.key.replace(".", "-")}`;
      const box = h("textarea", { id, name: w.key, rows: String(Math.min(9, Math.ceil(w.value.length / 32) + 1)), maxlength: String(w.max) });
      box.defaultValue = w.value;
      if (typed.has(w.key)) box.value = typed.get(w.key);
      boxes.set(w.key, box);
      return h("div", { class: "field" }, h("label", { for: id, text: w.label }), box,
        w.needs.length ? h("p", { class: "switch-note", text: COPY.wordsNeeds.replace("{needs}", w.needs.join(" ")) }) : null,
        w.changed ? h("button", { type: "button", class: "link-btn", text: COPY.wordsBack, onclick: () => saveWords({ [w.key]: null }, say) }) : null);
    });
    const save = h("button", { type: "button", class: "btn btn-small", text: COPY.wordsSave, onclick: async () => {
      const edits = Object.fromEntries([...boxes].filter(([, b]) => b.value !== b.defaultValue).map(([k, b]) => [k, b.value]));
      if (!Object.keys(edits).length) { say(COPY.wordsNothing); return; }
      say("");
      save.disabled = true; save.textContent = COPY.wordsSaving;
      await saveWords(edits, say);
      save.disabled = false; save.textContent = COPY.wordsSave;
    } });
    return h("fieldset", { class: "words-page" }, h("legend", { class: "done-title", text: COPY.wordsPages[page] }), ...fields, msg,
      h("div", { class: "walkup-actions" }, save, h("a", { class: "btn btn-small btn-ghost", href: wordsPath[page], target: "_blank", rel: "noopener", text: COPY.wordsSee })));
  }));
  els.wordsLogTitle.hidden = !changes.length;
  els.wordsLog.replaceChildren(...changes.map((c) => h("li", {},
    h("span", { class: "log-meta", text: COPY.wordsLog.replace("{time}", () => clockWords(c.at)).replace("{by}", () => c.by || COPY.someone).replace("{page}", () => COPY.wordsPages[c.page]).replace("{label}", () => c.label).replace("{before}", () => c.before).replace("{after}", () => c.after) }),
    h("button", { type: "button", class: "link-btn", text: COPY.wordsUndo, onclick: () => saveWords({ [c.key]: c.before }, (text) => toast(text)) }))));
  if (wordsSection.hidden) { wordsSection.hidden = false; drawLinks(true); if (location.hash === "#words") showTab(); }
}
els.wordsForm.addEventListener("submit", (ev) => ev.preventDefault());

// ── The sign-up's extra questions: add, reword, make required or remove; on /join at once.
const sayQuestions = (text) => { els.questionsMsg.textContent = text || ""; els.questionsMsg.hidden = !text; };
async function questionCall(path, body, done) {
  sayQuestions("");
  try {
    const { data } = await call(path, { method: "POST", body });
    drawQuestions(data);
    toast(done);
    return true;
  } catch (err) {
    if (signedOut(err)) { signOut(); return false; }
    sayQuestions(err?.message || COPY.failed);
    return false;
  }
}
function drawQuestions({ questions }) {
  els.questions.replaceChildren(...(questions.length ? questions.map((q) => {
    const id = `tbz-team-question-${q.id}`;
    const box = h("input", { id, type: "text", maxlength: "120", autocomplete: "off" });
    box.value = q.label;
    const must = h("input", { type: "checkbox", id: `${id}-must` });
    must.checked = q.required;
    return h("li", {}, h("div", { class: "field" }, h("label", { class: "sr-only", for: id, text: COPY.questionNew }), box),
      h("div", { class: "check" }, must, h("label", { for: must.id, text: COPY.questionMust })),
      h("div", { class: "walkup-actions" },
        h("button", { type: "button", class: "btn btn-small", text: COPY.questionSave, onclick: () => questionCall(`/api/party/team/questions/${q.id}`, { label: box.value, required: must.checked }, COPY.questionSaved) }),
        h("button", { type: "button", class: "btn btn-small btn-ghost", text: COPY.questionRemove, onclick: () => questionCall(`/api/party/team/questions/${q.id}`, { remove: true }, COPY.questionRemoved) })));
  }) : [h("li", { class: "log-meta", text: COPY.questionsNone })]));
}
els.questionAdd.addEventListener("click", async () => {
  els.questionAdd.disabled = true;
  if (await questionCall("/api/party/team/questions", { label: els.questionNew.value, required: els.questionRequired.checked }, COPY.questionAdded)) { els.questionNew.value = ""; els.questionRequired.checked = false; }
  els.questionAdd.disabled = false;
});

// ── The dashboard: live counts, whether voting is open, quick links and the directory
function drawVotingNow() {
  const w = app.window;
  if (!w) { els.votingNow.textContent = COPY.votingUnknown; return; }
  els.votingNow.textContent = w.closed ? COPY.votingClosedAt.replace("{when}", when(w.ends_at)) : w.open ? COPY.votingOpenUntil.replace("{when}", when(w.ends_at)) : COPY.votingOpensAt.replace("{when}", whenOpens(w.starts_at));
}
const LINKS = [
  ["linkLine", "#line"], ["linkUpload", "/upload"], ["linkSongs", "#songs"], ["linkGallery", "#gallery"], ["linkWindow", "#window"], ["linkDownloads", "#downloads"], ["linkTeam", "#team"],
  ["linkJoin", "/join"], ["linkTrack", "/track"], ["linkVote", "/"], ["linkJoinQr", "/join-qr"], ["linkTrackQr", "/track-qr"], ["linkRules", "/holiday-rules"],
];
// The links that lead to the vote, its window, its rules or its gallery: not on the NYE night.
const CONTEST_LINKS = ["linkGallery", "linkWindow", "linkVote", "linkRules"];
const drawLinks = (editor) => els.links.replaceChildren(...[...(editor ? [["linkWords", "#words"]] : []), ...LINKS].filter(([k]) => app.night !== "nye" || !CONTEST_LINKS.includes(k)).map(([k, href]) => h("li", {}, h("a", { class: "dash-link", href, text: COPY[k], ...(href.startsWith("/") && href !== "/upload" ? { target: "_blank", rel: "noopener" } : {}) }))));
drawLinks(false);
function drawDashboard() {
  const c = dashboardCounts({ sessions: app.sessions, takes: app.takes, songs: app.songs });
  const tile = (n, label, href) => h("li", {}, h("a", { class: "dash-count", href }, h("span", { class: "dash-n", text: String(n) }), h("span", { class: "dash-label", text: label })));
  els.counts.replaceChildren(tile(c.waiting, COPY.countWaiting, "#line"), tile(c.booth, COPY.countBooth, "#line"), tile(c.station, COPY.countStation, "/upload"), tile(c.songsToday, COPY.countSongs, "#songs"), ...(app.night === "nye" ? [] : [tile(c.inVote, COPY.countInVote, "#songs")]));
  if (app.night !== "nye") drawVotingNow();
  drawDirectory();
}
function drawDirectory() {
  if (!app.loaded) return;
  const rows = directory({ guests: app.guests, sessions: app.sessions, songs: app.songs }, els.dirFind.value);
  els.dirNote.textContent = !app.guests.length ? COPY.dirEmpty : !rows.length ? COPY.dirNone : COPY.dirCount.replace("{n}", String(app.guests.length));
  els.dir.replaceChildren(...rows.slice(0, 100).map((g) => h("li", { class: "dir-row" },
    h("span", { class: "log-file", text: g.name }),
    h("span", { class: "log-meta" }, h("a", { href: `tel:${g.phone}`, text: g.phone }), " · ", h("a", { href: `mailto:${g.email}`, text: g.email })),
    h("span", { class: "log-meta", text: [g.status ? COPY.dirWhere[g.status] : null, g.codes.length ? COPY.dirSongs.replace("{codes}", g.codes.join(", ")) : COPY.dirNoSong, flagWords(COPY, g.flags) || null].filter(Boolean).join(" · ") }))));
}
els.dirFind.addEventListener("input", drawDirectory);

// ── Tabs: Dashboard, Line, Songs, Gallery, More (the window, downloads and the team). The #hash picks one.
function showTab() {
  let { tab, section } = tabFromHash(location.hash);
  if (app.night === "nye" && (tab === "gallery" || section === "window")) { tab = "dashboard"; section = null; }
  app.tab = tab;
  for (const el of els.board.querySelectorAll(".team-tab")) el.hidden = el.dataset.tab !== tab;
  for (const t of TEAM_TABS) els[`tab${t[0].toUpperCase()}${t.slice(1)}`].setAttribute("aria-current", t === tab ? "page" : "false");
  if (section) document.getElementById(`tbz-${section}`)?.scrollIntoView({ block: "start" });
  draw();
}
addEventListener("hashchange", showTab);

// ── Open the board
async function openBoard() {
  view("board");
  els.who.textContent = COPY.signedInAs.replace("{email}", app.me);
  els.lineNote.textContent = COPY.loading;
  els.lineNote.hidden = false;
  els.votingNow.textContent = COPY.votingUnknown;
  showTab();
  poll();
  call("/api/party/team/members").then(({ data }) => drawMembers(data.members)).catch(() => {});
  call("/api/party/team/words").then(({ data }) => drawWords(data)).catch(() => {});
  call("/api/party/team/questions").then(({ data }) => drawQuestions(data)).catch(() => {});
  if (app.night === "nye") return; // the gallery is on the December 13 voting page
  call("/api/party/team/gifs").then(({ data }) => takeGifs(data)).catch(() => {});
  call("/api/party/team/photos").then(({ data }) => { app.photos = data.photos ?? []; drawPhotos(); }).catch(() => {});
  searchGifs();
}

// With the party off, the team still signs in, for booth uploads (10 Dec 2026); the dashboard stays the party's.
function showSignedOff() {
  view("off");
  els.offSigned.textContent = COPY.offSignedIn.replace("{email}", app.me);
  els.offUploadLink.textContent = COPY.offUpload;
  els.offSigned.hidden = false;
  els.offUpload.hidden = false;
}

// The NYE night: its own words, and nothing about a contest.
function dressNight() {
  if (app.night !== "nye") return;
  Object.assign(COPY, NYE_COPY);
  sayWords();
  els.votingNow.hidden = true;
  els.tabGallery.hidden = true;
  document.getElementById("tbz-window").hidden = true;
  drawLinks(false);
}

view("loading");
app.night = await festive();
app.partyOn = Boolean(app.night);
dressNight();
if (!app.partyOn) {
  const kept = saved();
  if (kept) { app.token = kept.token; app.me = kept.email ?? ""; showSignedOff(); } else { els.signinIntro.textContent = COPY.offSignIn; view("signin"); }
} else {
  const kept = saved();
  if (kept) { app.token = kept.token; app.me = kept.email ?? ""; openBoard(); } else { view("signin"); }
}
