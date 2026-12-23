// The quick contest: type, preview, LAUNCH. P4 adds the flyer, the leaderboard and the winner to this same panel.
import { h, post } from "/js/common.js";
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

  return {
    update(r) {
      const c = r.contest;
      const running = c?.status === "live";
      live.hidden = !c;
      form.hidden = running || previewing;
      if (running && previewing) { previewing = false; preview.hidden = true; }
      if (!c) { current = null; return; }
      if (current !== `${c.id}|${c.status}`) {
        current = `${c.id}|${c.status}`;
        let sure = false;
        const end = h("button", { class: "btn btn-ghost", type: "button", onclick: () => {
          if (!sure) { sure = true; end.textContent = "Tap again to end it now"; return; }
          act({ end: c.id }, "The contest is over.");
        } }, "End contest now");
        live.replaceChildren(h("h3", {}, running ? c.name : `Last contest: ${c.name}`), h("p", {}, c.prompt), h("p", {}, `Prize: ${c.prize_text}`), h("p", { "data-contest-count": true }), ...(running ? [end] : []));
      }
      live.querySelector("[data-contest-count]").textContent = `${c.entries} ${c.entries === 1 ? "entry" : "entries"}, ${c.votes} ${c.votes === 1 ? "vote" : "votes"}. ${running ? timeLeft(c.ends_at, r.now) : "Ended"}.`;
    },
  };
}
