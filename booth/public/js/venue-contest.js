// The quick contest: type, preview, LAUNCH; then the vote link and QR, the flyer, the leaderboard, and the bar's confirmation of the winner.
import { api, h, post } from "/js/common.js";
import { cropper, openPhoto, UNREADABLE } from "/js/flyer.js";
import { qrSvg } from "/js/qr.js";
import { timeLeft } from "/js/venue-format.js";

const PRIZE_NOTE = "(Demo prize, not awarded)";

function defaultEnd() {
  const d = new Date(Date.now() + 7 * 86400000);
  const two = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T23:00`;
}

export function startContest(root, { refresh, say }) {
  const msg = h("p", { class: "v-msg", role: "status" });
  const live = h("div", { class: "card", hidden: true, "data-contest-live": true });
  const field = (label, props) => h("label", { class: "field" }, h("span", {}, label), h("input", { required: true, autocomplete: "off", ...props }));
  const ends = field("Ends, in your bar's time", { name: "ends", type: "datetime-local", value: defaultEnd() });
  const form = h("form", { class: "card v-form", novalidate: true, hidden: true },
    field("Name", { name: "name", maxlength: "60", placeholder: "Love Song Contest" }),
    field("What should they make?", { name: "prompt", maxlength: "140", placeholder: "Make a love song for February" }),
    field("Prize", { name: "prize", maxlength: "80", placeholder: "Dinner for two" }), ends,
    h("p", { class: "v-small" }, "Most votes wins. This is a test, so the prize is marked as a demo and is not awarded."),
    h("button", { class: "btn", type: "submit" }, "Preview"));
  const preview = h("div", { class: "card", hidden: true, "data-contest-preview": true });
  root.append(live, form, preview, msg);
  let current = null;
  let previewing = false;
  let busy = false;

  const act = async (body, done) => {
    if (busy) return false;
    busy = true; say(msg, "Saving.");
    const r = await post("/api/venue/contest", body);
    busy = false;
    say(msg, r.ok ? done : r.message || "That did not save. Check the internet and try again.", !r.ok);
    if (r.ok) refresh();
    return r.ok;
  };

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(form));
    if (Object.values(f).some((v) => !String(v).trim())) { say(msg, "Fill in every box first.", true); return; }
    say(msg, "");
    previewing = true; form.hidden = true; preview.hidden = false;
    const launch = h("button", { class: "btn", type: "button", onclick: async () => { if (await act(f, "Your contest is live.")) { previewing = false; preview.hidden = true; form.reset(); } } }, "Launch");
    preview.replaceChildren(h("h3", {}, f.name), h("p", {}, f.prompt), h("p", {}, `Prize: ${f.prize} ${PRIZE_NOTE}`), h("p", {}, `Most votes wins. Ends ${f.ends.replace("T", " at ")}, your bar's time.`),
      launch, h("button", { class: "btn btn-ghost", type: "button", onclick: () => { previewing = false; preview.hidden = true; form.hidden = false; say(msg, ""); } }, "Go back and edit"));
    launch.focus();
  });

  // The detail (vote address, leaderboard, winner) comes from the bar's own route, at most every 10 seconds.
  let detail = null, detailAt = 0, drawn = "", cropping = false;
  const drawDetail = (c, v, now) => {
    const key = JSON.stringify([v.id, v.over, v.has_flyer, v.vote_url, v.entries, v.winner]);
    if (cropping || key === drawn) return; // a new vote never wipes a picture being placed
    drawn = key;
    const parts = [];
    if (v.vote_url) {
      parts.push(h("p", {}, "Voters scan this, or type the address:"), qrSvg(v.vote_url, "QR code to the voting page"), h("p", { class: "v-small", "data-vote-url": true }, v.vote_url));
    }
    const picture = h("input", { type: "file", accept: "image/*", hidden: true, "aria-label": "Choose a flyer picture" });
    const flyerMsg = h("p", { class: "v-small", role: "status" });
    const stopCrop = () => { cropping = false; crop.replaceChildren(); picture.value = ""; drawn = ""; detailAt = 0; };
    const crop = h("div", {});
    picture.addEventListener("change", async () => {
      const file = picture.files?.[0];
      if (!file) return;
      say(flyerMsg, "Getting the picture ready.");
      const photo = await openPhoto(file);
      if (!photo) { picture.value = ""; say(flyerMsg, UNREADABLE, true); return; }
      cropping = true;
      say(flyerMsg, "Drag the picture to choose what shows.");
      crop.replaceChildren(cropper(photo, { h, onSkip: () => { stopCrop(); say(flyerMsg, ""); }, onUse: async (blob) => {
        if (!blob) { say(flyerMsg, UNREADABLE, true); return; }
        say(flyerMsg, "Saving.");
        const r = await api(`/api/venue/flyer?contest=${encodeURIComponent(v.id)}`, { method: "POST", headers: { "content-type": "image/jpeg" }, body: blob });
        say(flyerMsg, r.ok ? "Flyer saved." : r.message || "That did not save. Try again.", !r.ok);
        if (r.ok) stopCrop();
      } }));
    });
    if (!v.over) {
      parts.push(h("img", { class: "v-flyer", alt: "Your contest flyer", src: `/api/contest/flyer?contest=${encodeURIComponent(v.id)}&v=${v.has_flyer ? 1 : 0}-${Date.now()}` }),
        h("button", { class: "btn btn-ghost", type: "button", onclick: () => picture.click() }, v.has_flyer ? "Change the flyer picture" : "Add a flyer picture"), picture, crop, flyerMsg);
    }
    if (v.entries.length) {
      parts.push(h("div", { class: "v-board" }, h("h4", {}, "Leaderboard"), h("ol", {}, ...v.entries.slice(0, 10).map((e) => h("li", {}, `${e.title} by ${e.name}: ${e.votes} ${e.votes === 1 ? "vote" : "votes"}`)))));
    }
    if (v.over && v.winner) {
      const w = v.winner;
      const line = h("p", { class: "v-winner", "data-winner": true }, `${w.confirmed ? "Winner" : "Leading when voting closed"}: ${w.title} by ${w.name}, ${w.votes} ${w.votes === 1 ? "vote" : "votes"}.`);
      parts.push(line);
      if (!w.confirmed) parts.push(h("button", { class: "btn", type: "button", "data-confirm-winner": true, onclick: async () => { if (await act({ confirm: v.id }, "Winner confirmed.")) { drawn = ""; detailAt = 0; } } }, "Confirm winner"));
    } else if (v.over) parts.push(h("p", {}, "Voting is over. Nobody entered, so there is no winner."));
    extra.replaceChildren(...parts);
  };
  const extra = h("div", { "data-contest-extra": true });
  live.append(extra);

  return {
    async update(r) {
      const c = r.contest;
      const running = c?.status === "live";
      live.hidden = !c;
      form.hidden = running || previewing;
      if (running && previewing) { previewing = false; preview.hidden = true; }
      if (!c) { current = null; return; }
      if (current !== `${c.id}|${c.status}`) {
        current = `${c.id}|${c.status}`; detail = null; detailAt = 0; drawn = "";
        let sure = false;
        const end = h("button", { class: "btn btn-ghost", type: "button", onclick: () => {
          if (!sure) { sure = true; end.textContent = "Tap again to end it now"; return; }
          act({ end: c.id }, "The contest is over.");
        } }, "End contest now");
        live.replaceChildren(h("h3", {}, running ? c.name : `Last contest: ${c.name}`), h("p", {}, c.prompt), h("p", {}, `Prize: ${c.prize_text}`), h("p", { "data-contest-count": true }), ...(running ? [end] : []), extra);
      }
      live.querySelector("[data-contest-count]").textContent = `${c.entries} ${c.entries === 1 ? "entry" : "entries"}, ${c.votes} ${c.votes === 1 ? "vote" : "votes"}. ${running ? timeLeft(c.ends_at, r.now) : "Ended"}.`;
      if (Date.now() - detailAt > 10000) {
        detailAt = Date.now();
        const d = await api("/api/venue/contest");
        if (d.ok && d.contest) { detail = d.contest; drawDetail(c, detail, r.now); }
      }
    },
  };
}
