// The Activity page (#/activity), owners and support: who did what and when, newest first, from the audit log nobody can edit.
import { h } from "/js/common.js";
import { $, ago, load, when } from "/js/admin-ui.js";

const WORDS = {
  login: "Signed in", password_ok: "Password accepted", login_failed: "Wrong password or code", second_step_failed: "Wrong second-step code",
  second_step_enrolled: "Set up the second step", second_step_reset: "Reset someone's second step", invite_accepted: "Joined the team",
  password_reset: "Set a new password", team_invite: "Invited someone", team_role: "Changed a role", team_revoke: "Removed access", team_restore: "Gave access back",
  team_cancel: "Cancelled an invite", team_link: "Made a new sign-in link", contest_entry_disqualified: "Took a song out of a contest", song_featured: "Featured a song", song_unfeatured: "Stopped featuring a song", contest_prize_marked: "Moved a contest prize", brand_launched: "Launched a brand challenge", brand_ended: "Ended a brand challenge",
  customer_export: "Downloaded the customer list", customer_erased: "Deleted a customer's details",
  beat_uploaded: "Sent in a beat", beat_switched: "Switched a beat on or off", beat_featured: "Picked the beat shown first", beat_approved: "Approved a beat",
  beat_refused: "Refused a beat", beat_taken_down: "Took a beat down",
};
const say = (a) => WORDS[a] || a.replace(/_/g, " ");

function row(r) {
  const bits = [r.target && `on ${r.target}`, r.reason && `reason: ${r.reason}`, r.detail && Object.entries(r.detail).map(([k, v]) => `${k.replace(/_/g, " ")} ${v}`).join(", ")].filter(Boolean).join(" · ");
  return h("li", { class: "a-team-row", "data-action": r.action }, h("div", {}, h("b", {}, say(r.action)), " ", h("span", { class: "a-soft" }, `by ${r.who}`),
    bits && h("p", { class: "a-soft" }, bits)), h("p", { class: "a-soft", title: when(r.at) }, ago(r.at)));
}

export async function auditPage(box) {
  const list = h("ul", { class: "a-team" });
  const more = h("button", { class: "btn btn-small btn-ghost", type: "button", hidden: true }, "Older");
  const action = h("select", { class: "a-select", "aria-label": "Show only this action" });
  const actor = h("select", { class: "a-select", "aria-label": "Show only this person" });
  let cursor = null, filled = false;
  async function draw(append) {
    const q = new URLSearchParams();
    if (action.value) q.set("action", action.value);
    if (actor.value) q.set("actor", actor.value);
    if (append && cursor) q.set("before", String(cursor));
    const r = await load(`/api/admin/audit?${q}`);
    if (!r) return;
    $("[data-audit-link]").hidden = false;
    if (!filled) {
      filled = true;
      action.replaceChildren(h("option", { value: "" }, "Every action"), ...r.actions.map((a) => h("option", { value: a }, say(a))));
      actor.replaceChildren(h("option", { value: "" }, "Everyone"), ...r.people.map((p) => h("option", { value: p.id }, p.name)));
    }
    const rows = r.rows.map(row);
    if (append) list.append(...rows); else list.replaceChildren(...(rows.length ? rows : [h("li", { class: "a-soft" }, "Nothing matches.")]));
    cursor = r.next;
    more.hidden = !r.next;
  }
  for (const s of [action, actor]) s.addEventListener("change", () => draw(false));
  more.addEventListener("click", () => draw(true));
  box.replaceChildren(h("div", { class: "a-stack" }, h("h2", {}, "Activity"), h("p", { class: "a-soft" }, "Every sign-in and every change made at headquarters. It cannot be edited."),
    h("div", { class: "a-row" }, action, actor), list, more));
  await draw(false);
}
