// Shared by the walks: the report writer (Walk), the stand-in microphone and the booth the walks use.
import fs from "node:fs";
import path from "node:path";
import { auditInPage, MIN_TAP, MIN_TEXT_PX } from "./audit.mjs";
import { scrollCheck } from "./scroll.mjs";

export const OUT = path.join(import.meta.dirname, "..", "walk-out");
export const booth = "sample";

// The only failed requests a walk accepts: refusals the journey causes on purpose to see what a customer is told. Each is named, with why.
// Nothing else is ignored: no blanket filter, and no third-party script is loaded by the booth, so none is listed.
export const ALLOWED = [
  { name: "wrong-door-code", url: /^\/api\/door\/unlock$/, status: [400, 403], reason: "the walk keys a wrong door code once to read INVALID CODE" },
  { name: "empty-pay-form", url: /^\/api\/checkout\/pay$/, status: [400, 422], reason: "the walk taps Pay with nothing filled in to read the error" },
  { name: "bad-promo-code", url: /^\/api\/checkout\/promo$/, status: [400, 403, 404, 422], reason: "the walk applies a code that does not exist to read the message" },
  { name: "take-start-dropped", url: /^\/api\/session\/takes\/start$/, status: "failed", reason: "the walk drops the network once as a take begins, to read what the booth says" },
  { name: "audio-range-cancelled", url: /^\/(s\/[^/]+\/audio|media\/)/, status: "failed", type: "media", reason: "the browser cancels the audio request it no longer needs when the walk pauses the player" },
  { name: "take-blob-cancelled", url: /^(https?:\/\/[^/]+)?\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, status: "failed", type: "media", reason: "the browser cancels the load of a take's own recording (a blob address) when the walk pauses that take to try the next one" },
  { name: "navigation-cancelled", url: /^\/(api\/session\/beat|api\/checkout\/status|fonts\/[^/]+\.woff2)$/, status: "failed", error: /^(Load request cancelled|net::ERR_ABORTED)$/, reason: "the browser reports a load it cancelled itself when the booth page moves on to the next screen or the phone leaves the pay page while the beat poll, the checkout status poll or a font is still on its way" },
];

// The microphone is a quiet tone from a second audio context: WebKit on a build machine has no real one, and a tone is all the booth needs to hear.
export const FAKE_MIC = () => {
  // WebKit ignores a plain assignment over its own getUserMedia, so the stand-in is defined on the object itself.
  const stand = async () => {
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    gain.gain.value = 0.05;
    const dest = ctx.createMediaStreamDestination();
    osc.connect(gain).connect(dest);
    osc.start();
    return dest.stream;
  };
  // Put the stand-in on the instance and on the prototype, and keep what each attempt did, so a probe can say where it failed.
  const did = [];
  const put = (name, target) => { try { Object.defineProperty(target, "getUserMedia", { configurable: true, writable: true, value: stand }); did.push(`${name}: ok`); } catch (err) { did.push(`${name}: ${err?.message}`); } };
  const devices = navigator.mediaDevices;
  if (devices) put("instance", devices); else did.push("instance: no mediaDevices yet");
  if (typeof MediaDevices !== "undefined") put("prototype", MediaDevices.prototype);
  window.__fakeMic = did.join("; ");
};

export class Walk {
  constructor(project) {
    this.project = project;
    this.dir = path.join(OUT, project);
    fs.rmSync(this.dir, { recursive: true, force: true });
    fs.mkdirSync(this.dir, { recursive: true });
    this.steps = [];
    this.problems = [];
    this.shots = 0;
    this.styleNoise = 0;
    this.seen = new Set();
    this.required = [];
    this.linksDone = new Set();
    this.t0 = Date.now();
    this.last = this.t0;
  }
  // Zero tolerance (walk standard, named stop WALK_ERROR): a console error, a page error, a failed request, a same-site 4xx or 5xx, a broken
  // image or a dead link is a finding, unless it is one of the refusals the walk causes on purpose (ALLOWED, each named with its reason).
  watch(page, who) {
    const origin = () => new URL(page.url() === "about:blank" ? "http://localhost" : page.url()).origin;
    const where = () => `after step ${this.steps.at(-1)?.id ?? "start"}, page ${new URL(page.url() === "about:blank" ? "http://localhost" : page.url()).pathname}`;
    // A failed load is also logged by the browser as a console error ("Failed to load resource"); the network events below already report
    // it with its URL, so that duplicate line is dropped. Every other console error is a finding.
    // WebKit logs one "Refused to apply a stylesheet" per screenshot: Playwright adds a style to the page to take the picture and the booth's own
    // policy (style-src 'self') refuses it. It is counted here and may never exceed the screenshots taken (findings()), so a stylesheet the booth
    // itself adds still fails the walk. Chromium logs nothing of the kind, so it is allowed nowhere else.
    page.on("console", (m) => {
      if (m.type() === "error" && /webkit/.test(this.project) && /^Refused to apply a stylesheet/.test(m.text())) { this.styleNoise += 1; return; }
      if (m.type() === "error" && !/^Failed to load resource/.test(m.text())) this.problems.push({ who, kind: "console", text: `${m.text().slice(0, 200)} (${where()}, from ${m.location().url || "no url"}; asked by ${asked.join(" | ") || "nobody"})` }); });
    // Who asked for a script the page should not need: kept so a "module script" finding names the page that made the request.
    const asked = [];
    page.on("request", async (r) => { if (/\/js\/heartbeat\.js$/.test(new URL(r.url()).pathname)) { const f = r.frame(); asked.push(`${f?.url?.() ?? "?"} scripts=${await f?.evaluate(() => [...document.scripts].map((s) => s.src.split("/").pop()).join(",")).catch(() => "?")} title=${await f?.title().catch(() => "?")}`); } });
    page.on("pageerror", (e) => this.problems.push({ who, kind: "pageerror", text: `${String(e.message).slice(0, 200)} (${where()})` }));
    page.on("response", (r) => {
      if (r.status() < 400 || new URL(r.url()).origin !== origin()) return;
      this.hit({ who, kind: "http", status: r.status(), url: new URL(r.url()).pathname, text: `${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}` });
    });
    page.on("requestfailed", (r) => this.hit({ who, kind: "requestfailed", status: "failed", url: new URL(r.url()).pathname, type: r.resourceType(), error: r.failure()?.errorText, text: `${r.method()} ${new URL(r.url()).pathname}: ${r.failure()?.errorText} (${where()})` }));
  }
  // A refusal the walk is allowed to see is looked up by name; anything else is a finding.
  hit(e) {
    const ok = ALLOWED.find((a) => a.url.test(e.url) && (a.status === e.status || (Array.isArray(a.status) && a.status.includes(e.status))) && (!a.type || a.type === e.type) && (!a.error || a.error.test(e.error ?? "")));
    if (ok) { this.seen.add(ok.name); return; }
    this.problems.push({ who: e.who, kind: e.kind, text: e.text });
  }
  // The walk calls this for the refusals its own journey must provoke: if one never happened, the step it belongs to did not do its job.
  mustHaveSeen(...names) { this.required.push(...names); }
  // Every image loaded, every same-site link answers, and every audio element has a length and plays.
  async checkPage(page, who, id) {
    const bad = await page.evaluate(() => [...document.images].filter((i) => i.complete && i.naturalWidth === 0).map((i) => i.currentSrc || i.src));
    for (const src of bad) this.problems.push({ who, kind: "broken-image", text: `${id}: ${src.slice(0, 160)}` });
    const links = await page.evaluate(() => [...new Set([...document.querySelectorAll("a[href]")].map((a) => a.href))].filter((u) => u.startsWith(location.origin)));
    for (const href of links) {
      if (this.linksDone.has(href)) continue;
      this.linksDone.add(href);
      const r = await page.request.get(href, { maxRedirects: 5 }).catch((e) => ({ status: () => 0, error: e }));
      if (r.status() === 0 || r.status() >= 400) this.problems.push({ who, kind: "dead-link", text: `${id}: ${new URL(href).pathname} answers ${r.status()}` });
    }
    // One at a time: the booth pauses every other take when one starts, as it should, so playing them together proves nothing.
    const audios = await page.evaluate(async () => {
      const res = [];
      for (const a of document.querySelectorAll("audio")) {
        if (a.readyState < 1) await new Promise((done) => { a.addEventListener("loadedmetadata", done, { once: true }); a.addEventListener("error", done, { once: true }); setTimeout(done, 8000); });
        const out = { src: a.currentSrc || a.src, duration: a.duration, error: a.error?.code || 0 };
        a.muted = true;
        try { await a.play(); await new Promise((r) => setTimeout(r, 600)); out.played = a.currentTime > 0; a.pause(); a.currentTime = 0; } catch (e) { out.played = false; out.why = String(e.name); }
        res.push(out);
      }
      return res;
    });
    for (const a of audios) if (a.error || !(a.duration > 0) || !a.played) this.problems.push({ who, kind: "audio", text: `${id}: ${a.src.slice(0, 100)} duration ${a.duration}, error ${a.error}, played ${a.played} ${a.why || ""}` });
  }
  async step(page, who, id, note = "") {
    const n = String(this.steps.length + 1).padStart(2, "0");
    const now = Date.now();
    const a = await page.evaluate(auditInPage, { minTap: MIN_TAP, minText: MIN_TEXT_PX });
    if (!id.startsWith("STOPPED-HERE")) await this.checkPage(page, who, id);
    // The scroll check saves the filmstrip: <screen>-<project>-<step>.png, step 0 is the screen as it arrived.
    const sc = await scrollCheck(page, { dir: this.dir, base: `${n}-${who}-${id}-${this.project}` });
    this.shots += sc.frames.length;
    this.steps.push({ n, who, id, note, shot: sc.frames[0], frames: sc.frames, scroll: { scrolled: sc.scrolled, cls: sc.cls, problems: sc.problems, warnings: sc.warnings }, ms: now - this.last, ...a, viewport: page.viewportSize() });
    this.last = Date.now();
  }
  finish() {
    fs.writeFileSync(path.join(this.dir, "steps.json"), JSON.stringify({ steps: this.steps, problems: this.problems }, null, 1));
    const lines = [`# Walk: ${this.project}`, ""];
    for (const s of this.steps) {
      lines.push(`## ${s.n} ${s.who}: ${s.id} (${(s.ms / 1000).toFixed(1)} s)`, ...s.frames.map((f) => `![](${f})`), `Heading: ${s.heading || "-"}`, `Says: ${s.text}`);
      lines.push(s.scroll.scrolled ? `Scroll: ${s.frames.length - 2} step(s) down and back, layout shift ${s.scroll.cls ?? "not reported by this browser"}` : "Scroll: the screen fits without scrolling");
      for (const w of s.scroll.warnings) lines.push(`Scroll warning: ${w}`);
      for (const p of s.scroll.problems) lines.push(`Scroll problem: ${p}`);
      if (s.note) lines.push(`Note: ${s.note}`);
      if (s.small.length) lines.push(`Tap targets under ${MIN_TAP}px: ${s.small.map((x) => `${x.what} ${x.w}x${x.h}`).join("; ")}`);
      if (s.tiny.length) lines.push(`Text under ${MIN_TEXT_PX}px: ${s.tiny.map((x) => `${x.what} ${x.px}px`).join("; ")}`);
      if (s.overflow) lines.push(`Sideways scroll: ${s.overflow}px`);
      lines.push("");
    }
    if (this.problems.length) lines.push("## Console and page errors", ...this.problems.map((p) => `- ${p.who} ${p.kind}: ${p.text}`));
    fs.writeFileSync(path.join(this.dir, "walk.md"), lines.join("\n"));
  }
  // What the walk found, as one list. The walk fails on any entry: a new screen that is cramped or tiny goes red here.
  findings() {
    const out = [];
    for (const s of this.steps) {
      for (const x of s.small) out.push(`${s.n} ${s.id}: tap target ${x.what} is ${x.w}x${x.h}`);
      for (const x of s.tiny) out.push(`${s.n} ${s.id}: text ${x.what} is ${x.px}px`);
      if (s.overflow) out.push(`${s.n} ${s.id}: scrolls sideways by ${s.overflow}px`);
      for (const p of s.scroll.problems) out.push(`${s.n} ${s.id}: ${p}`);
    }
    for (const p of this.problems) out.push(`WALK_ERROR ${p.who} ${p.kind}: ${p.text}`);
    if (this.styleNoise > this.shots) out.push(`WALK_ERROR the page refused ${this.styleNoise} stylesheets but only ${this.shots} screenshots were taken: the booth itself adds a stylesheet its policy blocks`);
    for (const name of this.required) if (!this.seen.has(name)) out.push(`the refusal "${name}" never happened, so the step that provokes it did not do its job`);
    return out;
  }
}

export async function empty(page) { await page.request.post("/api/session/finish", { data: { booth } }); }
