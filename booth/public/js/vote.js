// The voting page a phone opens from the QR code: hear the songs, vote once for each song you like. First name and email are
// asked at the vote and used for nothing else. The page only shows what the server says; the server closes voting, not this page.
import { api, applyLook, h, post, poll, showTestLabel } from "/js/common.js";

showTestLabel();
const root = document.querySelector("[data-vote]");
const id = location.pathname.split("/").filter(Boolean)[1] || "";
const KEY = "tbz-voter";
const draw = (...nodes) => root.replaceChildren(...nodes.flat().filter(Boolean));
const ACCENT = /^#[0-9a-fA-F]{6}$/;
const MESSAGES = {
  already_voted: "You already voted for this song.", own_song: "You cannot vote for your own song.", closed: "Voting has closed.",
  name: "Enter your first name.", email: "Enter your email.", BOOTH_PASS_SCOPE: "Scan the contest code again to vote.",
};

let voter = { name: "", email: "" };
try { voter = { ...voter, ...JSON.parse(localStorage.getItem(KEY) || "{}") }; } catch { /* private browsing: type it again */ }
const voted = new Set();
let open = null; // the entry whose form is showing
let last = null;
let busy = false;
let hold = false; // a form is being typed in: the poll must not redraw it away

function say(el, text, bad) { el.textContent = text; el.classList.toggle("is-bad", Boolean(bad)); }

function entryRow(c, e) {
  const msg = h("p", { class: "v-msg", role: "status" });
  const mine = voted.has(e.id);
  const row = h("li", { class: `entry${c.winner?.entry_id === e.id ? " is-winner" : ""}`, "data-entry": e.id },
    h("div", { class: "entry-top" }, h("span", { class: "rank" }, `#${e.rank}`), h("div", { class: "entry-name" }, h("strong", {}, e.title), h("span", { class: "muted" }, e.name)), h("span", { class: "votes", "aria-label": `${e.votes} votes` }, String(e.votes))),
    h("audio", { controls: true, preload: "none", src: `/api/contest/audio?contest=${c.id}&entry=${e.id}`, "aria-label": e.title }));
  if (c.over) return row;
  if (mine) { row.append(h("p", { class: "voted" }, "Your vote is in.")); return row; }
  if (open !== e.id) { row.append(h("button", { class: "btn", type: "button", "data-vote-for": e.id, onclick: () => { open = e.id; hold = true; render(last); } }, "Vote for this song")); return row; }
  const name = h("input", { name: "name", autocomplete: "given-name", maxlength: "40", value: voter.name, required: true, enterkeyhint: "next" });
  const email = h("input", { name: "email", type: "email", autocomplete: "email", maxlength: "254", value: voter.email, required: true, enterkeyhint: "go" });
  const go = h("button", { class: "btn", type: "submit" }, "Send my vote");
  const form = h("form", { class: "vote-form", novalidate: true },
    h("label", { class: "field" }, h("span", {}, "Your first name"), name), h("label", { class: "field" }, h("span", {}, "Your email"), email),
    h("p", { class: "v-small" }, "Used to count your vote once. Not shared with the bar or the sponsor."), go, msg);
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    if (busy) return;
    busy = true; go.disabled = true; say(msg, "Sending.");
    const r = await post("/api/contest/vote", { contest: c.id, entry: e.id, name: name.value, email: email.value });
    busy = false; go.disabled = false;
    if (r.ok || r.error === "already_voted") {
      voter = { name: name.value.trim(), email: email.value.trim() };
      try { localStorage.setItem(KEY, JSON.stringify(voter)); } catch { /* fine */ }
      voted.add(e.id); open = null; hold = false;
      load();
      return;
    }
    say(msg, MESSAGES[r.error] || r.message || (r.status === 0 ? "No internet. Try again." : "That did not send. Try again."), true);
    if (r.error === "closed") { open = null; hold = false; load(); }
  });
  row.append(form);
  return row;
}

function render(s) {
  last = s;
  const c = s.contest;
  const accent = ACCENT.test(c.accent_color || "") ? c.accent_color : null;
  root.style.setProperty("--brand-accent", accent || "var(--color-accent)");
  const winner = c.winner;
  const status = c.over
    ? (winner ? `Winner: ${winner.title} by ${winner.name}, with ${winner.votes} ${winner.votes === 1 ? "vote" : "votes"}.${winner.confirmed ? "" : " Waiting for the bar to confirm."}` : "Voting is over. Nobody won this one.")
    : "Voting is open. One vote for each song.";
  draw(
    c.presented_by && h("p", { class: "presented", "data-presented": true }, `Presented by ${c.presented_by}`),
    h("p", { class: "slogan" }, c.over ? "VOTING CLOSED" : "VOTE NOW"),
    h("h1", { class: "shell-title" }, c.name),
    c.prompt && h("p", { class: "shell-sub" }, c.prompt),
    s.featured && h("section", { class: "featured", "data-featured": true }, h("h2", {}, "Featured at this bar"), h("p", {}, `${s.featured.title} by ${s.featured.name}`),
      h("audio", { controls: true, preload: "none", src: `/api/contest/audio?contest=${c.id}&featured=1`, "aria-label": `Featured: ${s.featured.title}` })),
    // A bar's prize text is stored with its demo note; a brand's is not.
    c.prize_text && h("p", { class: "prize" }, `Prize: ${c.prize_text}${c.kind === "bar" ? "" : " (demo, not awarded)"}`),
    h("p", { class: "notice", role: "status", "data-status": true }, status),
    c.has_flyer ? h("img", { class: "flyer", src: `/api/contest/flyer?contest=${c.id}`, alt: `${c.name} flyer`, width: "320", height: "400" }) : null,
    c.entries.length ? h("ol", { class: "entries" }, c.entries.map((e) => entryRow(c, e))) : h("p", { class: "door-line" }, c.over ? "No songs were entered." : "No songs yet. Check back soon."));
}

async function load() {
  const s = await api(`/api/contest/state?contest=${id}`);
  if (!s.ok) {
    if (s.status === 0 && last) return; // keep what we have while the signal comes back
    draw(h("h1", { class: "shell-title" }, "CONTEST NOT FOUND"), h("p", { class: "door-line" }, s.status === 0 ? "No internet. Trying again." : "Scan the code on the booth again."));
    return;
  }
  applyLook(s.look, "");
  if (hold) { last = s; return; }
  render(s);
}

poll(load, 10000);
