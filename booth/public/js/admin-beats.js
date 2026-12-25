// The Beats page (#/beats): every beat, the promise the bar made when it sent it, and the yes or no. A bar's beat plays nowhere
// until someone here approves it. Owners and support decide; a viewer can listen.
import { h } from "/js/common.js";
import { act, ask, load, pill, when } from "/js/admin-ui.js";

const STATE = { waiting: ["watch", "Waiting"], approved: ["good", "Approved"], refused: ["down", "Refused"], taken_down: ["down", "Taken down"] };
const ACTIONS = { waiting: [["approve", "Approve"], ["refuse", "Refuse"]], approved: [["take_down", "Take down"]], refused: [["approve", "Approve"]], taken_down: [["approve", "Approve again"]] };
const ASK = {
  refuse: { title: "Refuse this beat?", text: "It will not play anywhere. The bar sees your reason.", yes: "Refuse", input: "Why" },
  take_down: { title: "Take this beat down?", text: "No new recording can use it from now. Songs already recorded over it stay as they are. The bar sees your reason.", yes: "Take down", input: "Why" },
};

export async function beatsPage(box) {
  const list = h("ul", { class: "a-team" });
  const about = h("p", { class: "a-soft" }, "A beat a bar sends plays nowhere until you approve it. Listen first.");
  let shown = "";

  async function decide(beat, action) {
    let reason;
    if (ASK[action]) {
      reason = await ask(ASK[action]);
      if (!reason) return;
    }
    await act("/api/admin/beat", { beat_id: beat.id, action, reason });
    await read();
  }

  const row = (b, canDecide) => {
    const [tone, word] = STATE[b.status] || ["watch", "No rights record"];
    return h("li", { class: "a-team-row", "data-beat": b.id, "data-status": b.status || "none" },
      h("div", {}, h("b", {}, b.name), " ", pill(tone, word),
        h("p", { class: "a-soft" }, [b.genre, b.bpm ? `${b.bpm} BPM` : "", b.venue_name ? `from ${b.venue_name}` : "from Top Barz"].filter(Boolean).join(" · ")),
        b.statement ? h("p", { class: "a-soft" }, `${b.agreed_email ? `${b.agreed_email} agreed` : "Agreed"} ${b.agreed_at ? when(b.agreed_at) : ""}: ${b.statement}`) : "",
        b.reason ? h("p", { class: "a-soft" }, `Reason: ${b.reason}`) : "",
        b.has_file ? h("audio", { controls: true, preload: "none", src: `/api/admin/beat?id=${encodeURIComponent(b.id)}`, "aria-label": `Play ${b.name}` }) : h("p", { class: "a-soft" }, "No sound file.")),
      canDecide ? h("div", { class: "a-row" }, (ACTIONS[b.status] || []).map(([action, label]) =>
        h("button", { class: `btn btn-small${action === "approve" ? "" : " btn-ghost"}`, type: "button", "data-action": action, onclick: () => decide(b, action) }, label))) : "");
  };

  async function read() {
    const r = await load("/api/admin/beat");
    if (!r) return;
    const next = JSON.stringify([r.beats, r.can_decide]);
    if (next === shown) return; // redrawing would stop a beat that is playing
    shown = next;
    list.replaceChildren(...(r.beats.length ? r.beats.map((b) => row(b, r.can_decide)) : [h("li", { class: "a-soft" }, "No beats yet.")]));
  }

  box.replaceChildren(h("div", { class: "a-stack" }, h("h2", {}, "Beats"), about, list));
  await read();
  return read;
}
