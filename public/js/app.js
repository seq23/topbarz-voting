// The voting page. Reads /api/state every few seconds, draws the tracks, and sends likes,
// comments and shares. The API it calls is described in RUNBOOK.md.
import { api, forgetVoter, keepOwn, loadOwn, loadVoter, OWN_KEY, ownCounts, saveVoter, VOTER_KEY } from "./api.js";
import { createThread } from "./comments.js";
import { $, h, icon, reducedMotion } from "./dom.js";
import { festive } from "./festive.js";
import { HOLIDAY, notOpenWords } from "./party-copy.js";
import { createGallery } from "./gallery.js";
import { createGate } from "./gate.js";
import {
  byLine as byWords, canReorder, countdownSpoken, detectPlatform, displayOrder, giveShuffleKeys, orderLine, formatCountdown, formatCount, formatEndsLine, holdFrom,
  LIKE_WAIT_MS, likeInitial, likeReduce, likeRequest, likeView, nextPollDelay, plural,
  CONFIRM_HELD_LINE, rulesEndLine, searchLine, songMatches, songWords, safeMediaUrl, serverNow, serverTimeOf, shareMessage, showConfirm, slugFromHash, smsHref, syncClock, trackLink, voterRecord, voterTokenLive,
} from "./logic.js";
import { announcePlay, createControls, createPlayer } from "./player.js";

const els = {
  status: $("tbz-status"),
  vote: $("tbz-vote"),
  windowWord: $("tbz-window-word"),
  ends: $("tbz-ends"),
  countdownRow: $("tbz-countdown-row"),
  countdown: $("tbz-countdown"),
  countdownSpoken: $("tbz-countdown-spoken"),
  closedHero: $("tbz-closed-hero"),
  ruleEnds: $("tbz-rule-ends"),
  tracks: $("tbz-tracks"),
  tracksTitle: $("tbz-tracks-title"),
  list: $("tbz-list"),
  loading: $("tbz-loading"),
  loadError: $("tbz-load-error"),
  loadErrorText: $("tbz-load-error-text"),
  loadRetry: $("tbz-load-retry"),
  empty: $("tbz-empty"),
  closedNote: $("tbz-closed-note"),
  notOpenNote: $("tbz-notopen-note"),
  offNote: $("tbz-off-note"),
  linkNote: $("tbz-link-note"),
  who: $("tbz-who"),
  whoName: $("tbz-who-name"),
  whoForget: $("tbz-who-forget"),
  confirm: $("tbz-confirm"),
  confirmGo: $("tbz-confirm-go"),
  confirmText: $("tbz-confirm-text"),
  search: $("tbz-search"),
  searchInput: $("tbz-search-input"),
  searchClear: $("tbz-search-clear"),
  searchLine: $("tbz-search-line"),
  order: $("tbz-order"),
  orderShuffled: $("tbz-order-shuffled"),
  orderTop: $("tbz-order-top"),
  orderLine: $("tbz-order-line"),
};

// The parts switched on for this page (functions/_lib/parts.js writes them on <html>).
const parts = new Set((document.documentElement.dataset.parts ?? "").split(/\s+/).filter(Boolean));

const CONFIRM_WORDS = { text: els.confirmText.textContent, button: els.confirmGo.textContent };

const app = {
  loaded: false, // a /api/state has been drawn
  failures: 0, // polls failed in a row
  clock: null, // the server's clock (logic.js, syncClock)
  endMs: NaN,
  serverClosed: false,
  notOpen: false, // the server says voting has not started yet (state.open === false and not closed)
  closedHold: 0, // server time before which a cached "open" is not believed (after a 403 voting_closed)
  closed: false,
  gateOn: true,
  codesOn: false,
  resumed: false,
  giphyOn: false,
  voter: loadVoter(), // { token, first_name } | null
  meLoaded: false,
  held: false, // their likes wait for the code outside the party too
  meLoading: false,
  // Whether the signed-in voter has entered their code (/api/me `confirmed`; null: not known yet).
  confirmed: null,
  liked: new Set(),
  cards: new Map(), // slug → card
  linkApplied: null,
  platform: detectPlatform(navigator),
  order: null, // slugs as shown (this visit's shuffle), held while the page is being touched
  orderMode: "shuffled", // "top" only while the visitor has tapped Top Voted; memory only, so every visit starts shuffled
  shuffle: new Map(), // each song's random place for this visit; never stored, so every visit is new
  lastInput: null, // mono() of the last touch, scroll or key
};

const mono = () => performance.now();
const now = () => serverNow(app.clock, mono());
const scrollBehavior = () => (reducedMotion() ? "auto" : "smooth");

// ── The line at the bottom of the screen: offline, slow, back
let statusTimer = null;
function setStatus(kind) {
  clearTimeout(statusTimer);
  const text = {
    offline: "You are offline. Likes and comments will work again when your signal is back.",
    slow: "Connection is slow. Counts may be behind. Trying again…",
    back: "Back online.",
    out: "Signed out on this device. Your votes still count.",
    late: "Voting closed before that went through, so it was not counted.",
  }[kind] || "";
  els.status.textContent = text;
  els.status.dataset.kind = kind || "";
  els.status.hidden = !text;
  if (kind === "back" || kind === "out") statusTimer = setTimeout(() => setStatus(null), 3000);
  if (kind === "late") statusTimer = setTimeout(() => setStatus(null), 7000);
}

// ── The player
const player = createPlayer((slug, audio) => {
  const card = app.cards.get(slug);
  if (!card) return;
  card.audio = audio;
  card.renderAudio();
}, { onStart: (t) => announcePlay(t.slug) }); // a song's link name is public: it is in every share link

// ── The voter
function renderWho() {
  els.who.hidden = !app.voter;
  els.whoName.textContent = app.voter?.first_name || "a saved voter";
  renderConfirm();
}

// A voter whose likes wait for their 6-digit code (the server says which: /api/me `confirmed`, or a
// gate answer that let them in without one) is asked to confirm; their earlier likes are kept and
// count the moment they do.
function renderConfirm() {
  const show = showConfirm({ holiday: app.holiday, held: app.held, signedIn: Boolean(app.voter), meLoaded: app.meLoaded, confirmed: app.confirmed, codesOn: app.codesOn, closed: app.closed });
  if (!show) els.confirmText.textContent = CONFIRM_WORDS.text;
  els.confirm.hidden = !show;
}

function setLiked(slugs) {
  app.liked = new Set(Array.isArray(slugs) ? slugs : []);
  for (const card of app.cards.values()) {
    card.like = likeReduce(card.like, { type: "me", liked: app.liked.has(card.slug) });
    card.renderLike();
  }
}

function signOut() {
  forgetVoter();
  app.voter = null;
  app.meLoaded = false;
  app.confirmed = null;
  app.held = false;
  app.liked = new Set();
  for (const card of app.cards.values()) {
    card.like = { ...likeInitial(card.like.serverCount, false), holdUntil: card.like.holdUntil };
    card.renderLike();
  }
  renderWho();
}

async function loadMe() {
  const voter = app.voter;
  if (!voter || app.meLoading) return;
  app.meLoading = true;
  try {
    const { data } = await api("/api/me", { token: voter.token });
    if (app.voter !== voter) return;
    app.meLoaded = true;
    app.confirmed = data.confirmed !== false;
    app.held = data.held === true;
    const first = data.voter?.first_name;
    if (typeof first === "string" && first && first !== voter.first_name) {
      app.voter = { token: voter.token, first_name: first.slice(0, 30) };
      saveVoter(app.voter);
    }
    setLiked(data.liked);
    renderWho();
  } catch (err) {
    if (err.status === 401 && app.voter === voter) signOut();
    // anything else: tried again after the next good poll
  } finally {
    app.meLoading = false;
  }
}

function onVoter(response) {
  const rec = voterRecord(response);
  if (!rec) return;
  app.voter = rec;
  app.meLoaded = true;
  // A gate answer says how the voter got in: by their code, or let in without one.
  if (response.verification === "verified") app.confirmed = true;
  else if (response.verification === "skipped") app.confirmed = false;
  if (response.verification) app.held = response.verification === "skipped";
  saveVoter(rec);
  setLiked(response.liked);
  renderWho();
}

// ── What this device just changed
// The server's own answer to this voter's like or comment is kept for a minute (api.js, keepOwn;
// logic.js, rememberOwn), so a refresh or a second tab inside the server's few seconds of cache
// shows the count the voter just saw, never the one from before it.
// A card takes the remembered counts while the state it was drawn from is older than they are.
function applyOwn(card, generatedAt, stored = loadOwn()) {
  const own = ownCounts(stored, card.slug, generatedAt);
  if (!own) return;
  if (own.likes !== null && !card.like.inflight) card.like = { ...card.like, serverCount: own.likes, holdUntil: Math.max(card.like.holdUntil, own.until) };
  if (own.comments !== null) { card.commentCount = own.comments; card.commentsHold = Math.max(card.commentsHold, own.until); }
}

// ── Likes
// A quick heart floats up from the button and fades, once, when a vote counts. Decoration only: no
// text, hidden from screen readers, removed when its animation ends, and gone for reduced motion.
function floatHeart(btn) {
  if (!btn || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  const span = h("span", { class: "heart-float", "aria-hidden": "true" }, icon("heart"));
  span.addEventListener("animationend", () => span.remove(), { once: true });
  setTimeout(() => span.remove(), 1500);
  btn.append(span);
}

// One request per track at a time. Taps while it is on the wire only change what is wanted; when
// the answer lands, a newer wish goes out. So rapid taps cannot double-vote or stick the button.
async function pumpLike(card) {
  const req = likeRequest(card.like);
  const voter = app.voter;
  if (!req) return { ok: true };
  if (!voter) {
    card.like = likeReduce(card.like, { type: "failed", message: "" });
    card.renderLike();
    return { ok: false };
  }
  card.like = likeReduce(card.like, { type: "sent" });
  card.renderLike();
  try {
    const { data, date } = await api("/api/likes", { method: "POST", token: voter.token, body: { track: card.slug, liked: req.liked } });
    const liked = data.liked === true;
    const newVote = liked && !card.like.serverLiked && app.confirmed !== false; // counts now: not a vote waiting on its code
    card.like = likeReduce(card.like, { type: "confirmed", liked, likes: data.likes, holdUntil: holdFrom(date, now()) });
    if (liked) app.liked.add(card.slug); else app.liked.delete(card.slug);
    keepOwn(card.slug, { likes: card.like.serverCount }, card.like.holdUntil);
    card.renderLike();
    if (newVote) floatHeart(card.likeBtn);
    return pumpLike(card);
  } catch (err) {
    card.like = likeReduce(card.like, { type: "failed", message: err.message });
    card.renderLike();
    if (err.status === 401) {
      signOut();
      card.say("Your saved sign-in stopped working. Confirm your details, then tap the heart again.", "error");
      gate.open(null, card.likeBtn, "Your saved sign-in stopped working. Enter your details again, then tap the heart to vote.");
    } else if (err.code === "voting_closed") {
      votingClosedByServer();
    } else if (err.code === "unknown_track") {
      card.say("This track is no longer in the vote.", "error");
      poll();
    } else {
      card.say(`Like not saved. ${err.message}`, "error");
      app.meLoaded = false; // the request may have landed: re-read the voter's likes after the next poll
    }
    return { ok: false };
  }
}

function tapLike(card) {
  if (app.closed || app.notOpen || !app.gateOn) return;
  if (!app.voter) { gate.open(null, card.likeBtn, "Sign in, then tap the heart again to vote."); return; } // the tap that opens it is not counted or kept
  card.say("");
  card.like = likeReduce(card.like, { type: "tap" });
  card.renderLike();
  pumpLike(card);
}

// ── Share
function closeShare(card) {
  card.sharePanel.hidden = true;
  card.shareBtn.setAttribute("aria-expanded", "false");
}

async function copyLink(card) {
  const link = card.shareLink.value;
  card.copyBtn.disabled = true;
  card.copyText.textContent = "Copying…";
  let ok = false;
  try {
    await navigator.clipboard.writeText(link);
    ok = true;
  } catch {
    try { card.shareLink.focus(); card.shareLink.select(); ok = document.execCommand("copy"); } catch {}
  }
  card.copyBtn.disabled = false;
  clearTimeout(card.copyTimer);
  if (ok) {
    card.copyBtn.dataset.state = "done";
    card.copyText.textContent = "Link copied";
    card.shareNote.textContent = "Link copied. Paste it into a text or a DM.";
    card.copyTimer = setTimeout(() => { card.copyBtn.dataset.state = ""; card.copyText.textContent = "Copy link"; }, 2500);
  } else {
    card.copyBtn.dataset.state = "";
    card.copyText.textContent = "Try again";
    card.shareLink.focus();
    card.shareLink.select();
    card.shareNote.textContent = "Copy did not work. The link is selected: copy it from here.";
  }
}

function openShare(card) {
  const link = trackLink(location.origin, card.slug, location.pathname);
  const href = smsHref(app.platform, shareMessage(card.track.label, link));
  card.shareLink.value = link;
  card.sharePanel.hidden = false;
  card.shareBtn.setAttribute("aria-expanded", "true");
  card.copyBtn.dataset.state = "";
  card.copyText.textContent = "Copy link";
  if (href) {
    // A phone: open the text composer with the message written.
    card.smsBtn.href = href;
    card.smsBtn.hidden = false;
    card.shareNote.textContent = "Opening your messages…";
    try { location.href = href; } catch {}
    setTimeout(() => {
      if (!card.sharePanel.hidden && card.copyBtn.dataset.state !== "done") card.shareNote.textContent = "Your text is ready to send. If Messages did not open, tap Open Messages, or copy the link.";
    }, 1500);
  } else {
    // A desktop: copy the link.
    card.smsBtn.hidden = true;
    copyLink(card);
  }
}

// Share needs no sign-in and no code (Scooter, 15 Dec 2026): a song's link is public, so a
// signed-out visitor gets it at once. The sign-in code stays for voting and for posting a comment
// (typing a comment still needs nothing until Post).
function tapShare(card) {
  if (app.closed || !app.gateOn) return;
  if (!card.sharePanel.hidden) { closeShare(card); return; }
  openShare(card);
}

// ── The gate
const gate = createGate({
  onVoter,
  codesOn: () => app.codesOn,
  voterToken: () => app.voter?.token ?? null,
  onConfirmed() { app.confirmed = true; renderConfirm(); },
  openerFor(action) {
    const card = app.cards.get(action?.slug);
    return action?.type === "share" ? card?.shareBtn : card?.likeBtn;
  },
  heldLine(action) {
    if (!action) return app.confirmed === false ? CONFIRM_HELD_LINE : "Then your likes and comments are one tap.";
    const label = app.cards.get(action?.slug)?.track.label;
    if (!label) return "Then your likes and comments are one tap.";
    if (action.type === "like") return `Your like for ${label} counts the moment you finish.`;
    if (action.type === "comment") return `Your comment for ${label} posts the moment you finish.`;
    if (action.type === "reaction") return "Your reaction goes up the moment you finish.";
    return `Then you can share the track by ${label}.`;
  },
  async runHeld(action) {
    const card = app.cards.get(action.slug);
    if (!card) return { ok: true, done: "You’re in" };
    if (app.closed) { setStatus("late"); return { ok: false }; } // nothing is dropped in silence
    if (action.type === "like") {
      card.say("");
      card.like = likeReduce(card.like, { type: "want", liked: action.liked !== false });
      card.renderLike();
      const result = await pumpLike(card);
      return result.ok ? { ok: true, done: app.held ? "Like saved" : "Vote counted" } : { ok: false };
    }
    if (action.type === "comment") {
      const result = await card.thread.post(action.payload);
      return result.ok ? { ok: true, done: "Comment posted" } : { ok: false };
    }
    if (action.type === "reaction") {
      const result = await card.thread.toggleReaction(action.comment, action.reaction, action.on !== false);
      return result.ok ? { ok: true, done: "Reaction added" } : { ok: false };
    }
    return { ok: true, done: "You’re in", after: () => openShare(card) };
  },
});

// What a thread needs from the page.
const threadContext = {
  api,
  token: () => app.voter?.token || null,
  giphyOn: () => app.giphyOn,
  now,
  requestGate: (action, opener, note) => gate.open(action, opener, note),
  onCount(slug, count, holdUntil) {
    const card = app.cards.get(slug);
    if (!card) return;
    card.commentCount = count;
    card.commentsHold = Math.max(card.commentsHold, holdUntil);
    keepOwn(slug, { comments: count }, holdUntil);
    card.renderCounts();
  },
  onClosed: () => votingClosedByServer(),
  onAuthLost: () => signOut(),
  reactionsOn: () => parts.has("reactions") && app.gateOn,
  notOpen: () => app.notOpen,
};

// ── A track card
function createCard(track) {
  const slug = track.slug;
  const card = {
    slug, track,
    like: likeInitial(track.likes, app.liked.has(slug)),
    commentCount: Number(track.comments) || 0,
    commentsHold: 0,
    audio: { status: "idle", slow: false, time: 0, duration: (Number(track.duration_ms) || 0) / 1000 },
    copyTimer: null,
  };
  const by = () => `the track by ${card.track.label}`;
  const byLine = (t) => byWords(HOLIDAY.home.byLine, t);

  const title = h("h3", { class: "track-label", text: track.label });
  // Who made it (the party: Scooter, 20 Nov 2026, "Add their names next to the song"). Hidden when
  // the song has no names, or when its name already is their names (no title was set).
  const madeBy = h("p", { class: "track-by" });
  const renderBy = (t) => { const text = byLine(t); madeBy.textContent = text; madeBy.hidden = !text; };
  renderBy(track);
  const tag = h("span", { class: "linked-tag", hidden: true, text: "Shared with you" });
  // Play, the bar, the clock and the line under them (player.js, shared with the select page).
  const audioTrack = () => ({ slug, url: safeMediaUrl(card.track.audio_url), hint: card.audio.duration, title: card.track.label });
  const controls = createControls(player, { slug, what: by, source: audioTrack, words: { none: "This track has no audio yet.", failed: "This track did not load. Tap play to try again." } });

  const likeCount = h("span", { class: "n" });
  const likeBtn = h("button", { type: "button", class: "chip like", "aria-pressed": "false" }, icon("heart"), h("span", { class: "spinner", "aria-hidden": "true" }), likeCount);
  const talkCount = h("span", { class: "n" });
  const talkBtn = h("button", { type: "button", class: "chip talk", "aria-expanded": "false" }, icon("comment"), talkCount);
  const shareBtn = h("button", { type: "button", class: "chip share", "aria-expanded": "false" }, icon("share"), h("span", { text: "SHARE" }));
  const msg = h("p", { class: "track-msg", role: "status" });

  const shareNote = h("p", { class: "share-note", role: "status" });
  const shareLink = h("input", { type: "text", class: "share-link", readonly: true });
  const smsBtn = h("a", { class: "btn btn-small", hidden: true, text: "Open Messages" });
  const copyText = h("span", { text: "Copy link" });
  const copyBtn = h("button", { type: "button", class: "btn btn-small btn-ghost copy" }, icon("check"), copyText);
  const shareClose = h("button", { type: "button", class: "panel-close", "aria-label": "Close share" }, icon("close"));
  const sharePanel = h("div", { class: "share-panel", hidden: true }, shareClose, shareNote, shareLink, h("div", { class: "share-actions" }, smsBtn, copyBtn));

  const thread = createThread(slug, track.label, threadContext);
  talkBtn.setAttribute("aria-controls", thread.id);

  const el = h("article", { class: "track", id: `tbz-track-${slug}`, "data-audio": "idle" },
    h("div", { class: "track-top" }, controls.playBtn,
      h("div", { class: "track-main" },
        h("div", { class: "track-title" }, title, tag),
        madeBy,
        controls.scrubRow,
        controls.note)),
    h("div", { class: "actions" }, likeBtn, talkBtn, shareBtn),
    msg, sharePanel, thread.el);

  Object.assign(card, { el, likeBtn, shareBtn, sharePanel, shareNote, shareLink, smsBtn, copyBtn, copyText, thread, tag });

  card.renderAudio = () => controls.render(el, card.audio);

  // Like, comments, share
  let msgTimer = null;
  card.say = (text, kind = "") => {
    clearTimeout(msgTimer);
    msg.textContent = text || "";
    msg.dataset.kind = kind;
    if (text) msgTimer = setTimeout(() => { msg.textContent = ""; }, 9000);
  };

  // Waiting is shown, not hidden: a like still on the wire after LIKE_WAIT_MS turns its heart
  // into a spinner (and says so to a screen reader) until the server has answered.
  let waitTimer = null;
  const showWaiting = (on) => {
    likeBtn.classList.toggle("is-waiting", on);
    if (on) likeBtn.setAttribute("aria-busy", "true"); else likeBtn.removeAttribute("aria-busy");
  };
  card.renderLike = () => {
    const view = likeView(card.like);
    const off = app.closed || app.notOpen || !app.gateOn;
    likeBtn.setAttribute("aria-pressed", String(view.liked));
    likeBtn.classList.toggle("is-busy", card.like.inflight);
    if (card.like.inflight && waitTimer === null) waitTimer = setTimeout(() => showWaiting(card.like.inflight), LIKE_WAIT_MS);
    if (!card.like.inflight) { clearTimeout(waitTimer); waitTimer = null; showWaiting(false); }
    likeBtn.disabled = off;
    likeCount.textContent = formatCount(view.count);
    likeBtn.setAttribute("aria-label", `${app.closed ? "Voting closed. " : ""}Like ${by()}. ${plural(view.count, "like")}${view.liked ? ". You like it" : ""}${card.like.inflight ? ". Saving" : ""}`);
  };

  card.renderCounts = () => {
    const off = app.closed || !app.gateOn;
    talkCount.textContent = formatCount(card.commentCount);
    talkBtn.setAttribute("aria-label", `${plural(card.commentCount, "comment")} on ${by()}. ${thread.isOpen() ? "Hide" : "Show"} comments`);
    shareBtn.disabled = off;
    shareBtn.setAttribute("aria-label", `${app.closed ? "Voting closed. " : ""}Share ${by()}`);
    shareLink.setAttribute("aria-label", `Link to ${by()}`);
    if (off) closeShare(card);
  };

  likeBtn.addEventListener("click", () => tapLike(card));
  shareBtn.addEventListener("click", () => tapShare(card));
  copyBtn.addEventListener("click", () => copyLink(card));
  shareClose.addEventListener("click", () => { closeShare(card); shareBtn.focus(); });
  shareLink.addEventListener("focus", () => shareLink.select());
  talkBtn.addEventListener("click", () => {
    const open = thread.toggle();
    talkBtn.setAttribute("aria-expanded", String(open));
    card.renderCounts();
  });

  // New numbers from /api/state. `generatedAt` is the server time that answer was built.
  card.update = (next, generatedAt, stored) => {
    card.track = next;
    if (title.textContent !== next.label) title.textContent = next.label;
    renderBy(next);
    if (!player.isCurrent(slug)) card.audio.duration = (Number(next.duration_ms) || 0) / 1000;
    applyOwn(card, generatedAt, stored);
    card.like = likeReduce(card.like, { type: "poll", likes: next.likes, generatedAt });
    const fresh = generatedAt >= card.commentsHold;
    if (fresh) card.commentCount = Number(next.comments) || 0;
    card.renderAudio();
    card.renderLike();
    card.renderCounts();
    thread.sync(fresh ? card.commentCount : NaN, app.closed);
  };

  card.renderAudio();
  card.renderLike();
  card.renderCounts();
  return card;
}

function renderTracks(tracks, generatedAt) {
  app.lastTracks = tracks;
  app.lastGeneratedAt = generatedAt;
  const seen = new Set();
  const stored = loadOwn(); // read once per state, not once per card
  // This visit's shuffle; the order on screen is kept while the page is being touched.
  const wanted = displayOrder(tracks, giveShuffleKeys(tracks, app.shuffle), parts.has("top-voted") ? app.orderMode : "shuffled");
  let order = wanted.map((t) => t?.slug);
  if (app.order !== null && !app.forceOrder && !canReorder(app.lastInput, mono())) {
    const offered = new Set(order);
    order = app.order.filter((slug) => offered.has(slug)).concat(order.filter((slug) => !app.order.includes(slug)));
  }
  app.forceOrder = false;
  const rank = new Map(order.map((slug, i) => [slug, i]));
  const ordered = wanted.filter((t) => rank.has(t?.slug)).sort((a, b) => rank.get(a.slug) - rank.get(b.slug));
  ordered.forEach((track, i) => {
    if (typeof track?.slug !== "string" || seen.has(track.slug)) return;
    seen.add(track.slug);
    let card = app.cards.get(track.slug);
    if (!card) { card = createCard(track); app.cards.set(track.slug, card); }
    card.update(track, generatedAt, stored);
    if (els.list.children[i] !== card.el) els.list.insertBefore(card.el, els.list.children[i] || null);
  });
  app.order = ordered.map((t) => t.slug).filter((slug) => seen.has(slug));
  for (const [slug, card] of app.cards) {
    if (seen.has(slug)) continue;
    player.drop(slug);
    card.el.remove();
    app.cards.delete(slug);
  }
  const none = app.cards.size === 0;
  els.loading.hidden = true;
  els.loadError.hidden = true;
  els.list.removeAttribute("aria-busy");
  els.empty.hidden = !none;
  els.vote.hidden = none;
  applySearch();
  renderOrder();
}

// ── Top Voted (the `top-voted` part). Shuffled stays the default; the button only changes the order of the
// cards on this screen, from the like totals the server already sent. Nothing is saved or sent, and a vote
// counts exactly as before. A tap reorders at once (the visitor asked); live polls while Top Voted is on
// still wait until the page is still.
function renderOrder() {
  const on = parts.has("top-voted") && app.cards.size > 1;
  els.order.hidden = !on;
  els.orderShuffled.setAttribute("aria-pressed", String(app.orderMode === "shuffled"));
  els.orderTop.setAttribute("aria-pressed", String(app.orderMode === "top"));
  els.orderLine.textContent = on ? orderLine(app.orderMode) : "";
}
function setOrder(mode) {
  if (app.orderMode === mode) return;
  app.orderMode = mode;
  app.forceOrder = true;
  if (app.lastTracks) renderTracks(app.lastTracks, app.lastGeneratedAt);
  else renderOrder();
}
els.orderShuffled.addEventListener("click", () => setOrder("shuffled"));
els.orderTop.addEventListener("click", () => setOrder("top"));

// ── Find a song by name (the `search` part). Only hides cards on this screen: every song keeps its
// hearts, comments, count, order and audio, and a song playing while hidden keeps playing. What is typed
// is never sent anywhere and never goes into the address.
function applySearch() {
  const on = parts.has("search") && app.cards.size > 0;
  els.search.hidden = !on;
  const query = on ? els.searchInput.value : "";
  let shown = 0;
  for (const card of app.cards.values()) {
    const match = songMatches(query, songWords(card.track));
    card.el.hidden = !match;
    if (match) shown += 1;
  }
  const line = searchLine(query, shown, app.cards.size);
  els.searchLine.textContent = line ?? "";
  els.searchClear.hidden = !els.searchInput.value;
}
function clearSearch() {
  if (!els.searchInput.value) return;
  els.searchInput.value = "";
  applySearch();
}
els.searchInput.addEventListener("input", applySearch);
els.searchInput.addEventListener("keydown", (ev) => {
  if (ev.key === "Enter") { ev.preventDefault(); els.searchInput.blur(); }
  if (ev.key === "Escape") clearSearch();
});
els.searchClear.addEventListener("click", () => { clearSearch(); els.searchInput.focus(); });

// ── Deep links: /#<slug> scrolls to that card and marks it
function applyDeepLink() {
  const slug = slugFromHash(location.hash);
  for (const card of app.cards.values()) {
    const linked = card.slug === slug;
    card.el.classList.toggle("is-linked", linked);
    card.tag.hidden = !linked;
  }
  const card = slug ? app.cards.get(slug) : null;
  if (card && card.el.hidden && app.linkApplied !== slug) clearSearch();
  els.linkNote.hidden = !(slug && app.loaded && !card && app.cards.size > 0);
  if (!card || app.linkApplied === slug) return;
  app.linkApplied = slug;
  requestAnimationFrame(() => card.el.scrollIntoView({ behavior: scrollBehavior(), block: "start" }));
}

// ── The voting window
function setClosed(closed) {
  app.closed = closed;
  document.body.dataset.voting = closed ? "closed" : "open";
  els.windowWord.textContent = closed ? "Voting ended" : "Voting ends";
  els.countdownRow.hidden = closed || app.noEnd;
  els.closedHero.hidden = !closed;
  els.closedNote.hidden = !closed;
  els.vote.textContent = closed ? "LISTEN" : "VOTE";
  renderRuleEnds();
  for (const card of app.cards.values()) {
    card.renderLike();
    card.renderCounts();
    card.thread.sync(NaN, closed);
  }
}

// The rules' last line follows the window: it never promises an end that has passed.
const endsWords = () => formatEndsLine(app.endMs, app.holiday ? HOLIDAY.dates.closesZone : undefined);
function renderRuleEnds() {
  if (Number.isFinite(app.endMs)) els.ruleEnds.textContent = rulesEndLine(app.closed, endsWords());
}
// No end set (/api/state answers voting_ends_at null): no "Voting ends" line, no countdown, no end in
// the rules. The holiday party has one (Scooter, 19 Nov 2026: Friday, November 27 at 11:59 PM ET).
function renderNoEnd() {
  els.ends.closest(".window").hidden = app.noEnd;
  els.ruleEnds.hidden = app.noEnd;
  els.countdownRow.hidden = app.noEnd || app.closed;
}

let spokenMinute = null;
function renderWindow() {
  const t = now();
  if (t === null || !Number.isFinite(app.endMs)) return;
  const left = app.endMs - t;
  const closed = app.serverClosed || left <= 0;
  if (closed !== app.closed) {
    setClosed(closed);
    if (closed && !app.serverClosed) poll(); // the countdown ran out: confirm with the server
  }
  if (closed) return;
  els.countdown.textContent = formatCountdown(left);
  const minute = Math.ceil(left / 60000);
  if (minute !== spokenMinute) { spokenMinute = minute; els.countdownSpoken.textContent = countdownSpoken(left); }
}

// A like or comment was refused with 403 voting_closed: the server's word is final.
function votingClosedByServer() {
  app.serverClosed = true;
  app.closedHold = (now() ?? 0) + 6000;
  renderWindow();
  if (!app.closed) setClosed(true);
}

// ── /api/state
const gallery = createGallery();
festive().then((on) => { if (on) gallery.rename(HOLIDAY.home.photoAlt); });

function applyState(state, generatedAt) {
  app.loaded = true;
  app.endMs = state.voting_ends_at === null ? NaN : Date.parse(state.voting_ends_at);
  app.noEnd = state.voting_ends_at === null;
  app.holiday = state.holiday?.on === true;
  app.serverClosed = state.closed === true || generatedAt < app.closedHold;
  app.gateOn = state.gate?.available !== false;
  app.giphyOn = state.giphy?.available === true;
  app.codesOn = state.verification?.available === true;
  renderConfirm();
  if (Number.isFinite(app.endMs)) els.ends.textContent = endsWords();
  renderRuleEnds();
  renderNoEnd();
  els.offNote.hidden = app.gateOn;
  const notOpen = state.open === false && state.closed !== true;
  // While the party is on, the note says when voting opens, from the window the team set.
  if (app.holiday && notOpen) els.notOpenNote.textContent = notOpenWords(formatEndsLine(Date.parse(state.voting_starts_at), HOLIDAY.dates.opensZone), { listen: true });
  els.notOpenNote.hidden = !notOpen;
  if (notOpen !== app.notOpen) {
    app.notOpen = notOpen;
    for (const card of app.cards.values()) { card.renderLike(); card.renderCounts(); }
  }
  gallery.update(state.photos, state.gifs);
  renderTracks(Array.isArray(state.tracks) ? state.tracks : [], generatedAt);
  renderWindow();
  applyDeepLink();
  // A voter who reloaded part-way through the code step goes straight back to it (once).
  if (!app.resumed) {
    app.resumed = true;
    if (!app.voter && app.gateOn && !app.closed) gate.resume();
  }
}

let pollTimer = null;
let polling = false;
let slowLoadTimer = null;

function schedule() {
  clearTimeout(pollTimer);
  if (document.hidden) return; // a hidden tab does not poll; it catches up when it is shown
  pollTimer = setTimeout(poll, nextPollDelay(app.failures));
}

async function poll() {
  if (polling) return;
  polling = true;
  clearTimeout(pollTimer);
  try {
    const { data, date } = await api("/api/state", { timeout: 10000 });
    const generatedAt = Date.parse(data.now);
    app.clock = syncClock(app.clock, serverTimeOf(data.now, date), mono());
    const wasFailing = app.failures > 0;
    app.failures = 0;
    clearTimeout(slowLoadTimer);
    applyState(data, Number.isFinite(generatedAt) ? generatedAt : now() ?? 0);
    if (wasFailing) setStatus("back");
    else if (els.status.dataset.kind === "offline" || els.status.dataset.kind === "slow") setStatus(null);
    // The sign-in has ended (12 hours, or the end of voting): sign this phone out now, not at the next tap.
    const at = now();
    if (app.voter && at !== null && !voterTokenLive(app.voter.token, at)) { signOut(); setStatus("out"); }
    if (app.voter && !app.meLoaded) loadMe();
  } catch (err) {
    app.failures += 1;
    if (!app.loaded) {
      els.loading.hidden = true;
      els.loadError.hidden = false;
      els.loadErrorText.textContent = `The tracks did not load. ${err.message}`;
      els.loadRetry.disabled = false;
      els.loadRetry.textContent = "Try again";
    }
    setStatus(navigator.onLine === false ? "offline" : "slow");
  } finally {
    polling = false;
    schedule();
  }
}

// ── Start
let tickTimer = null;
function startTick() { clearInterval(tickTimer); tickTimer = setInterval(renderWindow, 1000); }

for (const ev of ["pointerdown", "touchstart", "keydown", "wheel", "scroll"]) {
  document.addEventListener(ev, () => { app.lastInput = mono(); }, { passive: true, capture: true });
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden) { clearTimeout(pollTimer); clearInterval(tickTimer); return; }
  startTick();
  poll();
  if (app.voter) loadMe(); // a like made in another tab shows here too
});
window.addEventListener("pageshow", (ev) => { if (ev.persisted) poll(); });
window.addEventListener("online", () => poll());
window.addEventListener("offline", () => setStatus("offline"));
window.addEventListener("hashchange", () => { app.linkApplied = null; applyDeepLink(); });
window.addEventListener("storage", (ev) => {
  if (ev.key === OWN_KEY) {
    // This voter liked or commented in another tab: show that count here too, at once.
    const stored = loadOwn();
    for (const card of app.cards.values()) { applyOwn(card, 0, stored); card.renderLike(); card.renderCounts(); }
    return;
  }
  if (ev.key !== VOTER_KEY && ev.key !== null) return;
  // Another tab signed in or out.
  const stored = loadVoter();
  if (stored?.token === app.voter?.token) return;
  if (!stored) { signOut(); return; }
  app.voter = stored;
  app.meLoaded = false;
  renderWho();
  loadMe();
});

els.vote.addEventListener("click", (ev) => {
  ev.preventDefault();
  els.tracks.scrollIntoView({ behavior: scrollBehavior(), block: "start" });
  els.tracksTitle.focus({ preventScroll: true });
});
els.loadRetry.addEventListener("click", () => {
  els.loadRetry.disabled = true;
  els.loadRetry.textContent = "Loading…";
  poll();
});
els.whoForget.addEventListener("click", () => { signOut(); setStatus("out"); });
// The confirm button: one tap sends the code to the address this voter signed up with (never typed
// again, never shown), and the popup opens at the code step. Their earlier likes count once it is in.
els.confirmGo.addEventListener("click", async () => {
  if (els.confirmGo.disabled) return;
  els.confirmGo.disabled = true;
  els.confirmGo.textContent = "Sending your code…";
  const result = await gate.confirm(els.confirmGo);
  els.confirmGo.disabled = false;
  els.confirmGo.textContent = CONFIRM_WORDS.button;
  if (result?.code === "invalid_token") { signOut(); setStatus("out"); return; }
  els.confirmText.textContent = result?.message ? `${result.message}` : CONFIRM_WORDS.text;
});

renderWho();
slowLoadTimer = setTimeout(() => { if (!app.loaded) els.loading.textContent = "Still loading the tracks. Your connection is slow."; }, 5000);
if (navigator.onLine === false) setStatus("offline");
startTick();
poll();
