// "I lost my song" and "delete my details": prove the address with an emailed code, then see only that address's songs.
import { api, h, post, showTestLabel } from "/js/common.js";

const root = document.querySelector("[data-lost]");
const wantsDelete = new URLSearchParams(location.search).get("delete") === "1";
const OFFLINE = "No internet. Try again.";
const DOWN = "Something went wrong on our side. Try again in a minute.";
const why = (r) => (r.status === 0 ? OFFLINE : r.message || DOWN);

let heading = null;
const title = (text) => (heading = h("h1", { class: "shell-title", tabindex: "-1" }, text));
function draw(...nodes) {
  root.replaceChildren(...nodes.flat().filter(Boolean));
}
const errorBox = () => h("p", { class: "form-error", role: "alert", hidden: true });
function show(box, text) {
  box.textContent = text;
  box.hidden = !text;
}

// A form whose button cannot be pressed twice while the first press is still being answered.
function form(label, fields, send) {
  const error = errorBox();
  const button = h("button", { class: "btn btn-huge", type: "submit" }, label);
  const el = h("form", { class: "card", novalidate: true }, fields, error, button);
  el.addEventListener("submit", async (event) => {
    event.preventDefault();
    button.disabled = true;
    show(error, "");
    const problem = await send();
    button.disabled = false;
    if (problem) show(error, problem);
  });
  return el;
}

function askEmail(note, typed = "") {
  const email = h("input", { type: "email", name: "email", autocomplete: "email", autocapitalize: "none", required: true, maxlength: "200", value: typed });
  draw(
    title(wantsDelete ? "Delete your details" : "Lost your song?"),
    h("p", { class: "shell-sub" }, "Type the email you used at the booth. We will send it a code."),
    note && h("p", { class: "notice", role: "status" }, note),
    form("Send my code", h("label", { class: "field" }, h("span", {}, "Email"), email), async () => {
      const r = await post("/api/lost/code", { email: email.value.trim() });
      if (r.error === "mail_down") {
        const way = await api("/api/lost/request");
        if (way.ok) {
          noMail(way, email.value.trim());
          return null;
        }
      }
      if (!r.ok) return why(r);
      askCode(email.value.trim(), r.message);
      return null;
    }),
  );
}

// With no code to send, nothing on this page may offer or promise an email: songs cannot be shown, and deleting is asked for by hand.
function noMail(way, typed = "") {
  if (wantsDelete) return askToDelete(way, typed);
  draw(
    title("Lost your song?"),
    h("p", { class: "shell-sub" }, "We cannot send email right now, so we cannot bring up your songs here."),
    h("p", { class: "muted" }, "Try again later."),
    h("a", { class: "btn btn-ghost", href: "/lost?delete=1" }, "Delete my song and details"),
  );
  if (typed) heading.focus();
}

// No code can be emailed, so the ask is written down and a person deletes. Every line says only what has happened.
function askToDelete(way, typed = "") {
  const email = h("input", { type: "email", name: "email", autocomplete: "email", autocapitalize: "none", required: true, maxlength: "200", value: typed });
  draw(
    title("Delete your details"),
    h("p", { class: "shell-sub" }, "We cannot email you a code right now, so ask here. A person on our team deletes your details."),
    h("section", { class: "card" }, h("p", {}, way.goes), h("p", { class: "muted" }, way.stays)),
    form("Ask us to delete it", h("label", { class: "field" }, h("span", {}, "The email you used at the booth"), email), async () => {
      const address = email.value.trim();
      const r = await post("/api/lost/request", { email: address });
      if (!r.ok) return why(r);
      asked(way, address, r.days);
      return null;
    }),
  );
  if (typed) heading.focus();
}

function asked(way, address, days) {
  draw(
    title("Request saved"),
    h("p", { class: "notice", role: "status" }, `We saved your request for ${address}. Nothing is deleted yet. Our team deletes it by hand within ${days} days.`),
    h("p", { class: "muted" }, "We may write to you first, to check it is really you. A paid session you have not used yet, or a refund still open, has to finish first."),
    h("button", { class: "btn btn-ghost", type: "button", onclick: () => askToDelete(way) }, "Use a different email"),
  );
  heading.focus();
}

function askCode(address, sent) {
  const code = h("input", { type: "text", name: "code", inputmode: "numeric", autocomplete: "one-time-code", required: true, maxlength: "6" });
  draw(
    title("Type your code"),
    h("p", { class: "notice", role: "status" }, sent),
    form("Open my songs", h("label", { class: "field" }, h("span", {}, "6-digit code"), code), async () => {
      const r = await post("/api/lost/verify", { email: address, code: code.value.trim() });
      if (!r.ok) return why(r);
      await songs();
      return null;
    }),
    h("button", { class: "btn btn-ghost", type: "button", onclick: () => askEmail("", address) }, "Use a different email or send again"),
  );
  heading.focus();
}

const day = (iso) => new Date(iso).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });

function songCard(s) {
  return h("li", { class: "card" },
    h("h2", { class: "shell-sub" }, s.title),
    h("p", { class: "muted" }, `${s.venue}, ${day(s.at)}`),
    s.url
      ? [h("a", { class: "btn btn-huge", href: s.url }, "Play or download"), h("p", { class: "muted" }, `This link works for ${s.days} days.`)]
      : h("p", { class: "muted" }, "The recording has not arrived from the booth yet. Try again later."));
}

async function songs() {
  const r = await api("/api/lost/songs");
  if (r.status === 401) return askEmail(r.message);
  if (!r.ok) {
    draw(title("Your songs"), h("p", { class: "form-error", role: "alert" }, why(r)), h("button", { class: "btn btn-huge", type: "button", onclick: songs }, "Try again"));
    return heading.focus();
  }
  const list = r.songs.length
    ? h("ul", { class: "lost-songs" }, r.songs.map(songCard))
    : h("p", { class: "notice" }, r.anything ? "No song is ready under this email, but we still hold your details." : "There is nothing under this email.");
  const remove = r.anything || r.pending ? deleteCard(r) : null;
  draw(
    title("Your songs"),
    h("p", { class: "muted" }, r.email),
    list,
    remove,
    h("button", { class: "btn btn-ghost", type: "button", onclick: done }, "Done on this phone"),
  );
  if (wantsDelete && remove) remove.querySelector("h2").focus();
  else heading.focus();
}

function deleteCard(r) {
  const card = h("section", { class: "card" });
  const head = h("h2", { class: "shell-sub", tabindex: "-1" }, "Delete my song and details");
  const error = errorBox();
  const words = [head, h("p", {}, r.goes), h("p", { class: "muted" }, r.stays)];
  if (r.holds.length) {
    card.append(...words, ...r.holds.map((t) => h("p", { class: "notice" }, t)));
    return card;
  }
  const actions = h("div", { class: "lost-actions" });
  const ask = () => actions.replaceChildren(h("button", { class: "btn btn-huge btn-ghost", type: "button", onclick: sure }, r.pending ? "Finish deleting" : "Delete my song and details"));
  const sure = () => {
    const yes = h("button", { class: "btn btn-huge", type: "button" }, "Yes, delete it all");
    const no = h("button", { class: "btn btn-huge btn-ghost", type: "button", onclick: ask }, "Keep it");
    yes.addEventListener("click", async () => {
      yes.disabled = no.disabled = true;
      show(error, "");
      const out = await post("/api/lost/erase", { confirm: "delete" });
      if (out.ok) {
        draw(title("Deleted"), h("p", { class: "notice", role: "status" }, out.message));
        return heading.focus();
      }
      if (out.status === 401) return askEmail(out.message);
      yes.disabled = no.disabled = false;
      // With no answer at all the request may still have arrived, so this never says it did not happen.
      show(error, out.status === 0 ? "No answer. We cannot tell if it was deleted. Press the button again to check." : why(out));
    });
    actions.replaceChildren(h("p", {}, "This cannot be undone."), yes, no);
  };
  ask();
  card.append(...words);
  if (r.pending) card.append(h("p", { class: "notice" }, "Your delete request is saved and not finished yet. We keep trying."));
  card.append(error, actions);
  return card;
}

async function done() {
  const r = await post("/api/lost/done", {});
  if (r.ok) return askEmail("Done. This phone has forgotten your email.");
  draw(title("Your songs"), h("p", { class: "form-error", role: "alert" }, `${why(r)} This phone may still remember your email.`), h("button", { class: "btn btn-huge", type: "button", onclick: done }, "Try again"));
  heading.focus();
}

async function start() {
  showTestLabel();
  const r = await api("/api/lost/songs");
  if (r.ok) return songs();
  const way = await api("/api/lost/request");
  if (wantsDelete && way.ok && !way.code_by_email) return noMail(way);
  askEmail(r.status === 401 ? "" : why(r));
}
start();
