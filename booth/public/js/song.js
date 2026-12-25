// The private song page: hear it, download it, share it. Whoever has the link can listen, and the page says so.
import { policyLinks, api, applyLook, h, showTestLabel } from "/js/common.js";

showTestLabel();
const root = document.querySelector("[data-song]");
const id = location.pathname.split("/").filter(Boolean)[1] || "";
const draw = (...nodes) => root.replaceChildren(...nodes.flat().filter(Boolean));

async function load() {
  const s = await api(`/s/${id}/info`);
  if (!s.ok) {
    draw(h("h1", { class: "shell-title" }, "SONG NOT FOUND"), h("p", { class: "door-line" }, s.status === 0 ? "No internet. Trying again." : s.status === 401 || s.status === 403 ? s.message : "Check that you have the full link, or ask the bar staff."),
      s.status !== 0 && h("p", { class: "muted" }, h("a", { href: "/lost" }, "Lost your song? Get it by email")));
    if (s.status === 0) setTimeout(load, 4000);
    return;
  }
  applyLook(s.look, s.venue_name);
  const head = [h("p", { class: "slogan" }, "JUMP IN THE BOOTH"), h("h1", { class: "shell-title" }, s.title), h("p", { class: "shell-sub" }, `${s.name}, recorded at ${s.venue_name}`)];
  if (!s.ready) {
    draw(head, h("p", { class: "notice", role: "status" }, "Your song is still on its way from the booth. This page checks again by itself."));
    setTimeout(load, 4000);
    return;
  }
  draw(head,
    h("audio", { controls: true, preload: "metadata", src: `/s/${id}/audio`, "aria-label": s.title }),
    h("a", { class: "btn btn-huge", href: `/s/${id}/audio?download=1`, download: "" }, "Download"),
    h("p", { class: "muted" }, "This is a private link. Anyone you give it to can listen."),
    h("p", { class: "muted tap-link" }, h("a", { href: "/lost?delete=1" }, "Delete my song and details")),
    policyLinks());
}
load();
