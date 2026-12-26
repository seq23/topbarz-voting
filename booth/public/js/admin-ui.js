// Small pieces every headquarters screen uses.
import { api, h, post } from "/js/common.js";

export { csv } from "/js/admin-csv.js";

export const $ = (s) => document.querySelector(s);
export const ago = (iso, now = Date.now()) => {
  if (!iso) return "Never";
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  const n = (v, w) => `${v} ${w}${v === 1 ? "" : "s"} ago`;
  return s < 60 ? n(s, "second") : s < 3600 ? n(Math.floor(s / 60), "minute") : s < 86400 ? n(Math.floor(s / 3600), "hour") : n(Math.floor(s / 86400), "day");
};
export const when = (iso) => new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
export const dollars = (c) => (c / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
// "up 20%" in words, never by color alone. Nothing before = nothing to compare.
export function change(now, before) {
  if (before === null || before === undefined) return "";
  if (before === 0) return now === 0 ? "Same as before" : "Up from zero";
  const p = Math.round(((now - before) / before) * 100);
  return p === 0 ? "Same as before" : `${p > 0 ? "Up" : "Down"} ${Math.abs(p)}%`;
}
export const pill = (state, word) => h("span", { class: `a-pill is-${state}` }, word);

// The clock is what notices a dead booth with nobody looking, so its own silence has to show.
export function clockLine(c) {
  const until = "Until it runs again, a down booth is only noticed while this page is open.";
  const state = c.never ? "never" : c.stale ? "stale" : c.ok ? "ok" : "failed";
  const text = { never: `The booth clock has never run. ${until}`, stale: `The booth clock last ran ${ago(c.last_at)}. It should run every 5 minutes. ${until}`, ok: `Booth clock last ran ${ago(c.last_at)}.`, failed: `The booth clock ran ${ago(c.last_at)} but could not finish: ${c.failed.join(", ")}.` }[state];
  return h("p", { class: "a-soft", "data-clock": state }, state !== "ok" && pill("watch", "Check"), state !== "ok" && " ", text);
}
let toastTimer;
export function toast(text, bad = false) {
  const el = $("[data-toast]");
  el.textContent = text;
  el.classList.toggle("is-bad", bad);
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 7000);
}
// ask({ title, text, yes, choices?, input? }) → true | the choice | the words, or null when they back out.
export function ask({ title, text, yes, choices, input, value = "" }) {
  const d = $("[data-dialog]");
  return new Promise((done) => {
    let answer = null;
    const pick = choices && h("select", { id: "ask-pick" }, choices.map((c) => h("option", { value: c }, c)));
    const words = input && h("input", { id: "ask-words", type: "text", maxlength: "200", autocomplete: "off" });
    if (words) words.value = value;
    d.replaceChildren(h("h2", { id: "ask-title" }, title), text ? h("p", {}, text) : "", pick ? h("label", { class: "a-field", for: "ask-pick" }, "Why", pick) : "", words ? h("label", { class: "a-field", for: "ask-words" }, input, words) : "",
      h("div", { class: "a-row" }, h("button", { class: "btn btn-small", type: "button", onclick: () => { answer = pick ? pick.value : words ? words.value.trim() : true; d.close(); } }, yes), h("button", { class: "btn btn-small btn-ghost", type: "button", onclick: () => d.close() }, "Go back")));
    d.onclose = () => done(answer === "" ? null : answer);
    d.showModal();
  });
}
// Sends it; a "are you sure" answer from the server becomes a question, and Yes sends it again confirmed.
// `shown(answer)` returns true when the form has put the words beside its own box; everything else is a toast.
export async function act(path, body, shown) {
  let r = await post(path, body);
  if (["confirm_first", "someone_inside"].includes(r.error) && !body.confirmed && (await ask({ title: r.error === "someone_inside" ? "Someone is in the booth" : "Are you sure?", text: r.message, yes: "Yes, do it" }))) r = await post(path, { ...body, confirmed: true });
  else if (["confirm_first", "someone_inside"].includes(r.error)) return r;
  if (!shown?.(r)) toast(r.message || (r.status === 0 ? "No internet. Nothing was sent." : r.ok ? "Done." : "That did not work. Try again."), !r.ok);
  return r;
}
export async function load(path) {
  const r = await api(path);
  if (r.status === 401) { location.reload(); return null; }
  const err = $("[data-error]");
  err.hidden = r.ok;
  if (!r.ok) { err.textContent = r.status === 0 ? "No internet. These numbers may be old." : r.message || "Could not load this. Trying again."; return null; }
  return r;
}
export function download(filename, text) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
  h("a", { href: url, download: filename }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
