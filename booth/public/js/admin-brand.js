// HQ's sponsored challenges: launch one at chosen booths, end it, get its sponsor report link. Test mode: the prize is for show, and the
// sponsor name is a placeholder you type. The server checks everything again; this page only asks.
import { api, h, post, showTestLabel } from "/js/common.js";
import { contestOutcome } from "/js/prize-card.js";
import { dollarsToCents } from "/js/venue-format.js";

showTestLabel();
const root = document.querySelector("[data-brand]");
const msg = h("p", { class: "v-msg", role: "status" });
const say = (text, bad) => { msg.textContent = text; msg.classList.toggle("is-bad", Boolean(bad)); };
const field = (label, props) => h("label", { class: "field" }, h("span", {}, label), h("input", { required: true, autocomplete: "off", ...props }));
let busy = false;
let reportNote = null;

function form(booths) {
  const brand = field("Sponsor name (a placeholder in test)", { name: "brand_name", maxlength: "60", placeholder: "Sample Sponsor" });
  const name = field("Challenge name", { name: "name", maxlength: "60", placeholder: "Summer Hook Challenge" });
  const prompt = field("What should the song be about?", { name: "prompt", maxlength: "200", placeholder: "A hook about summer nights" });
  const must = field("Words every singer says (optional)", { name: "must_include", maxlength: "100", placeholder: "Summer starts here" });
  const ideas = [1, 2, 3].map((n) => field(`Starter idea ${n} (optional)`, { name: `idea${n}`, maxlength: "80" }));
  const prize = field("Prize (shown only, never awarded in test)", { name: "prize", maxlength: "100", placeholder: "A demo prize" });
  const accent = h("input", { name: "accent", type: "color", value: "#f5b301", "aria-label": "Accent color" });
  const hours = field("Runs for how many hours", { name: "hours", type: "number", min: "1", max: "168", value: "72", inputmode: "numeric" });
  const share = field("The bar's share of what the sponsor pays, in percent", { name: "share", type: "number", min: "0", max: "100", value: "30", inputmode: "numeric" });
  const pays = field("Sponsor pays for each song, in dollars", { name: "pays", inputmode: "decimal", value: "1.00" });
  const who = h("select", { name: "who", "aria-label": "Who pays for each song" }, h("option", { value: "brand" }, "The sponsor pays for each song"), h("option", { value: "customer" }, "The singer pays as usual"));
  const consent = h("input", { type: "checkbox", name: "consent", checked: true });
  const boxes = booths.map((b) => h("label", {}, h("input", { type: "checkbox", name: "booth", value: b.slug }), `${b.venue_name}: ${b.name}`));
  const go = h("button", { class: "btn", type: "submit" }, "Launch challenge");
  const f = h("form", { novalidate: true, "data-launch": true },
    brand, name, prompt, must, ...ideas, h("p", { class: "v-small" }, "Leave the three ideas empty and the booth shows our three house lines."), prize,
    h("label", { class: "field" }, h("span", {}, "Accent color"), accent), hours,
    h("label", { class: "field" }, h("span", {}, "Who pays"), who), pays, share,
    h("fieldset", {}, h("legend", {}, "Booths (one live challenge at a booth)"), ...(boxes.length ? boxes : [h("p", { class: "muted" }, "No booths found.")])),
    h("label", { class: "field" }, h("span", {}, "Ask each singer separately about ad use"), consent),
    h("p", { class: "v-small" }, "The prize is for show only: nobody is paid through this app. A real prize is refused until contest rules are approved."), go, msg);
  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (busy) return;
    const cents = dollarsToCents(pays.querySelector("input").value);
    const chosen = [...f.querySelectorAll("input[name=booth]:checked")].map((x) => x.value);
    if (who.value === "brand" && cents === null) return say("Enter the sponsor's payment like 1.00.", true);
    if (!chosen.length) return say("Choose at least one booth.", true);
    busy = true; go.disabled = true; say("Launching.");
    const r = await post("/api/brand", {
      brand_name: brand.querySelector("input").value, name: name.querySelector("input").value, prompt: prompt.querySelector("input").value, must_include: must.querySelector("input").value, starter_ideas: ideas.map((i) => i.querySelector("input").value), prize: prize.querySelector("input").value,
      accent_color: accent.value, hours: Number(hours.querySelector("input").value), session_paid_by: who.value, brand_pays_cents: who.value === "brand" ? cents : 0,
      venue_share_bps: Math.round(Number(share.querySelector("input").value) * 100), booths: chosen, separate_ad_use_consent: consent.checked, sample: false, prize_real: false,
    });
    busy = false; go.disabled = false;
    if (!r.ok) return say(r.message || (r.status === 0 ? "No internet. Try again." : "That did not save."), true);
    reportNote = { path: r.report_path, note: r.report_note };
    say("");
    showLink();
  });
  return f;
}

// Entries, winner and prize, fetched when asked for.
function entries(c) {
  const box = h("div", { "data-outcome": c.id });
  const open = h("button", { class: "btn btn-ghost", type: "button", "data-open-outcome": c.id, onclick: () => show() }, "Entries and prize");
  const show = async () => {
    const r = await api(`/api/brand?challenge=${encodeURIComponent(c.id)}`);
    if (!r.ok) return box.replaceChildren(h("p", { class: "v-msg is-bad", role: "status" }, "We couldn't check the entries. Try again."), open);
    box.replaceChildren(...contestOutcome(r.contest, {
      confirms: false,
      hold: () => {},
      send: async (body) => {
        const done = await post("/api/brand", { ...body, challenge: c.id });
        if (done.ok) show();
        return done;
      },
    }));
    if (!r.contest.entries.length && !r.contest.over) box.prepend(h("p", {}, "No entries yet."));
  };
  box.append(open);
  return box;
}

function challenge(c) {
  const live = c.status === "live";
  let sure = false;
  const end = h("button", { class: "btn btn-ghost", type: "button", onclick: async () => {
    if (!sure) { sure = true; end.textContent = "Tap again to end it now"; return; }
    const r = await post("/api/brand", { end: c.id });
    if (!r.ok) return say(r.message || "That did not work.", true);
    load();
  } }, "End now");
  const renew = h("button", { class: "btn btn-ghost", type: "button", onclick: async () => {
    const r = await post("/api/brand", { new_report_link: c.id });
    if (!r.ok) return say(r.message || "That did not work.", true);
    reportNote = { path: r.report_path, note: "The old link has stopped working." };
    say("");
    showLink();
  } }, "New report link");
  return h("li", { class: "challenge", "data-challenge": c.id },
    h("h3", {}, `${c.brand_name}: ${c.name}`), h("p", {}, `${live ? "Running" : "Ended"}. ${c.entries} entries, ${c.votes} votes.`), h("p", { class: "muted" }, `Booths: ${c.booths.join(", ") || "none"}`),
    ...(live ? [end] : []), renew, entries(c));
}

function draw(r) {
  const once = reportNote ? [h("p", { class: "once", role: "status", "data-report-link": true }, `${reportNote.note} Sponsor report address: ${location.origin}${reportNote.path}`)] : [];
  root.replaceChildren(h("p", {}, h("a", { href: "/admin" }, "Back to headquarters")), h("h1", { class: "shell-title" }, "SPONSORED CHALLENGES"), ...once, h("h2", {}, "Launch one"), form(r.booths), h("h2", {}, "All challenges"),
    r.challenges.length ? h("ul", { class: "list", style: "list-style:none;padding:0;margin:0;display:grid;gap:12px" }, r.challenges.map(challenge)) : h("p", { class: "muted" }, "None yet."));
}

async function load() {
  const r = await api("/api/brand");
  if (!r.ok) { root.replaceChildren(h("h1", { class: "shell-title" }, "SPONSORED CHALLENGES"), h("p", { class: "door-line" }, r.status === 0 ? "No internet. Reload to try again." : "This page is for the head office sign-in.")); return; }
  draw(r);
}

// The report address is shown once, at the top; the button that made it is further down, so bring the address into view.
async function showLink() {
  await load();
  root.querySelector("[data-report-link]")?.scrollIntoView({ block: "center" });
}
load();
