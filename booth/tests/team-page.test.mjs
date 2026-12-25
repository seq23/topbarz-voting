// The Team page's invite form, run for real against a stand-in document: the Bar menu and its heading show and hide together.
import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

const PUBLIC = new URL("../public", import.meta.url).href;
registerHooks({ resolve: (spec, context, next) => next(spec.startsWith("/js/") ? PUBLIC + spec : spec, context) });

class El {
  constructor(tag) { Object.assign(this, { tag, attrs: {}, children: [], on: {}, hidden: false, value: "" }); }
  addEventListener(type, fn) { this.on[type] = fn; }
  setAttribute(k, v) { this.attrs[k] = String(v); if (k === "value") this.value = String(v); }
  append(...kids) {
    this.children.push(...kids);
    if (this.tag === "select") this.value = (this.children.find((c) => "selected" in c.attrs || c.selected === true) ?? this.children[0])?.attrs.value ?? "";
  }
  replaceChildren(...kids) { this.children = []; this.append(...kids); }
}
const find = (el, match) => (match(el) ? el : (el.children ?? []).reduce((hit, c) => hit ?? find(c, match), null));

test("Bar shows only for a bar role: the whole field, heading and menu together", async () => {
  const link = new El("a");
  globalThis.document = { createElement: (tag) => new El(tag), querySelector: () => link };
  const roles = ["hq_owner", "hq_support", "hq_viewer", "venue_owner", "venue_manager"].map((id) => ({ id, words: id }));
  const real = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ ok: true, me: { id: "me" }, roles, venues: [{ id: "v1", name: "Sample Bar" }], pending: [], members: [] });
  try {
    const { teamPage } = await import("../public/js/admin-team.js");
    const box = new El("div");
    await teamPage(box);
    const field = find(box, (e) => e.tag === "label" && e.children.includes("Bar"));
    const role = find(box, (e) => e.tag === "select" && e.attrs.name === "role");
    const menu = find(field, (e) => e.tag === "select");
    const shown = () => !field.hidden && !menu.hidden;
    const pick = (id) => { role.value = id; role.on.change(); };
    assert.equal(field.hidden, true, "a headquarters role: no Bar heading");
    pick("venue_owner");
    assert.equal(shown(), true);
    pick("hq_support");
    assert.equal(field.hidden, true);
  } finally { globalThis.fetch = real; delete globalThis.document; }
});
