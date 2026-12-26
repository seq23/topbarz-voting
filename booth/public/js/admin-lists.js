// All songs, and all locations. Also the one song row and the one location card the booth page shows.
import { h, post } from "/js/common.js";
import { act, ask, dollars, load, toast, when } from "/js/admin-ui.js";
import { clockLabel } from "/js/venue-format.js";

const MAIL = { accepted: "Sent", team_only: "Not sent (test mode, team only)", unconfigured: "Not sent (email is not set up)", failed: "Not delivered", cap: "Not sent (daily test limit)", waiting_upload: "Waiting for the upload", sending: "Sending" };
const REASONS = ["Customer asked for help", "Checking sound quality", "Checking a reported song"];

export function songRow(s, again) {
  const player = h("div");
  const play = async () => {
    const reason = s.visibility === "public" ? null : await ask({ title: "This song is private", text: "Your name and the reason are written down.", choices: REASONS, yes: "Play it" });
    if (s.visibility !== "public" && !reason) return;
    const r = await post("/api/admin/listen", { take: s.take, reason });
    if (!r.ok) return toast(r.message || "That did not work. Try again.", true);
    const el = h("audio", { controls: true, src: r.url });
    player.replaceChildren(el);
    el.play().catch(() => {});
  };
  return h("li", { "data-song": s.take }, h("b", {}, s.title || "Untitled"), h("p", {}, `${s.name || "Someone"} at ${s.booth_name}, ${when(s.created_at)}`),
    h("p", { class: "a-soft" }, [s.beat || "No beat", s.duration_ms ? `${Math.round(s.duration_ms / 1000)} seconds` : null, s.contest, `${s.votes} vote${s.votes === 1 ? "" : "s"}`, `Played by the team ${s.team_plays} time${s.team_plays === 1 ? "" : "s"}`, s.visibility === "public" ? "Public" : "Private"].filter(Boolean).join(". ")),
    h("p", { "data-delivery": "" }, `${s.uploaded ? "Uploaded" : "UPLOAD NOT FINISHED"}. Email: ${s.delivered_at ? "Sent" : MAIL[s.email_status] || "Not asked for"}.`),
    h("div", { class: "a-row" }, s.uploaded && h("button", { class: "link-btn", type: "button", onclick: play }, "Play"), !s.uploaded && h("button", { class: "link-btn", type: "button", onclick: () => act("/api/admin/command", { booth: s.slug, type: "retry_uploads" }).then(again) }, "Retry upload"),
      h("button", { class: "link-btn", type: "button", onclick: () => act("/api/admin/song", { take: s.take, action: "resend" }).then(again) }, "Resend"), s.visibility === "public" && h("button", { class: "link-btn", type: "button", onclick: () => act("/api/admin/song", { take: s.take, action: "hide" }).then(again) }, "Hide from public page"), s.featured ? h("button", { class: "link-btn", type: "button", "data-unfeature": "", onclick: () => act("/api/admin/song", { take: s.take, action: "unfeature" }).then(again) }, "Stop featuring")
        : s.featurable && h("button", { class: "link-btn", type: "button", "data-feature": "", onclick: () => act("/api/admin/song", { take: s.take, action: "feature" }).then(again) }, "Feature at its bar"),
      h("a", { href: `#/booth/${s.slug}/activity` }, "Open the visit")), s.featured ? h("p", { "data-featured": "" }, "Featured on its bar's contest page.") : null, player);
}

export async function songsPage(box, { query }) {
  const f = { booth: "", status: "", search: "", beat: "", contest: "", from: "", to: "" };
  const list = h("div"), bar = h("div", { class: "a-controls" });
  let booths = null, timer;
  async function draw() {
    const q = new URLSearchParams({ view: query().get("view") });
    for (const [k, v] of Object.entries(f)) if (v) q.set(k, v);
    const r = await load(`/api/admin/songs?${q}`);
    if (!r) return;
    if (!booths) {
      booths = (await load(`/api/admin/overview?${query()}`))?.booths || [];
      const pick = (label, key, options) => h("label", { class: "a-pick" }, h("span", {}, label), h("select", { "aria-label": label, onchange: (e) => { f[key] = e.target.value; draw(); } }, [["", "All"], ...options].map(([v, t]) => h("option", { value: v }, t))));
      const day = (label, key) => h("label", { class: "a-pick" }, h("span", {}, label), h("input", { type: "date", onchange: (e) => { f[key] = e.target.value; draw(); } }));
      bar.replaceChildren(h("label", { class: "a-pick" }, h("span", {}, "Search"), h("input", { type: "search", oninput: (e) => { f.search = e.target.value; clearTimeout(timer); timer = setTimeout(draw, 300); } })), pick("Status", "status", [["upload", "Failed uploads"], ["undelivered", "Never delivered"], ["public", "Public"]]),
        pick("Booth", "booth", booths.map((b) => [b.slug, b.name])), pick("Beat", "beat", r.filters.beats.map((b) => [b.id, b.name])), pick("Contest", "contest", r.filters.contests.map((c) => [c.id, c.name])), day("From", "from"), day("To", "to"));
    }
    list.replaceChildren(r.songs.length ? h("ul", { class: "a-songs" }, r.songs.map((s) => songRow(s, draw))) : h("p", {}, "No songs match."));
  }
  box.replaceChildren(h("div", { class: "a-stack" }, h("h2", {}, "All songs"), bar, list));
  await draw();
}

const FIELDS = [["address", "Address"], ["open_hours", "Open hours"], ["booth_spot", "Where the booth sits"], ["access_notes", "How to reach the outlet, breaker and router"], ["wifi_name", "Wi-Fi name"], ["wifi_manager", "Who manages the Wi-Fi"], ["installed_on", "Installed on"], ["equipment", "Equipment and serial numbers"], ["warranty", "Warranty and last service"], ["notes", "Notes"]];
const BANK = { not_connected: "Not connected", more_info_needed: "Needs more information", ready: "Ready", paid: "Paid", failed: "Failed" };
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
// The week that down alerts wait for. An empty pair of boxes is a closed day; a closing time past midnight is the next morning.
function dayRows(hours) {
  const rows = DAYS.map((name, weekday) => {
    const set = hours.find((d) => d.weekday === weekday);
    const box = (edge, value) => h("input", { type: "time", value: value || "", "aria-label": `${name} ${edge}` });
    return { weekday, name, open: box("opens", set?.open), close: box("closes", set?.close) };
  });
  const nodes = rows.map((r) => h("div", { class: "a-hours", "data-day": String(r.weekday) }, h("b", {}, r.name), h("label", { class: "a-field" }, "Opens", r.open), h("label", { class: "a-field" }, "Closes", r.close)));
  // The box to fill when the hours are refused: the empty half of a day, or else Sunday's opening.
  const missing = () => {
    const half = rows.find((r) => !r.open.value !== !r.close.value) || rows[0];
    return half.open.value ? half.close : half.open;
  };
  return { nodes, missing, read: () => rows.map((r) => ({ weekday: r.weekday, open: r.open.value, close: r.close.value })) };
}

function hoursForm(v, onsend) {
  const days = dayRows(v.hours);
  // novalidate: WebKit refused to submit a week whose boxes had just been emptied, so the hours could not be cleared. The server checks the week.
  return h("details", { "data-hours": true }, h("summary", {}, "Set opening hours (sales and alerts)"), h("form", { class: "a-form", novalidate: true, onsubmit: (e) => { e.preventDefault(); document.activeElement?.blur(); onsend(days.read()); } },
    h("p", { class: "a-soft" }, "The bar's own time. Leave both boxes empty for a closed day. Past midnight is fine: 17:00 to 02:00."),
    days.nodes,
    h("button", { class: "btn btn-small", type: "submit" }, "Save hours")));
}

// The three waits at this booth. Everyone at headquarters reads them; only an owner gets the boxes.
export function waitsCard(waits, booth, role) {
  const boxes = waits.map((w) => [w, h("input", { type: "number", inputmode: "numeric", min: String(w.min), max: String(w.max), step: "1", value: String(w.value), name: w.key })]);
  const save = (e) => {
    e.preventDefault();
    document.activeElement?.blur();
    act("/api/admin/waits", { booth, ...Object.fromEntries(boxes.map(([w, box]) => [w.key, box.value])) });
  };
  return h("section", { "data-waits": "" }, h("h3", {}, "Wait times"),
    role === "hq_owner"
      ? h("form", { class: "a-form", novalidate: true, onsubmit: save }, boxes.map(([w, box]) => h("label", { class: "a-field" }, w.label, box)), h("button", { class: "btn btn-small", type: "submit" }, "Save wait times"))
      : h("dl", { class: "a-facts" }, waits.flatMap((w) => [h("dt", {}, w.label), h("dd", {}, `${w.value}`)])));
}

export function locationCard(v, role, again, open = false) {
  const canEdit = role !== "hq_viewer" && !v.made_up;
  const save = async (body) => { if ((await act("/api/admin/location", { booth: v.slug, ...body })).ok) again(); };
  const person = (c) => h("li", { "data-contact": c.role }, h("b", {}, c.role), c.hidden ? " Contact details are hidden for your account." : h("span", {}, ` ${c.name} `, h("span", { class: "a-row" }, c.phone && h("a", { class: "btn btn-small", href: `tel:${c.phone}` }, `Call ${c.phone}`), c.phone && h("a", { class: "btn btn-small btn-ghost", href: `sms:${c.phone}` }, "Text"), c.email && h("a", { class: "btn btn-small btn-ghost", href: `mailto:${c.email}` }, "Email"))));
  const form = (title, fields, onsend) => { const inputs = fields.map(([k, label, value, kids]) => [k, kids || h("input", { type: "text", value: value || "", maxlength: "1000" }), label]);
    return h("details", {}, h("summary", {}, title), h("form", { class: "a-form", onsubmit: (e) => { e.preventDefault(); document.activeElement?.blur(); onsend(Object.fromEntries(inputs.map(([k, el]) => [k, el.value]))); } }, inputs.map(([, el, label]) => h("label", { class: "a-field" }, label, el)), h("button", { class: "btn btn-small", type: "submit" }, "Save"))); };
  const summary = h("summary", {}, v.name, h("small", {}, ` ${v.city}, ${v.state}${v.made_up ? ". SAMPLE, do not call" : ""}`));
  const week = v.hours.map((d) => `${DAYS[d.weekday].slice(0, 3)} ${clockLabel(d.open)} to ${clockLabel(d.close)}`).join(", ");
  const parts = [v.missing.length > 0 && h("p", { class: "a-warn" }, `Missing ${v.missing.join(" and ")}.`), !v.made_up && !week && h("p", { class: "a-warn" }, "No opening hours set. The booth sells at any time, and a booth page closed by hand is only reported after a full day."), h("ul", { class: "a-list" }, v.contacts.map(person)),
    h("dl", { class: "a-facts" }, [...FIELDS.map(([k, l]) => [l, v[k]]), ["Alerts wait for", week], ["Time zone", v.timezone], ["The bar's share", `${v.venue_share_bps / 100}%`], ["Bank", BANK[v.bank_state]], v.owed_cents !== null && ["Next payout", dollars(Math.max(0, v.owed_cents))]].filter((x) => x && x[1]).map(([k, t]) => h("div", {}, h("dt", {}, k), h("dd", {}, t)))),
    v.address && h("a", { href: `geo:0,0?q=${encodeURIComponent(`${v.address}, ${v.city}, ${v.state}`)}` }, "Get directions"),
    h("h3", {}, "Repairs"), v.repairs.length ? h("ul", { class: "a-list" }, v.repairs.map((r) => h("li", {}, h("time", {}, when(r.created_at)), ` ${r.note} `, h("small", {}, r.by_name || "")))) : h("p", {}, "No repairs written down."),
    canEdit && hoursForm(v, (hours) => save({ hours })),
    canEdit && form("Add or change a contact", [["slot", "Which one", "", h("select", {}, [["main", "Main contact"], ["backup", "Backup contact"], ["after_hours", "After hours"]].map(([k, t]) => h("option", { value: k }, t)))], ["name", "Name"], ["phone", "Phone"], ["email", "Email"]], (contact) => save({ contact })),
    canEdit && form("Change the details", FIELDS.map(([k, l]) => [k, l, v[k]]), (details) => save({ details })), canEdit && form("Write down a repair", [["repair", "What broke, and how it was fixed"]], (r) => save(r))];
  return h("details", { class: "a-place", open, "data-place": v.slug }, summary, parts);
}
function addBarForm(zones, again) {
  const text = (more) => h("input", { type: "text", maxlength: "60", ...more });
  const fields = {
    name: text({ name: "name" }), city: text({ name: "city" }), state: text({ name: "state", maxlength: "2", autocapitalize: "characters" }),
    timezone: h("select", { name: "timezone" }, [["", "Pick one"], ...zones].map(([k, t]) => h("option", { value: k }, t))),
    booth_name: text({ name: "booth_name", maxlength: "40" }),
    price: text({ name: "price", inputmode: "decimal" }), recording_seconds: text({ name: "recording_seconds", inputmode: "numeric" }), share_percent: text({ name: "share_percent", inputmode: "decimal" }),
  };
  const days = dayRows([]);
  const send = h("button", { class: "btn btn-small", type: "submit" }, "Add this bar");
  const field = (label, input) => h("label", { class: "a-field" }, label, input);
  // An empty or odd box goes as null, so the server refuses it by name instead of reading it as zero.
  const number = (el) => (/^\d+(\.\d{1,2})?$/.test(el.value.trim()) ? Number(el.value.trim()) : null);
  // A refusal that names a box is written under that box, and the typing is put there; it goes once the box is changed.
  let marked = null;
  const clear = () => {
    marked?.note.remove();
    marked?.box.removeAttribute("aria-invalid"); marked?.box.removeAttribute("aria-describedby");
    marked = null;
  };
  const beside = (r) => {
    const box = r.field === "hours" ? days.missing() : fields[r.field];
    if (!box) return false;
    const note = h("p", { class: "a-field-error", id: "add-bar-error", role: "alert" }, r.message);
    (box.closest(".a-hours") || box.closest(".a-field")).after(note);
    box.setAttribute("aria-invalid", "true"); box.setAttribute("aria-describedby", note.id);
    marked = { box, note };
    box.scrollIntoView({ block: "center" }); box.focus({ preventScroll: true });
    return true;
  };
  const form = h("form", { class: "a-form", novalidate: true, oninput: (e) => { if (e.target === marked?.box) clear(); }, onsubmit: async (e) => {
    e.preventDefault(); document.activeElement?.blur(); clear(); send.disabled = true;
    const price = number(fields.price);
    const r = await act("/api/admin/add-bar", { ...Object.fromEntries(["name", "city", "state", "timezone", "booth_name"].map((k) => [k, fields[k].value])),
      price_cents: price === null ? null : Math.round(price * 100), recording_seconds: number(fields.recording_seconds), share_percent: number(fields.share_percent), hours: days.read() }, beside);
    send.disabled = false;
    if (r.ok) { form.reset(); again(); }
  } },
    h("p", { class: "a-soft" }, "A new bar starts closed, with sales paused, until you open it."),
    field("Bar's name", fields.name), field("City", fields.city), field("State (two letters)", fields.state), field("Time zone", fields.timezone),
    field("Booth name (also goes in the booth screen's address)", fields.booth_name),
    field("Price of one visit, in dollars", fields.price), field("Song length, in seconds (30 to 120)", fields.recording_seconds),
    field("The bar's share of each sale, in percent", fields.share_percent),
    h("p", { class: "a-soft" }, "The share is of the sale price. Top Barz pays the card fee."),
    h("p", {}, h("b", {}, "Opening hours")), h("p", { class: "a-soft" }, "The bar's own time. Leave both boxes empty for a closed day. Past midnight is fine: 17:00 to 02:00."),
    days.nodes, send);
  return h("details", { "data-add-bar": "" }, h("summary", {}, "Add a bar"), form);
}

export async function locationsPage(box, { query, open }) {
  const list = h("div", { class: "a-stack" });
  const add = h("div", {}); // drawn once, so a redraw of the list never wipes what somebody is typing
  async function draw() {
    const r = await load(`/api/admin/locations?view=${query().get("view")}`);
    if (r && !add.firstChild && r.me.role === "hq_owner" && query().get("view") !== "sample") add.append(addBarForm(r.zones, draw));
    if (r) list.replaceChildren(...r.locations.map((v) => locationCard(v, r.me.role, draw, v.slug === open)));
  }
  box.replaceChildren(h("div", { class: "a-stack" }, h("h2", {}, "All locations"), h("p", { class: "a-soft" }, "Never write a Wi-Fi password here."), add, list));
  await draw();
}
