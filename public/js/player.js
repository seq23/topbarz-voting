// One <audio> element for the whole page, so only one track can ever be playing.
// onChange(slug, { status, time, duration, slow }) tells a card what to draw.
// status: "idle" | "loading" | "playing" | "buffering" | "paused" | "error"
import { h, icon } from "./dom.js";
import { formatClock } from "./logic.js";

const SLOW_AFTER_MS = 6000;

// While the holiday party is on (festive.js marks the page), no CultureCon words on the lock screen.
const holiday = () => typeof document !== "undefined" && document.documentElement.classList.contains("is-holiday");

// A song starting to play, for whoever counts plays (public/js/analytics.js, only where it is on). `name` is
// the song's public link name, or null where that name is private (a shared-song page).
export function announcePlay(name) {
  try { document.dispatchEvent(new CustomEvent("tbz:play", { detail: { name: typeof name === "string" ? name : null } })); } catch {}
}

// onStart(track), when given, is called once each time a track starts from the top: a first play, a
// replay after it ended, a switch to another track. Never on pause and resume, never while buffering.
export function createPlayer(onChange, { onStart = null } = {}) {
  const audio = new Audio();
  let started = false; // onStart has been called for this run of the current track
  audio.preload = "none";
  let current = null; // { slug, url, hint } — hint = duration in seconds from /api/state
  let status = "idle";
  let slowTimer = null;
  let isSlow = false;

  const snapshot = () => ({
    time: audio.currentTime || 0,
    duration: Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : current?.hint || 0,
  });

  function set(next, slow = false) {
    status = next;
    isSlow = slow;
    clearTimeout(slowTimer);
    if (!current) return;
    if (next === "loading" || next === "buffering") {
      const slug = current.slug;
      // Still waiting after a few seconds: say so, rather than spin in silence.
      if (!slow) slowTimer = setTimeout(() => { if (current?.slug === slug && status === next) set(next, true); }, SLOW_AFTER_MS);
    }
    onChange(current.slug, { status: next, slow, ...snapshot() });
  }

  audio.addEventListener("play", () => { if (current) set(audio.readyState >= 3 ? "playing" : "loading"); });
  audio.addEventListener("playing", () => {
    set("playing");
    if (current && !started) { started = true; try { onStart?.(current); } catch {} }
  });
  audio.addEventListener("waiting", () => { if (current && !audio.paused) set("buffering"); });
  audio.addEventListener("pause", () => {
    // A pause event from the track we just switched away from arrives late: ignore it.
    if (!current || !audio.paused || audio.ended || status === "error" || status === "idle") return;
    set("paused");
  });
  audio.addEventListener("ended", () => {
    if (!current) return;
    started = false;
    status = "idle";
    isSlow = false;
    clearTimeout(slowTimer);
    onChange(current.slug, { status: "idle", slow: false, time: 0, duration: snapshot().duration });
  });
  const progress = () => { if (current && status !== "idle") onChange(current.slug, { status, slow: isSlow, ...snapshot() }); };
  audio.addEventListener("timeupdate", progress);
  audio.addEventListener("durationchange", progress);
  audio.addEventListener("error", () => { if (current && audio.error) set("error"); });

  function play() {
    const mine = current;
    let attempt;
    try { attempt = audio.play(); } catch { set("error"); return; }
    attempt?.catch?.((err) => {
      if (current !== mine || err?.name === "AbortError") return; // superseded by another tap
      if (err?.name === "NotAllowedError") set("paused"); // the browser wants a fresh tap
      else set("error");
    });
  }

  function start(track) {
    if (current && current.slug !== track.slug) {
      const prev = current;
      audio.pause();
      onChange(prev.slug, { status: "idle", slow: false, time: 0, duration: prev.hint });
    }
    current = { slug: track.slug, url: track.url, hint: track.hint };
    started = false;
    audio.src = track.url;
    // What a phone's lock screen and notification shade show while it plays: the title, the
    // artist, and the artwork when the track carries one (a booth track with a picture; the
    // vote's tracks and the beats pass none).
    try {
      if (typeof MediaMetadata === "function" && navigator.mediaSession) {
        const artwork = Array.isArray(track.artwork) && track.artwork.length ? { artwork: track.artwork } : {};
        navigator.mediaSession.metadata = new MediaMetadata({ title: track.title || (holiday() ? "Christmas jingle" : "CultureCon track"), artist: track.artist || (holiday() ? "Top Barz" : "Top Barz at CultureCon"), ...artwork });
      }
    } catch {}
    set("loading");
    play();
  }

  return {
    // Play / pause / retry, from a tap on a card's play button.
    toggle(track) {
      if (!current || current.slug !== track.slug || status === "error") return start(track);
      if (audio.ended) started = false;
      if (audio.paused || audio.ended) play();
      else audio.pause();
    },
    // 0..1 along the track. Only the track that is loaded can be scrubbed.
    seek(slug, fraction) {
      if (!current || current.slug !== slug) return;
      const { duration } = snapshot();
      if (!duration) return;
      try { audio.currentTime = Math.min(Math.max(0, fraction), 0.999) * duration; } catch {}
      progress();
    },
    // A track that left the vote while it was loaded.
    drop(slug) {
      if (!current || current.slug !== slug) return;
      audio.pause();
      audio.removeAttribute("src");
      clearTimeout(slowTimer);
      current = null;
      status = "idle";
    },
    isCurrent: (slug) => current?.slug === slug,
  };
}

// What one row draws for its audio: play / pause, the bar, the clock, and the line under them.
// The voting page's track cards and the select page's beat rows are both made of this.
//   what():   the words a label uses for it ("the track by Jane")
//   source(): { slug, url, hint, title } for the player; url null = there is no audio to play
//   words:    { none, failed }, the two lines only this row can say
// → { playBtn, scrubRow, note, render(el, audio) }. render writes the status on `el` (data-audio).
export function createControls(player, { slug, what, source, words }) {
  const playBtn = h("button", { type: "button", class: "play" }, icon("play"), icon("pause"), h("span", { class: "spinner", "aria-hidden": "true" }));
  const seek = h("input", { type: "range", class: "scrub-input", min: 0, max: 1000, step: 1, value: 0, disabled: true });
  const scrub = h("div", { class: "scrub" }, h("div", { class: "scrub-bars", "aria-hidden": "true" }), seek);
  const time = h("span", { class: "time" });
  const note = h("p", { class: "audio-note", role: "status" });

  const togglePlay = () => {
    const t = source();
    if (!t.url) { note.textContent = words.none; return; }
    player.toggle(t);
  };
  playBtn.addEventListener("click", togglePlay);
  let dragging = false;
  const fractionAt = (ev) => {
    const box = scrub.getBoundingClientRect();
    return box.width ? Math.min(1, Math.max(0, (ev.clientX - box.left) / box.width)) : 0;
  };
  scrub.addEventListener("pointerdown", (ev) => {
    if (ev.button > 0) return;
    if (!player.isCurrent(slug)) { togglePlay(); return; } // a tap on the bar of a resting track plays it
    dragging = true;
    try { scrub.setPointerCapture(ev.pointerId); } catch {}
    player.seek(slug, fractionAt(ev));
  });
  scrub.addEventListener("pointermove", (ev) => { if (dragging) player.seek(slug, fractionAt(ev)); });
  const endDrag = () => { dragging = false; };
  scrub.addEventListener("pointerup", endDrag);
  scrub.addEventListener("pointercancel", endDrag);
  seek.addEventListener("input", () => player.seek(slug, Number(seek.value) / 1000));

  function render(el, a) {
    const live = a.status === "playing" || a.status === "loading" || a.status === "buffering";
    el.dataset.audio = a.status;
    playBtn.setAttribute("aria-label", `${live ? "Pause" : "Play"} ${what()}`);
    const fraction = a.duration ? Math.min(1, a.time / a.duration) : 0;
    scrub.style.setProperty("--p", `${(fraction * 100).toFixed(2)}%`);
    if (!dragging) seek.value = String(Math.round(fraction * 1000));
    seek.disabled = !player.isCurrent(slug);
    seek.setAttribute("aria-label", `Position in ${what()}`);
    seek.setAttribute("aria-valuetext", `${formatClock(a.time)} of ${formatClock(a.duration)}`);
    time.textContent = `${formatClock(a.time)} / ${formatClock(a.duration)}`;
    note.textContent =
      a.status === "error" ? words.failed
      : a.status === "loading" ? (a.slow ? "Still loading. Your connection is slow." : "Loading…")
      : a.status === "buffering" ? (a.slow ? "Still buffering. Your connection is slow." : "Buffering…")
      : "";
  }

  return { playBtn, scrubRow: h("div", { class: "scrub-row" }, scrub, time), note, render };
}
