// The bar's look on its guest screens: its name, its logo and one accent colour. Owner only.
import { api, h, post } from "/js/common.js";

export function startLook(root, { refresh, say }) {
  const msg = h("p", { class: "v-msg", role: "status" });
  const name = h("input", { name: "name", maxlength: "40", required: true, autocomplete: "organization" });
  const accent = h("input", { name: "accent", type: "color", value: "#ff8c00" });
  const own = h("input", { name: "own", type: "checkbox" });
  const logo = h("input", { name: "logo", type: "file", accept: "image/png,image/jpeg" });
  const picture = h("img", { class: "venue-logo", alt: "Your logo", hidden: true });
  const remove = h("button", { class: "link-btn", type: "button", hidden: true }, "Take the logo off");
  const fail = (r) => say(msg, r.message || "That did not save. Check the internet and try again.", true);
  const save = async (extra = {}) => {
    say(msg, "Saving.");
    const file = logo.files[0];
    if (file && !extra.remove_logo) {
      const sent = await api("/api/venue/logo", { method: "POST", headers: { "content-type": file.type || "application/octet-stream" }, body: file });
      if (!sent.ok) return fail(sent);
      logo.value = "";
    }
    const r = await post("/api/venue/look", { name: name.value, accent: own.checked ? accent.value : null, ...extra });
    if (!r.ok) return fail(r);
    say(msg, own.checked && !r.accent_used ? "Saved. That colour is too dark to read on the booth's screens, so they keep their own colour. Try a lighter one." : "Saved. Your guests see it on their next screen.", false);
    drawn = "";
    refresh();
  };
  remove.addEventListener("click", () => save({ remove_logo: true }));
  accent.addEventListener("input", () => { own.checked = true; });
  const form = h("form", { class: "v-form", novalidate: true, onsubmit: (e) => { e.preventDefault(); save(); } },
    h("label", { class: "field" }, h("span", {}, "Your bar's name"), name),
    h("label", { class: "v-check" }, own, " Use my own colour"),
    h("label", { class: "field" }, h("span", {}, "Your colour"), accent),
    h("label", { class: "field" }, h("span", {}, "Your logo (PNG or JPEG, under 1.5 MB)"), logo),
    h("button", { class: "btn btn-ghost", type: "submit" }, "Save my look"));
  root.append(h("div", { class: "card" }, h("p", { class: "v-small" }, "Your name, logo and colour show on the pay screen, the booth, song pages and your contests. A brand's contest keeps the brand's look."), picture, remove, form, msg));
  let drawn = "";
  return {
    update(r) {
      const key = JSON.stringify([r.venue.name, r.look]);
      if (key === drawn) return;
      drawn = key;
      name.value = r.venue.name;
      own.checked = Boolean(r.look.accent);
      if (r.look.accent) accent.value = r.look.accent;
      picture.hidden = !r.look.has_logo;
      remove.hidden = !r.look.has_logo;
      if (r.look.has_logo) picture.src = `/api/venue/logo?t=${Date.now()}`;
    },
  };
}
