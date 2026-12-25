// The Team page (#/team), owners only: who can sign in, what each person can do, invite someone, change a role, switch access off.
import { h } from "/js/common.js";
import { $, act, ago, ask, load, pill } from "/js/admin-ui.js";

export const SHORT = { hq_owner: "Owner", hq_support: "Support", hq_viewer: "Viewer", venue_owner: "Bar owner", venue_manager: "Bar manager" };

function roleOptions(r, chosen) {
  return r.roles.map((x) => h("option", { value: x.id, selected: x.id === chosen }, SHORT[x.id]));
}
const venueOptions = (r, chosen) => r.venues.map((v) => h("option", { value: v.id, selected: v.id === chosen }, v.name));

// The one-time link, shown only when the email could not go out.
function showLink(box, link) {
  const input = h("input", { type: "text", readOnly: true, value: link, "aria-label": "One-use link", onfocus: (e) => e.target.select() });
  box.replaceChildren(h("div", { class: "a-field" }, h("span", {}, "Send this link yourself. It works once, for three days."), input));
  input.focus();
}

function inviteForm(r, draw) {
  const role = h("select", { name: "role", "aria-label": "Role" }, roleOptions(r, "hq_viewer"));
  const venue = h("select", { name: "venue", "aria-label": "Bar" }, venueOptions(r));
  const venueField = h("label", { class: "a-field", hidden: true }, "Bar", venue); // hidden whole: no "Bar" heading over nothing
  const name = h("input", { name: "name", type: "text", maxlength: "80", autocomplete: "off", required: true });
  const email = h("input", { name: "email", type: "email", maxlength: "254", autocomplete: "off", required: true });
  const words = h("p", { class: "a-soft", "data-role-words": "" });
  const linkBox = h("div", { "data-link": "" });
  const sync = () => { venueField.hidden = !role.value.startsWith("venue_"); words.textContent = r.roles.find((x) => x.id === role.value).words; };
  role.addEventListener("change", sync);
  sync();
  const form = h("form", { class: "a-stack", "data-invite": "", onsubmit: async (e) => {
    e.preventDefault();
    linkBox.replaceChildren();
    const res = await act("/api/admin/team/invite", { name: name.value, email: email.value, role: role.value, venue_id: role.value.startsWith("venue_") ? venue.value : undefined });
    if (res.ok) { name.value = ""; email.value = ""; if (res.link) showLink(linkBox, res.link); await draw(); }
  } },
  h("h3", {}, "Invite someone"),
  h("div", { class: "a-row" }, h("label", { class: "a-field" }, "Name", name), h("label", { class: "a-field" }, "Email", email), h("label", { class: "a-field" }, "Role", role), venueField),
  words,
  h("div", { class: "a-row" }, h("button", { class: "btn btn-small", type: "submit" }, "Send invite")),
  linkBox);
  return form;
}

function pendingRow(p, draw) {
  return h("li", { class: "a-team-row", "data-pending": p.id }, h("div", {}, h("b", {}, p.name), h("p", { class: "a-soft" }, `${p.email} · ${SHORT[p.role]}${p.venue_name ? ` · ${p.venue_name}` : ""}`),
    h("p", { class: "a-soft" }, `${p.kind === "reset" ? "New sign-in link" : "Invited"} ${ago(p.created_at)} · email ${p.mail_status === "accepted" ? "sent" : p.mail_status || "not sent"}`)),
  h("button", { class: "btn btn-small btn-ghost", type: "button", onclick: async () => { if ((await act("/api/admin/team/cancel", { id: p.id })).ok) await draw(); } }, "Cancel"));
}

function memberRow(m, r, draw) {
  const me = m.id === r.me.id;
  const venueSel = h("select", { "aria-label": `Bar for ${m.name}`, hidden: true }, venueOptions(r, m.venue_id));
  const save = h("button", { class: "btn btn-small", type: "button", hidden: true }, "Save role");
  const role = h("select", { "aria-label": `Role for ${m.name}`, disabled: me || !m.active, onchange: async (e) => {
    // A bar role needs its bar picked first: show the bar menu and wait for Save, never guess a bar.
    const bar = e.target.value.startsWith("venue_");
    venueSel.hidden = !bar;
    save.hidden = !bar;
    if (!bar) { await act("/api/admin/team/role", { id: m.id, role: e.target.value }); await draw(); }
  } }, roleOptions(r, m.role));
  save.addEventListener("click", async () => { if ((await act("/api/admin/team/role", { id: m.id, role: role.value, venue_id: venueSel.value })).ok) await draw(); });
  const linkBox = h("div", {});
  return h("li", { class: "a-team-row", "data-member": m.email }, h("div", {},
    h("b", {}, m.name, me ? " (you)" : ""), " ", m.active ? "" : pill("down", "Access off"),
    h("p", { class: "a-soft" }, `${m.email}${m.venue_name ? ` · ${m.venue_name}` : ""}`),
    h("p", { class: "a-soft" }, m.last_login_at ? `Last signed in ${ago(m.last_login_at)}` : "Has not signed in yet"),
    m.role.startsWith("hq_") && h("p", { class: "a-soft", "data-second": m.second_on ? "on" : "off" }, m.second_on ? "Second step: set up" : "Second step: not set up yet (done at their next sign-in)"), linkBox),
  h("div", { class: "a-row" }, role, venueSel, save,
    !me && m.active && h("button", { class: "btn btn-small btn-ghost", type: "button", onclick: async () => {
      const res = await act("/api/admin/team/link", { id: m.id });
      if (res.ok && res.link) showLink(linkBox, res.link);
      if (res.ok) await draw();
    } }, "New sign-in link"),
    !me && m.active && m.role.startsWith("hq_") && h("button", { class: "btn btn-small btn-ghost", type: "button", onclick: async () => {
      if (!(await ask({ title: `Reset ${m.name}'s second step?`, text: "Their phone app stops working and they are signed out. They set it up again at their next sign-in.", yes: "Reset second step" }))) return;
      if ((await act("/api/admin/team/second-step", { id: m.id })).ok) await draw();
    } }, "Reset second step"),
    !me && h("button", { class: "btn btn-small btn-ghost", type: "button", onclick: async () => {
      if (m.active && !(await ask({ title: `Remove ${m.name}'s access?`, text: "They are signed out at their next click. You can give it back later.", yes: "Remove access" }))) return;
      if ((await act("/api/admin/team/access", { id: m.id, active: !m.active })).ok) await draw();
    } }, m.active ? "Remove access" : "Give access back")));
}

export async function teamPage(box) {
  const pending = h("ul", { class: "a-team" });
  const members = h("ul", { class: "a-team" });
  const slot = h("div", {});
  box.replaceChildren(h("div", { class: "a-stack" }, h("h2", {}, "Team"), h("p", { class: "a-soft" }, "Everyone who can sign in to headquarters or a bar's dashboard. Passwords are only ever typed by the person."), slot,
    h("h3", {}, "Waiting to join"), pending, h("h3", {}, "On the team"), members));
  let formFor = null;
  async function draw() {
    const r = await load("/api/admin/team");
    if (!r) return;
    $("[data-team-link]").hidden = false;
    if (!formFor) { formFor = inviteForm(r, draw); slot.replaceChildren(formFor); }
    pending.replaceChildren(...(r.pending.length ? r.pending.map((p) => pendingRow(p, draw)) : [h("li", { class: "a-soft" }, "Nobody is waiting.")]));
    members.replaceChildren(...r.members.map((m) => memberRow(m, r, draw)));
  }
  await draw();
}
