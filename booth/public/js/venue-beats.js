// The bar's beats: what its booth offers, one featured first, and its own uploads, which wait for Top Barz.
import { api, h, post } from "/js/common.js";

const STATUS = { waiting: "Waiting for Top Barz. Guests cannot hear it yet.", approved: "Approved.", refused: "Refused.", taken_down: "Taken down." };
const EVERY_MS = 10000; // so a decision made at Top Barz shows up by itself

export function startBeats(root, { say }) {
  const msg = h("p", { class: "v-msg", role: "status" });
  const list = h("ul", { class: "v-list", "data-beat-list": "" });
  const name = h("input", { name: "name", maxlength: "40", required: true, autocomplete: "off" });
  const genre = h("input", { name: "genre", maxlength: "30", autocomplete: "off" });
  const bpm = h("input", { name: "bpm", inputmode: "numeric", pattern: "[0-9]*", maxlength: "3", autocomplete: "off" });
  const file = h("input", { name: "file", type: "file", accept: "audio/mpeg,.mp3" });
  const agreed = h("input", { name: "agreed", type: "checkbox" });
  const words = h("span", {});
  const send = h("button", { class: "btn btn-ghost", type: "submit" }, "Send to Top Barz");
  let max = 0, drawn = "", read = 0;

  const fail = (r) => say(msg, r.message || "That did not save. Check the internet and try again.", true);
  const change = async (body, done) => {
    say(msg, "Saving.");
    const r = await post("/api/venue/beats", body);
    if (!r.ok) return fail(r);
    say(msg, done);
    await load();
  };

  const form = h("form", { class: "v-form", novalidate: true, hidden: true, onsubmit: async (e) => {
    e.preventDefault();
    const picked = file.files[0];
    if (!picked) return say(msg, "Choose the MP3 file first.", true);
    if (max && picked.size > max) return say(msg, "That file is too big. Use an MP3 under 15 MB.", true);
    if (!agreed.checked) return say(msg, "Tick the box about rights first.", true);
    send.disabled = true;
    say(msg, "Sending. This can take a minute.");
    const q = new URLSearchParams({ name: name.value, genre: genre.value, bpm: bpm.value, agreed: "1" });
    const r = await api(`/api/venue/beat?${q}`, { method: "POST", headers: { "content-type": "audio/mpeg" }, body: picked });
    send.disabled = false;
    if (!r.ok) return fail(r);
    form.reset();
    say(msg, "Sent. It stays off until Top Barz approves it.");
    await load();
  } },
  h("h3", {}, "Add your own beat"),
  h("label", { class: "field" }, h("span", {}, "Name of the beat"), name),
  h("label", { class: "field" }, h("span", {}, "Style (optional)"), genre),
  h("label", { class: "field" }, h("span", {}, "BPM (optional)"), bpm),
  h("label", { class: "field" }, h("span", {}, "The MP3 file (under 15 MB)"), file),
  h("label", { class: "v-check" }, agreed, words),
  send);

  const item = (b) => {
    const playable = b.on && b.status === "approved";
    const player = b.has_file ? h("audio", { controls: true, preload: "none", src: `/api/venue/beat?id=${encodeURIComponent(b.id)}`, "aria-label": `Hear ${b.name}` }) : h("p", { class: "v-small" }, "Stand-in drums. No file yet.");
    const where = b.status === "approved" ? (b.on ? (b.featured ? "On your booth, shown first." : "On your booth.") : "Off at your booth.") : b.reason ? `Why: ${b.reason}` : "";
    return h("li", { class: "v-beat", "data-beat": b.id, "data-status": b.status },
      h("p", {}, h("b", {}, b.name), " ", h("span", { class: "v-small" }, [b.genre, b.bpm && `${b.bpm} BPM`, b.own ? "yours" : "from Top Barz"].filter(Boolean).join(", "))),
      h("p", { class: "v-small" }, `${STATUS[b.status]} ${where}`.trim()),
      player,
      b.status === "approved" && h("div", { class: "v-row" },
        h("button", { class: "btn btn-small btn-ghost", type: "button", "data-action": "switch", "aria-label": `${b.on ? "Switch off" : "Switch on"} ${b.name}`, onclick: () => change({ beat_id: b.id, active: !b.on }, b.on ? "Switched off." : "Switched on.") }, b.on ? "Switch off" : "Switch on"),
        playable && h("button", { class: "btn btn-small btn-ghost", type: "button", "data-action": "feature", "aria-label": `${b.featured ? "Stop showing first" : "Show first"}: ${b.name}`, onclick: () => change({ beat_id: b.id, featured: !b.featured }, b.featured ? "No beat is shown first now." : `${b.name} is shown first.`) }, b.featured ? "Stop showing first" : "Show first")));
  };

  async function load() {
    read = Date.now();
    const r = await api("/api/venue/beats");
    if (!r.ok) { drawn = ""; return list.replaceChildren(h("li", {}, "We could not check your beats just now. Trying again.")); }
    max = r.max_bytes;
    words.textContent = ` ${r.statement}`;
    form.hidden = !r.can_upload;
    const key = JSON.stringify(r.beats);
    if (key === drawn) return;
    drawn = key;
    list.replaceChildren(...(r.beats.length ? r.beats.map(item) : [h("li", {}, "No beats yet. Your booth cannot record until one is approved and switched on.")]));
  }

  root.append(h("div", { class: "card" }, h("p", { class: "v-small" }, "What a guest can pick on your booth."), list, msg, form));
  return { update() { if (Date.now() - read >= EVERY_MS) load(); } };
}
