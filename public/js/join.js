// The QR sign-up (/join; Scooter, 17 Nov 2026, and his revision list of 18 Nov: "Each person signs
// up on their own - name, email, phone, city, Instagram - and holds one active place in line. No
// group setup on the guest side."). One person, on their own phone; friends each sign up on theirs,
// and the team taps them into the booth together. After that the page shows the person's place and
// refreshes it, so they can wait inside. One active place per person: an email already in line is
// refused with what is happening, and once their song is uploaded one tap puts them back in line.
// The phone keeps ONE thing, the person's key (localStorage tbz.party.guest), so a reload shows the
// place again; never their details (the browser's own autofill fills the form).
import { api } from "./api.js";
import { createBeatList } from "./beat-list.js";
import { $, h } from "./dom.js";
import { festive } from "./festive.js";
import { HOLIDAY } from "./party-copy.js";
import { COPY as SHIPPED, NYE_COPY } from "./join-copy.js";
import { COPY as BEATS } from "./select-copy.js";
import { GUEST_KEY, GUEST_POLL_MS, isGuestKey, joinPayload, placeWords } from "./party-rules.js";

const els = {
  loading: $("tbz-join-loading"), off: $("tbz-join-off"), offTitle: $("tbz-join-off-title"), offNote: $("tbz-join-off-note"),
  night: $("tbz-join-night"), intro: $("tbz-join-intro"), headline: $("tbz-join-headline"), lede: $("tbz-join-lede"),
  form: $("tbz-join-form"), slotTitle: $("tbz-join-slot-title"),
  name: $("tbz-join-name"), phone: $("tbz-join-phone"), mail: $("tbz-join-email"), city: $("tbz-join-city"), instagram: $("tbz-join-instagram"), agree: $("tbz-join-agree"), termsLead: $("tbz-join-terms"),
  website: $("tbz-join-website"), error: $("tbz-join-error"), send: $("tbz-join-send"),
  done: $("tbz-join-done"), doneTitle: $("tbz-join-done-title"), hello: $("tbz-join-hello"), place: $("tbz-join-place"), next: $("tbz-join-next"),
  beats: $("tbz-join-beats"), beatPanel: $("tbz-join-beat-panel"), refresh: $("tbz-join-refresh"), again: $("tbz-join-again"), forget: $("tbz-join-forget"),
};
const fields = { name: els.name, phone: els.phone, email: els.mail, city: els.city, instagram: els.instagram, agree_terms: els.agree };
const app = { key: null, view: null, timer: null, busy: false };

// ── The words, with any the team changed on /team laid over them (functions/join.js puts them in the page)
const block = (id, empty) => { try { return JSON.parse(document.querySelector(`script#${id}[type="application/json"]`)?.textContent || empty); } catch { return JSON.parse(empty); } };
const changed = () => block("tbz-words", "{}");
// functions/join.js marks the page on the NYE night.
const NYE = document.documentElement.dataset.night === "nye";
const COPY = { ...SHIPPED, ...(NYE ? NYE_COPY : {}), ...changed() };
const TERMS = NYE ? "/nye-terms" : "/holiday-terms";
document.title = `${COPY.headline} | Top Barz`;
els.offTitle.textContent = HOLIDAY.off;
els.offNote.textContent = HOLIDAY.offNote;
els.headline.textContent = COPY.headline;
els.lede.textContent = COPY.intro;
els.slotTitle.textContent = COPY.slotTitle;
for (const [id, key] of [["tbz-join-name-label", "nameLabel"], ["tbz-join-phone-label", "phoneLabel"], ["tbz-join-email-label", "emailLabel"], ["tbz-join-city-label", "cityLabel"], ["tbz-join-instagram-label", "instagramLabel"]]) $(id).textContent = COPY[key];
// The terms, one tap away and opened in a new tab so the form keeps what was typed.
// The team's extra questions (added on /team, functions/_lib/questions.js): one plain box each, under
// Instagram, in the order they were added.
const QUESTIONS = [block("tbz-questions", "[]")].flat()
  .filter((q) => Number.isInteger(q?.id) && typeof q.label === "string" && q.label);
const asked = QUESTIONS.map((q) => {
  const input = h("input", { id: `tbz-join-q${q.id}`, type: "text", maxlength: "300", autocomplete: "off", "aria-describedby": "tbz-join-error", ...(q.required ? { "aria-required": "true" } : {}) });
  const label = h("label", { for: input.id, text: q.required ? q.label : `${q.label} ${COPY.optional}` });
  fields[`q${q.id}`] = input;
  return { q, input, box: h("div", { class: "field" }, label, input) };
});
els.instagram.parentElement.after(...asked.map((a) => a.box));
const termsLink = (text) => h("a", { href: TERMS, target: "_blank", rel: "noopener", text });
els.termsLead.replaceChildren(`${COPY.termsLead} `, termsLink(COPY.termsLink));
$("tbz-join-agree-label").replaceChildren(COPY.agreeBefore, termsLink(COPY.agreeLink), COPY.agreeAfter);
els.send.textContent = COPY.send;
els.doneTitle.textContent = COPY.doneTitle;
els.again.textContent = COPY.again;
// The beats (Scooter, 13 Dec 2026: "After someone signs up, show them their place in line, then put a
// button labeled \"Take me to the beats\" below it ... No automatic redirect."). A plain link, opened
// only by a tap, in a new tab so this page stays open behind it and keeps the place up to date. The
// address is fixed in join-copy.js (https only); only the label can be reworded on /team.
els.beats.textContent = COPY.beatsButton;
if (!NYE && /^https:\/\//.test(SHIPPED.beatsUrl)) els.beats.href = SHIPPED.beatsUrl; else els.beats.remove();
els.forget.textContent = COPY.forget;
// NYE (Scooter, 30 Dec 2026: "can guests pick a beat right on our site? Beat A, B and C they can play on
// the page, in place of the old Flow Music link"): the beats, under the place in line.
const beats = NYE ? createBeatList({ title: BEATS.headline }) : null;
if (NYE) {
  $("tbz-join-night-headline").textContent = COPY.pageHeadline;
  $("tbz-join-credit").textContent = COPY.photoCredit;
}

// ── The one thing kept: the person's key
const savedKey = () => { try { const k = localStorage.getItem(GUEST_KEY); return isGuestKey(k) ? k : null; } catch { return null; } };
const saveKey = (k) => { try { localStorage.setItem(GUEST_KEY, k); } catch {} };
const dropKey = () => { try { localStorage.removeItem(GUEST_KEY); } catch {} };

function show(which) {
  els.loading.hidden = which !== "loading";
  els.off.hidden = which !== "off";
  els.intro.hidden = which !== "form";
  els.form.hidden = which !== "form";
  els.done.hidden = which !== "done";
  els.night.hidden = !NYE || which !== "form";
  els.forget.hidden = which !== "done";
  // The beats are there before and after signing up: nobody has to join the line to hear them.
  const withBeats = Boolean(beats) && (which === "form" || which === "done");
  els.beatPanel.hidden = !withBeats;
  if (withBeats) beats.start(); else beats?.stop();
}
function sayError(text, field) {
  els.error.textContent = text || "";
  els.error.hidden = !text;
  for (const input of Object.values(fields)) input.removeAttribute("aria-invalid");
  if (field && fields[field]) { fields[field].setAttribute("aria-invalid", "true"); fields[field].focus(); }
}
const read = () => ({ name: els.name.value, phone: els.phone.value, email: els.mail.value, city: els.city.value, instagram: els.instagram.value, agree: els.agree.checked });
const answers = () => Object.fromEntries(asked.map((a) => [a.q.id, a.input.value.replace(/\s+/g, " ").trim()]).filter(([, v]) => v));
// The first required extra question left empty, as a problem the form shows on its box.
const unanswered = (given) => asked.find((a) => a.q.required && !given[a.q.id]);

// ── After sign-up: the place, and what happens next
function draw(view) {
  app.view = view;
  const s = view.session;
  els.doneTitle.textContent = s.status === "removed" ? COPY.removedTitle : COPY.doneTitle; // never "You're in line" above "not in line"
  els.hello.textContent = COPY.hello.replace("{name}", view.you.first_name);
  els.place.textContent = placeWords(COPY, s);
  els.place.dataset.status = s.status;
  els.next.textContent = s.status === "done" ? COPY.nextDone : s.status === "removed" ? COPY.nextRemoved : s.status === "waiting" ? COPY.nextWaiting : "";
  els.next.hidden = !els.next.textContent;
  els.again.hidden = s.status !== "done" && s.status !== "removed";
}
async function refresh() {
  clearTimeout(app.timer);
  if (!app.key || document.hidden) { app.timer = setTimeout(refresh, GUEST_POLL_MS); return; }
  try {
    const { data } = await api("/api/party/me", { method: "POST", body: { guest_key: app.key }, timeout: 10000 });
    els.refresh.hidden = true;
    if (data?.needs_terms) { signAgain(); return; }
    draw(data);
  } catch (err) {
    if (err?.code === "no_guest") { dropKey(); app.key = null; show("form"); return; }
    els.refresh.textContent = COPY.refreshFailed;
    els.refresh.hidden = false;
  }
  app.timer = setTimeout(refresh, GUEST_POLL_MS);
}
// A phone from an earlier night: these terms are new, so the person signs up again and ticks them.
function signAgain() {
  clearTimeout(app.timer);
  dropKey();
  app.key = null;
  show("form");
  sayError(COPY.newTerms);
}
function signedUp(view, key) {
  app.key = key;
  saveKey(key);
  draw(view);
  show("done");
  els.doneTitle.focus({ preventScroll: true });
  window.scrollTo({ top: 0 });
  app.timer = setTimeout(refresh, GUEST_POLL_MS);
}

// ── The form: one person
els.form.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  if (app.busy) return;
  const { body, problem } = joinPayload(read(), els.website.value);
  if (problem) { sayError(COPY[problem.key], problem.field); return; }
  body.answers = answers();
  const missing = unanswered(body.answers);
  if (missing) { sayError(COPY.needAnswer.replace("{label}", () => missing.q.label), `q${missing.q.id}`); return; }
  sayError("");
  app.busy = true;
  els.send.disabled = true;
  els.send.textContent = COPY.sending;
  try {
    const { data } = await api("/api/party/join", { method: "POST", body, timeout: 12000 });
    els.form.reset();
    signedUp(data, data.guest_key);
  } catch (err) {
    sayError(err?.message || COPY.failed, err?.extra?.field);
  } finally {
    app.busy = false;
    els.send.disabled = false;
    els.send.textContent = COPY.send;
  }
});
// Back in line: one tap, the same person with the details they gave (POST /api/party/rejoin). If
// they are somehow still in line, the server says where, in words.
els.again.addEventListener("click", async () => {
  if (app.busy || !app.key) return;
  app.busy = true;
  els.again.disabled = true;
  try {
    const { data } = await api("/api/party/rejoin", { method: "POST", body: { guest_key: app.key }, timeout: 12000 });
    clearTimeout(app.timer);
    signedUp(data, data.guest_key);
  } catch (err) {
    if (err?.code === "no_guest") { dropKey(); app.key = null; show("form"); return; }
    if (err?.code === "terms_required") { signAgain(); return; }
    els.refresh.textContent = err?.message || COPY.failed;
    els.refresh.hidden = false;
  } finally {
    app.busy = false;
    els.again.disabled = false;
  }
});
els.forget.addEventListener("click", () => {
  clearTimeout(app.timer);
  dropKey();
  app.key = null;
  els.form.reset();
  show("form");
  els.name.focus();
});
document.addEventListener("visibilitychange", () => { if (!document.hidden && app.key) refresh(); });

// ── On load: is the party on? Then either this phone's place, or the form.
show("loading");
if (!(await festive())) {
  show("off");
} else {
  const key = savedKey();
  // A phone that signed up before: its place again. No connection: say so and try again by itself.
  const resume = async () => {
    try {
      const { data } = await api("/api/party/me", { method: "POST", body: { guest_key: key }, timeout: 10000 });
      if (data?.needs_terms) { signAgain(); return; }
      signedUp(data, key);
    } catch (err) {
      if (err?.code === "no_guest") { dropKey(); show("form"); return; }
      els.loading.textContent = COPY.refreshFailed;
      setTimeout(resume, GUEST_POLL_MS);
    }
  };
  if (key) await resume(); else show("form");
}
