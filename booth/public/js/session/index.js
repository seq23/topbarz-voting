// Inside the booth: START, pick a beat, record (three attempts), pick a favorite, name it, keep it, reset for the next person.
// The server knows who is inside and how many attempts are left; a refresh asks it and carries on.
import { api, h, post } from "/js/common.js";
import { qrSvg } from "/js/qr.js";
import { Engine } from "/js/session/audio/engine.js";
import { save, savedMix } from "/js/session/uploads.js";

const enc = encodeURIComponent;
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

// The screen must stay on through a take. The browser drops the lock when the page is hidden, so it is asked for again.
function keepAwake() {
  let lock = null, over = false;
  const ask = async () => { if (!over && document.visibilityState === "visible") lock = await navigator.wakeLock?.request("screen").catch(() => null); };
  ask();
  document.addEventListener("visibilitychange", ask);
  return () => { over = true; document.removeEventListener("visibilitychange", ask); lock?.release().catch(() => {}); };
}

export async function runSession({ slug, room }) {
  const first = await api(`/api/session/current?booth=${enc(slug)}`);
  if (!first.ok || first.phase === "none") return;
  const sleep = keepAwake();
  const s = { ...first, engine: null, beat: null, takes: first.takes.map((t) => ({ ...t, url: null, file: null })), recording: false, url: null, title: first.song?.title || "" };
  const urls = [];
  let finish;
  const over = new Promise((r) => { finish = r; });
  const draw = (...nodes) => { room.querySelectorAll("audio").forEach((a) => a.pause()); room.replaceChildren(...nodes.flat().filter(Boolean)); room.querySelector("h1")?.focus(); window.scrollTo(0, 0); };
  const heading = (text) => h("h1", { class: "door-big", tabindex: "-1" }, text);
  const errorLine = (text) => h("p", { class: "form-error", role: "alert", hidden: !text }, text || "");
  const left = () => Math.max(0, s.limits.total_attempts - s.takes.length);
  const leave = async () => { await post("/api/session/finish", { booth: slug, ...(s.session ? { session: s.session } : {}) }); finish(); };
  // The way out is on every screen and always works. Nothing here can hold a person in the booth.
  const exit = (label = "Leave the booth") => h("button", { class: "link-btn exit", type: "button", "data-action": "leave", onclick: leave }, label);

  // ── 1. Welcome and the microphone ──
  function welcome(problem) {
    const go = h("button", { class: "btn btn-huge", type: "button", "data-action": "start", onclick: start }, s.takes.length ? "Carry on" : problem ? "Try again" : "Start");
    draw(heading(`WELCOME, ${s.name.toUpperCase()}`),
      problem || [h("p", { class: "door-line" }, "Put on the headphones."), h("p", { class: "door-line" }, "The booth needs the microphone to record you. Tap START, then ALLOW.")],
      go, exit());
  }
  const micHelp = (e) => (e?.name === "NotFoundError"
    ? [errorLine("No microphone was found."), h("p", { class: "door-line" }, "Check that it is plugged in, then tap the button.")]
    : [errorLine("The microphone is off for this page."), h("ol", { class: "steps" }, ["Tap the page menu at the left of the address bar.", "Tap Website Settings, then Microphone, then Allow.", "Tap TRY AGAIN below. If it still says no, reload this page. Your attempts are safe."].map((t) => h("li", {}, t)))]);

  async function start(e) {
    e.currentTarget.disabled = true;
    s.engine ||= new Engine(); // made inside the tap, or iOS keeps it silent
    try { await s.engine.openMic(); } catch (err) { return welcome(micHelp(err)); }
    const r = await post("/api/session/start", { booth: slug });
    if (!r.ok) return r.error === "nobody_inside" ? finish() : welcome([errorLine("No internet. Tap to try again.")]);
    s.session = r.session;
    s.limits.total_attempts = r.total_attempts;
    s.takes = s.takes.filter((t) => t.file || t.url || t.has_mix || t.state === "started");
    if (s.song) return keep();
    if (s.takes.length) return pick();
    choose();
  }

  // ── 2. What are you making? ──
  function choose(problem) {
    const cards = new Map();
    const go = h("button", { class: "btn btn-huge btn-record", type: "button", "data-action": "record", disabled: !s.beat, onclick: () => record() }, "Start recording");
    const mark = () => { for (const [id, c] of cards) { c.classList.toggle("on", s.beat?.id === id); c.querySelector("[data-pick]").setAttribute("aria-pressed", String(s.beat?.id === id)); } go.disabled = !s.beat; go.textContent = s.beat ? "Start recording" : "Pick a beat to start"; };
    const preview = async (b, button) => {
      const on = button.dataset.on === "1";
      s.engine.stopPreview();
      if (on) return;
      button.textContent = "Loading";
      try {
        const buffer = await s.engine.loadBeat(b, slug, s.limits.recording_seconds);
        button.dataset.on = "1";
        button.textContent = "Stop";
        s.engine.preview(buffer, () => { button.dataset.on = ""; button.textContent = "Preview"; });
      } catch { button.textContent = "Not loading. Tap again"; }
    };
    for (const b of s.beats) {
      const play = h("button", { class: "btn btn-small btn-ghost", type: "button", "aria-label": `Preview ${b.name}`, onclick: () => preview(b, play) }, "Preview");
      const facts = [b.featured && "Featured", b.genre, b.bpm && `${b.bpm} BPM`, !b.has_file && "stand-in drums"].filter(Boolean).join(", ");
      cards.set(b.id, h("div", { class: "beat" }, h("button", { class: "beat-pick", type: "button", "data-pick": "", "aria-pressed": "false", onclick: () => { s.beat = b; mark(); } }, h("span", { class: "beat-name" }, b.name), h("span", { class: "muted" }, facts)), play));
    }
    draw(heading(`WELCOME, ${s.name.toUpperCase()}. WHAT ARE YOU MAKING?`), errorLine(problem),
      s.contest && h("div", { class: "contest" }, h("p", { class: "eyebrow" }, "Contest on now"), h("p", { class: "contest-name" }, s.contest.name), s.contest.prompt && h("p", {}, s.contest.prompt), ...challengeWords(true), h("p", { class: "muted" }, `Prize: ${s.contest.prize_text}. Most votes wins.`)),
      h("p", { class: "eyebrow" }, "Pick a beat"),
      s.beats.length ? h("div", { class: "beats" }, [...cards.values()]) : errorLine("No beats are loaded at this booth. Ask the team."),
      h("p", { class: "muted" }, `Attempt ${s.takes.length + 1} of ${s.limits.total_attempts}. ${s.limits.recording_seconds} seconds each.`), go, exit());
    mark();
  }

  // What a sponsored challenge asks for: the words to say, and ideas to tap. Tapping shows one large; it types nothing for the guest.
  function challengeWords(tappable) {
    const c = s.contest;
    if (!c) return [];
    const ideas = tappable && c.starter_ideas?.length ? h("div", { class: "ideas" }, c.starter_ideas.map((idea) => h("button", { class: "btn btn-small btn-ghost", type: "button", "aria-pressed": String(s.idea === idea), onclick: (e) => {
      s.idea = idea;
      for (const b of e.currentTarget.parentNode.children) b.setAttribute("aria-pressed", String(b === e.currentTarget));
    } }, idea))) : null;
    const big = !tappable && s.idea ? h("p", { class: "idea-big", "data-idea": true }, s.idea) : null;
    return [c.must_include && h("p", { class: "say-this", "data-say": true }, `Say this: ${c.must_include}`), ideas, big].filter(Boolean);
  }

  // ── 3. Record ──
  async function record() {
    const n = s.takes.length + 1;
    const beat = s.beat;
    draw(heading("GET READY"), h("p", { class: "count" }, "…"));
    let buffer;
    try { buffer = await s.engine.loadBeat(beat, slug, s.limits.recording_seconds); await s.engine.openMic(); }
    catch (e) { return e?.message === "beat_missing" || e?.name === "EncodingError" ? choose("That beat did not load. Pick another one.") : e?.name === "TypeError" ? choose("No internet. Try again.") : welcome(micHelp(e)); }

    const count = h("p", { class: "count", role: "status" });
    draw(h("p", { class: "eyebrow" }, `Attempt ${n} of ${s.limits.total_attempts}`), heading("GET READY"), count, h("p", { class: "door-line" }, "Recording starts by itself."));
    const time = h("p", { class: "time" }), bar = h("progress", { max: 1, value: 0, "aria-label": "Time used" }), wave = h("canvas", { class: "wave", width: 900, height: 160, "aria-hidden": "true" });
    const quiet = h("p", { class: "notice", hidden: true }, "We cannot hear you. Move closer to the microphone.");
    const peaks = [];
    let loudest = 0, take = null, refused = null, live = false;
    const paint = () => {
      const g = wave.getContext("2d"), w = 6;
      g.clearRect(0, 0, wave.width, wave.height);
      g.fillStyle = getComputedStyle(wave).color;
      peaks.slice(-Math.floor(wave.width / w)).forEach((p, i) => { const y = Math.max(3, Math.min(1, p * 1.6) * wave.height); g.fillRect(i * w, (wave.height - y) / 2, w - 2, y); });
    };
    s.recording = true;
    const result = await s.engine.record({
      buffer, seconds: s.limits.recording_seconds, countdown: s.limits.countdown_seconds, calibration_ms: s.limits.calibration_ms,
      onCount: (k) => { if (count.textContent !== String(k)) count.textContent = k; },
      onStart: async () => {
        live = true;
        draw(h("p", { class: "eyebrow" }, `Attempt ${n} of ${s.limits.total_attempts}`), h("p", { class: "rec" }, h("span", { class: "rec-dot", "aria-hidden": "true" }), "REC"), time, bar, wave, quiet, h("p", { class: "muted" }, beat.name), ...challengeWords(false),
          h("button", { class: "btn btn-huge btn-stop", type: "button", "data-action": "stop", onclick: () => s.engine.stop?.() }, "Stop"));
        const r = await post("/api/session/takes/start", { session: s.session, beat_id: beat.id });
        if (!r.ok) { refused = r; return false; }
        take = r;
      },
      onProgress: (at, length) => { time.textContent = clock(Math.max(0, Math.ceil(length - at))); bar.value = at / length; quiet.hidden = !(at > 6 && loudest < 0.01); },
      onLevel: (p, on) => { if (!on || !live) return; loudest = Math.max(loudest, p); peaks.push(p); paint(); },
    });
    s.recording = false;
    if (refused) {
      if (refused.error === "no_attempts_left") return refresh();
      if (refused.error === "session_over") return finish();
      if (refused.error === "unknown_beat") return beatGone();
      return choose("No internet, so that attempt did not count. Try again.");
    }
    if (!take) return choose("The recording was interrupted. That attempt did not count.");
    const mine = { id: take.take, attempt_no: take.attempt_no, state: "started", url: null, file: null };
    s.takes.push(mine);
    if (!result) return pick("That recording was too short to keep.");
    draw(heading("MIXING YOUR SONG"), h("p", { class: "door-line", role: "status" }, "A few seconds."));
    const { mix, vocal } = await s.engine.mix(buffer, result);
    mine.file = new Blob([mix], { type: "audio/wav" });
    mine.url = URL.createObjectURL(mine.file);
    urls.push(mine.url);
    // On this device first, then to the server. Neither waits for the customer.
    await save({ session: s.session, take: mine.id, part: "mix", wav: mix });
    await save({ session: s.session, take: mine.id, part: "vocal", wav: vocal });
    pick();
  }

  // The beat was switched off or taken down since the list was read: drop it, read the list again.
  async function beatGone() {
    s.engine.beats.delete(s.beat.id);
    s.beats = s.beats.filter((b) => b.id !== s.beat.id);
    s.beat = null;
    const now = await api(`/api/session/current?booth=${enc(slug)}`);
    if (now.ok && now.session === s.session) s.beats = now.beats;
    choose("That beat is no longer here. Pick another one. That attempt did not count.");
  }

  // Attempts were used somewhere this page did not see (another tab): ask the server again.
  async function refresh() {
    const now = await api(`/api/session/current?booth=${enc(slug)}`);
    if (now.ok && now.session === s.session) s.takes = now.takes.map((t) => ({ ...t, url: null, file: null, ...(s.takes.find((x) => x.id === t.id) || {}) }));
    pick();
  }

  // ── 4. Hear them, pick one ──
  async function findAudio() {
    for (const t of s.takes) {
      if (t.url) continue;
      const kept = await savedMix(t.id);
      if (kept) { t.file = new Blob([kept], { type: "audio/wav" }); t.url = URL.createObjectURL(t.file); urls.push(t.url); }
      else if (t.has_mix) t.url = `/api/session/takes/audio?session=${enc(s.session)}&take=${enc(t.id)}`;
    }
  }
  async function pick(problem) {
    await findAudio();
    const playable = s.takes.filter((t) => t.url);
    if (!playable.length && left()) return choose(problem || "Your last attempt was not saved. You have more.");
    if (!playable.length) return draw(heading("NO RECORDING WAS SAVED"), h("p", { class: "door-line" }, "All your attempts are used. Ask the team for help."), exit());
    let chosen = playable.at(-1);
    const only = (e) => room.querySelectorAll("audio").forEach((a) => { if (a !== e.target) a.pause(); });
    draw(heading(playable.length > 1 ? "PICK YOUR FAVORITE" : "YOUR TAKE"), errorLine(problem),
      h("div", { class: "takes", role: "radiogroup", "aria-label": "Your takes" }, playable.map((t) => h("div", { class: "take" },
        h("label", { class: "tick" }, h("input", { type: "radio", name: "take", checked: t === chosen, onchange: () => { chosen = t; } }), h("span", { class: "beat-name" }, `Take ${t.attempt_no}`)),
        h("audio", { controls: true, src: t.url, preload: "metadata", "aria-label": `Take ${t.attempt_no}`, onplay: only })))),
      h("button", { class: "btn btn-huge", type: "button", "data-action": "keep", onclick: () => name(chosen) }, "Keep it"),
      left() > 0 ? h("button", { class: "btn btn-huge btn-ghost", type: "button", "data-action": "again", onclick: () => choose() }, `Try again (${left()} left)`) : h("p", { class: "muted", "data-none-left": "" }, `All ${s.limits.total_attempts} attempts used.`),
      exit());
  }

  // ── 5. Name it ──
  function name(take) {
    const error = errorLine("");
    const input = h("input", { name: "title", maxlength: "60", autocomplete: "off", value: s.title });
    const go = h("button", { class: "btn btn-huge", type: "submit" }, "Save my song");
    const f = h("form", { class: "pay-form", novalidate: true }, h("label", { class: "field" }, h("span", {}, "Name your song"), input), error, go);
    f.addEventListener("submit", async (e) => {
      e.preventDefault();
      go.disabled = true;
      const r = await post("/api/session/song", { session: s.session, take: take.id, title: input.value });
      go.disabled = false;
      if (!r.ok) { error.textContent = r.message || "No internet. Tap again."; error.hidden = false; return; }
      s.title = r.title;
      s.song = { title: r.title, take_id: take.id };
      s.url = r.url;
      keep();
    });
    draw(heading("NAME YOUR SONG"), f, h("button", { class: "link-btn", type: "button", onclick: () => pick() }, "Back to my takes"), exit());
  }

  // ── 6. Keep it ──
  async function keep() {
    await findAudio();
    const take = s.takes.find((t) => t.id === s.song.take_id);
    if (!s.url) { // after a refresh
      const r = await post("/api/session/song", { session: s.session, take: s.song.take_id, title: s.song.title });
      if (!r.ok) return draw(heading("ONE MOMENT"), errorLine("No internet."), h("button", { class: "btn btn-huge", type: "button", onclick: keep }, "Try again"), exit());
      s.url = r.url;
    }
    const fileName = `${s.title.normalize("NFKD").replace(/[^A-Za-z0-9 _-]/g, "").trim().replace(/\s+/g, "-") || "song"}-top-barz.wav`;
    // The file is ready BEFORE the tap: iOS opens the share sheet only straight from a tap.
    const file = take?.file ? new File([take.file], fileName, { type: "audio/wav" }) : null;
    const status = h("p", { class: "notice", role: "status", hidden: true });
    const say = (m) => { status.textContent = m; status.hidden = false; };
    const download = async () => {
      if (file && navigator.canShare?.({ files: [file] })) {
        try { await navigator.share({ files: [file], title: s.title }); return say("Shared."); }
        catch (e) { if (e.name === "AbortError") return; }
      }
      h("a", { href: take?.url || "", download: fileName }).click();
      say("Saved to this device's downloads.");
    };
    const ask = () => post("/api/session/send", { session: s.session });
    const tell = (r) => {
      send.disabled = r.sent === true || r.status === "waiting_upload" || r.status === "team_only";
      say(r.sent ? `Sent to ${s.email}.`
        : r.status === "team_only" ? "Email goes to the team only in test mode. Scan the code to keep your song."
          : r.status === "waiting_upload" ? "Still saving your song. We'll email it to you as soon as it finishes."
            : r.status === "sending" ? "It is on its way."
              : "The email did not go out. Scan the code to keep your song, or tap again.");
    };
    const send = h("button", { class: "btn btn-huge btn-ghost", type: "button", "data-action": "send", onclick: async () => {
      send.disabled = true;
      const r = await ask();
      tell(r);
      // Still saving: ask again until it has gone or failed, so the screen does not stop at a promise. No answer (Wi-Fi) is neither.
      for (let waiting = r.status === "waiting_upload"; waiting && send.isConnected;) {
        await new Promise((next) => setTimeout(next, 3000));
        const now = await ask();
        if (typeof now.status !== "string") continue;
        waiting = now.status === "waiting_upload" || now.status === "sending";
        if (now.status !== "sending") tell(now);
      }
    } }, "Send it to me");
    draw(heading(s.title), take?.url && h("audio", { controls: true, src: take.url, preload: "metadata", "aria-label": s.title }),
      h("button", { class: "btn btn-huge", type: "button", "data-action": "download", onclick: download, disabled: !take?.url }, "Download"),
      send, h("p", { class: "muted" }, `To ${s.email}`), status,
      h("div", { class: "scan scan-small" }, h("div", { class: "scan-code", "data-song-url": s.url }, qrSvg(s.url, "Scan to open your song on your phone")), h("p", { class: "door-line" }, "Scan to open your song on your phone.")),
      s.contest && contest(),
      h("button", { class: "btn btn-huge", type: "button", "data-action": "done", onclick: done }, s.contest ? "No thanks, just my song" : "I'm done"));
  }

  // Three separate choices, all off. Entering needs the song to be public; letting a brand use it never comes with either.
  function contest() {
    const box = (words) => { const input = h("input", { type: "checkbox" }); return { input, row: h("label", { class: "tick" }, input, h("span", {}, words)) }; };
    const enter = box(`Enter ${s.contest.name}. People can vote for my song.`), open = box("Put my song on the public page. Needed to enter.");
    const ads = s.contest.kind === "brand" ? box("Let the brand use my song in its ads. Demo only: no brand will use songs from this test.") : null;
    const note = h("p", { class: "notice", role: "status", hidden: true });
    const go = h("button", { class: "btn btn-huge", type: "button", "data-action": "enter-contest", onclick: async () => {
      if (!enter.input.checked || !open.input.checked) { note.textContent = "Tick both boxes to enter."; note.hidden = false; return; }
      go.disabled = true;
      const r = await post("/api/contest/enter", { session: s.session, contest: s.contest.id, public_ok: true, ad_use_ok: Boolean(ads?.input.checked) });
      go.disabled = r.ok;
      note.textContent = r.ok ? "You are in." : r.message || "That did not go through. Tap again.";
      note.hidden = false;
      if (r.ok) room.querySelector('[data-action="done"]').textContent = "I'm done";
    } }, "Enter the contest");
    return h("section", { class: "contest" }, h("p", { class: "contest-name" }, "WANT TO ENTER?"), enter.row, open.row, ads?.row, go, note);
  }

  // ── 7. Done ──
  async function done() {
    const reset = s.limits.reset_seconds;
    const line = h("p", { class: "muted", role: "status" }, `This screen clears in ${reset} seconds.`);
    draw(heading(`THANKS, ${s.name.toUpperCase()}`), h("p", { class: "door-line" }, "Leave the headphones for the next artist."), h("div", { class: "scan scan-small" }, h("div", { class: "scan-code" }, qrSvg(s.url, "Scan to open your song on your phone"))), line, h("button", { class: "link-btn", type: "button", onclick: () => finish() }, "Clear it now"));
    const ended = post("/api/session/finish", { booth: slug, session: s.session });
    for (let k = reset; k > 0; k--) { line.textContent = `This screen clears in ${k} seconds.`; if (await Promise.race([over.then(() => true), new Promise((r) => setTimeout(r, 1000))])) break; }
    await ended;
    finish();
  }

  // The session can end elsewhere (the team resets it, the time runs out): this page follows, but never cuts off a take.
  let watching = true;
  (async () => {
    while (watching) {
      await new Promise((r) => setTimeout(r, 4000));
      if (!watching || s.recording) continue;
      const now = await api(`/api/session/current?booth=${enc(slug)}`);
      if (now.ok && !s.recording && (now.phase === "none" || (s.session && now.session !== s.session))) finish();
    }
  })();

  welcome();
  await over;
  watching = false;
  s.engine?.close();
  urls.forEach((u) => URL.revokeObjectURL(u));
  sleep();
}
