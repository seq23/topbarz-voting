// The booth iPad's check-in. Every few seconds it says "I am here" with what this page could really measure, and does what headquarters
// asked. It reports only facts: a thing it has not measured is left out, never guessed. It runs on the booth page, and on the pay page
// only when that page is on the booth's own iPad (?here=1), so paying there never looks like a closed booth.
import { h } from "/js/common.js";

const [area, name] = location.pathname.split("/").filter(Boolean);
const slug = decodeURIComponent(name || "").toLowerCase();
const onBooth = area === "booth";
const KEY = `booth.device.${slug}`, LEVEL = `booth.mic.${slug}`;
const page = crypto.randomUUID();
const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* private mode: this visit only */ } } };
let token = store.get(KEY), version, beats = null, kbps = null, speedAt = 0, results = [], timer = null, busy = false, leaving = false, uploads = null;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const inUse = () => { const room = document.querySelector('[data-screen="session"]'); return Boolean(room && !room.hidden); };

async function pair() {
  const r = await fetch("/api/device/pair", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ booth: slug, label: navigator.platform?.slice(0, 40) || "Booth page" }) });
  if (!r.ok) return false;
  token = (await r.json()).token;
  store.set(KEY, token);
  return true;
}

// Never while someone is recording: the booth's internet belongs to their song.
async function speed() {
  if (inUse() || Date.now() - speedAt < 60000) return;
  speedAt = Date.now();
  try {
    const from = performance.now();
    const bytes = (await (await fetch(`/fonts/epilogue-latin.woff2?t=${speedAt}`, { cache: "no-store" })).arrayBuffer()).byteLength;
    kbps = Math.round((bytes * 8) / Math.max(1, performance.now() - from));
  } catch { kbps = null; }
}
async function loadBeats(ids) {
  let bad = 0;
  for (const id of ids) {
    try {
      const r = await fetch(`/api/session/beat?booth=${encodeURIComponent(slug)}&id=${encodeURIComponent(id)}`);
      if (!r.ok) throw new Error("beat");
      await new OfflineAudioContext(1, 1, 44100).decodeAudioData(await r.arrayBuffer());
    } catch { bad += 1; }
  }
  beats = { total: ids.length, bad };
}
async function measure() {
  const out = { page };
  try { const p = await navigator.permissions.query({ name: "microphone" }); if (p.state !== "prompt") out.mic = p.state; } catch { /* this browser will not say */ }
  const level = store.get(LEVEL);
  if (level !== null) { out.mic_level = Number(level); out.mic ??= "granted"; }
  if (kbps !== null) out.kbps = kbps;
  if (beats) out.beats = beats;
  if (uploads) {
    const held = await uploads.kept();
    out.waiting = (await uploads.waiting()) + held.length;
    if (held.length) out.kept = [...new Set(held.map((r) => r.take))].slice(0, 20);
  }
  try { const e = await navigator.storage.estimate(); if (e.quota) out.free_mb = Math.round((e.quota - (e.usage || 0)) / 1048576); } catch { /* not reported */ }
  return out;
}

// ── What headquarters can ask. Each answers { ok, note } in plain words. ──
function notice(text) {
  const el = h("p", { class: "hq-notice", role: "status" }, text);
  document.body.append(el);
  return () => el.remove();
}
async function audio() {
  const ctx = new AudioContext();
  await Promise.race([ctx.resume(), wait(1500)]);
  if (ctx.state !== "running") { ctx.close(); return null; }
  return ctx;
}
const NEEDS_TAP = { ok: false, note: "The iPad needs one tap on its screen before it can make sound. Tap it and try again." };
const DO = {
  async retry_uploads() {
    await uploads?.retryKept();
    for (let i = 0; i < 20 && (await uploads?.waiting()); i++) await wait(500);
    const left = (await uploads?.waiting()) || 0;
    return left ? { ok: false, note: `${left} still waiting. The iPad keeps trying.` } : { ok: true, note: "Nothing is waiting to upload." };
  },
  async play_test_sound() {
    if (inUse()) return { ok: false, note: "Someone is in the booth." };
    const ctx = await audio();
    if (!ctx) return NEEDS_TAP;
    const clear = notice("TOP BARZ IS TESTING THE SPEAKERS");
    const osc = ctx.createOscillator(), gain = ctx.createGain();
    gain.gain.value = 0.2;
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    await wait(1000);
    osc.stop();
    await ctx.close();
    clear();
    return { ok: true, note: "The iPad played the sound." };
  },
  async mic_test() {
    if (inUse()) return { ok: false, note: "Someone is in the booth." };
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }); } catch { return { ok: false, note: "The iPad would not open the mic. Check Safari's microphone setting." }; }
    const clear = notice("TOP BARZ IS TESTING THE MIC FOR 5 SECONDS");
    const ctx = await audio();
    try {
      if (!ctx) return NEEDS_TAP;
      const meter = ctx.createAnalyser(), buf = new Float32Array(meter.fftSize);
      ctx.createMediaStreamSource(stream).connect(meter);
      const rec = new MediaRecorder(stream), parts = [];
      rec.ondataavailable = (e) => parts.push(e.data);
      rec.start();
      let peak = 0;
      for (const until = Date.now() + 5000; Date.now() < until; await wait(50)) { meter.getFloatTimeDomainData(buf); for (const v of buf) peak = Math.max(peak, Math.abs(v)); }
      await new Promise((r) => { rec.onstop = r; rec.stop(); });
      store.set(LEVEL, String(Math.round(peak * 1000) / 1000));
      const url = URL.createObjectURL(new Blob(parts, { type: rec.mimeType }));
      new Audio(url).play().catch(() => {}); // plays back in the booth only; it is never sent anywhere
      setTimeout(() => URL.revokeObjectURL(url), 15000);
      return peak >= 0.01 ? { ok: true, note: `Heard sound at ${Math.min(100, Math.round(peak * 100))}% and played it back.` } : { ok: false, note: "Heard almost nothing. Check the mic is plugged in." };
    } finally { stream.getTracks().forEach((t) => t.stop()); await ctx?.close().catch(() => {}); clear(); }
  },
  reload: async () => ({ ok: true, note: "The iPad app reloaded.", reload: true }),
  reset_session: async () => ({ ok: true, note: "The session was reset.", reload: true }),
};

async function send(kind, extra = {}) {
  return fetch("/api/device/heartbeat", { method: "POST", keepalive: kind === "closing", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ kind, app_version: version, ...extra }) });
}
let every = 10;
async function beat() {
  if (busy) return;
  busy = true;
  clearTimeout(timer);
  let soon = false;
  try {
    if (!token && !(await pair())) return;
    const sent = results;
    let r = await send("heartbeat", { details: await measure(), results: sent });
    if (r.status === 401) { store.set(KEY, null); token = null; if (!(await pair())) return; r = await send("heartbeat", { details: await measure(), results: sent }); }
    if (!r.ok) return;
    const a = await r.json();
    results = results.filter((x) => !sent.includes(x));
    if (sent.some((x) => x.reload)) { leaving = true; location.reload(); return; }
    every = a.every_seconds || every;
    if (!version) { version = a.version; soon = true; } // the build this page was loaded from; it stays until a reload
    if (onBooth && !beats) { loadBeats(a.beats || []).then(beat); }
    for (const c of a.commands || []) {
      let done;
      try { done = DO[c.type] && onBooth ? await DO[c.type]() : { ok: false, note: "The iPad is on the pay page. Try again in a minute." }; } catch { done = { ok: false, note: "The iPad could not do that." }; }
      results.push({ id: c.id, ...done });
      soon = true;
    }
    speed();
  } catch { /* no internet: the next one tries again, and silence is what tells headquarters */ } finally {
    busy = false;
    if (!leaving) timer = setTimeout(beat, soon ? 300 : every * 1000);
  }
}

if (slug && (onBooth || new URLSearchParams(location.search).get("here") === "1")) {
  if (onBooth) {
    uploads = await import("/js/session/uploads.js");
    // Going to this iPad's own pay page is not the booth closing: that page keeps checking in.
    document.addEventListener("click", (e) => { if (e.target.closest?.('a[href^="/pay/"]')) leaving = true; });
    window.addEventListener("pagehide", () => { if (token && !leaving) send("closing", { details: { page } }).catch(() => {}); });
  }
  window.addEventListener("pageshow", (e) => { if (e.persisted) { leaving = false; beat(); } });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && !leaving) beat(); });
  beat();
}
