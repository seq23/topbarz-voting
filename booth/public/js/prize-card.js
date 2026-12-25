// The standings, winner and prize of one contest, for the bar (its own) and headquarters (sponsored challenges). `send(body)` posts one
// change and answers {ok, message}; `hold(on)` keeps the page from redrawing while a reason is being typed.
import { h } from "/js/common.js";

const votes = (n) => `${n} ${n === 1 ? "vote" : "votes"}`;
const when = (iso) => new Date(iso).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const FAILED = "That did not save. Check the internet and try again.";

export function contestOutcome(v, { send, hold, confirms }) {
  const msg = h("p", { class: "v-msg is-bad", role: "status" });
  const tap = (label, body, attrs, after) => h("button", { class: "btn btn-ghost", type: "button", ...attrs, onclick: async (e) => {
    const button = e.currentTarget;
    button.disabled = true; msg.textContent = "";
    const r = await send(body());
    if (r.ok) { after?.(); return; }
    button.disabled = false; msg.textContent = r.message || FAILED;
  } }, label);

  const disqualify = (entry) => {
    const box = h("div", { class: "v-dq" });
    const open = h("button", { class: "btn btn-ghost", type: "button", "data-disqualify": entry.id, onclick: () => {
      hold(true); msg.textContent = "";
      const reason = h("input", { maxlength: "200", autocomplete: "off" });
      box.replaceChildren(h("label", { class: "field" }, h("span", {}, `Why is ${entry.title} out? This is kept on record.`), reason),
        tap("Take it out of the contest", () => ({ disqualify: entry.id, reason: reason.value }), { "data-disqualify-go": true }, () => hold(false)),
        h("button", { class: "btn btn-ghost", type: "button", onclick: () => { hold(false); msg.textContent = ""; box.replaceChildren(open); } }, "Keep it in"));
      reason.focus();
    } }, "Disqualify");
    box.append(open);
    return box;
  };

  const parts = [];
  if (v.featured && v.can_feature !== undefined && !v.earlier) {
    parts.push(h("p", { "data-featured-line": true }, `Featured at the top of your contest page: ${v.featured.title} by ${v.featured.name}.`),
      h("p", { class: "v-small" }, "Featuring a song is not permission to use it in ads."));
    if (v.can_feature) parts.push(tap("Stop featuring it", () => ({ feature: null }), { "data-unfeature": true }));
  }
  if (v.entries.length) {
    parts.push(h("div", { class: "v-board" }, h("h4", {}, "Leaderboard"), h("ol", {}, ...v.entries.slice(0, 10).map((e) =>
      h("li", {}, h("span", {}, `${e.title} by ${e.name}: ${votes(e.votes)}`),
        v.can_feature && v.featured?.entry_id !== e.id && tap("Feature this song", () => ({ feature: e.id }), { "data-feature": e.id }), disqualify(e))))));
  }
  const w = v.winner;
  if (v.over && w) {
    const sure = w.confirmed || !confirms;
    parts.push(h("p", { class: "v-winner", "data-winner": true }, `${sure ? "Winner" : "Leading when voting closed"}: ${w.title} by ${w.name}, ${votes(w.votes)}.`));
    if (!sure) parts.push(tap("Confirm this winner", () => ({ confirm: v.id }), { "data-confirm-winner": true }));
  } else if (v.over && !v.prize) {
    parts.push(h("p", {}, v.entries.length ? "Voting is over. No votes were cast, so there is no winner."
      : v.disqualified.length ? "Voting is over. No entry is left in the running, so there is no winner." : "Voting is over. Nobody entered, so there is no winner."));
  }
  if (v.prize) {
    const given = v.prize.status === "handed_over";
    parts.push(h("p", { "data-prize-line": true }, `Prize: ${v.prize_text}. ${given ? `Handed over ${when(v.prize.at)}, marked by ${v.prize.by}.` : "Not handed over yet."}`),
      h("p", { class: "v-small" }, "The booth does not pay or hand out a real prize yet."),
      given ? tap("Undo: not handed over yet", () => ({ prize_status: "owed" }), { "data-prize": "owed" })
        : tap("Mark as handed over", () => ({ prize_status: "handed_over" }), { "data-prize": "handed_over" }));
  }
  if (v.disqualified.length) {
    parts.push(h("div", { class: "v-board" }, h("h4", {}, "Out of the running"), h("ul", { "data-out": true }, ...v.disqualified.map((d) =>
      h("li", {}, `${d.title} by ${d.name}. Reason: ${d.reason}`)))));
  }
  parts.push(msg);
  return parts;
}
