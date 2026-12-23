// Builds walk-out/filmstrip.html: every walk's frames, one row per screen, in the order a customer sees them, with its findings
// and a link to its video. Run after the walks, even when they failed. Usage: node walk/filmstrip.mjs
import fs from "node:fs";
import path from "node:path";

const OUT = path.join(import.meta.dirname, "..", "walk-out");
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const projects = fs.existsSync(OUT) ? fs.readdirSync(OUT).filter((d) => !d.startsWith("_") && fs.existsSync(path.join(OUT, d, "steps.json"))).sort() : [];
const videosOf = (name) => {
  const root = path.join(OUT, "_video", name);
  const found = [];
  const walk = (d) => { if (!fs.existsSync(d)) return; for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else if (f.name.endsWith(".webm")) found.push(path.relative(OUT, p)); } };
  walk(root);
  return found;
};
const html = ["<!doctype html><meta charset=utf-8><title>Booth walk filmstrip</title>",
  "<style>body{font:14px system-ui;margin:16px;background:#111;color:#eee}h2{margin-top:40px}h3{margin:18px 0 4px}.row{display:flex;gap:8px;overflow-x:auto;padding-bottom:8px}.row img{height:340px;border:1px solid #444}.bad{color:#ff8a80}.warn{color:#ffd180}a{color:#8cf}</style>",
  `<h1>Booth walk filmstrip</h1><p>${projects.length} walk(s). Frame 0 is the screen as it arrived; the next frames are the scroll steps down, then back at the top.</p>`];
let total = 0;
for (const name of projects) {
  const { steps, problems } = JSON.parse(fs.readFileSync(path.join(OUT, name, "steps.json"), "utf8"));
  html.push(`<h2>${esc(name)}</h2><p>${videosOf(name).map((v) => `<a href="${esc(v)}">video: ${esc(v)}</a>`).join(" | ") || "no video found"}</p>`);
  for (const s of steps) {
    const bad = [...(s.scroll?.problems || []), ...s.small.map((x) => `tap target ${x.what} ${x.w}x${x.h}`), ...s.tiny.map((x) => `text ${x.what} ${x.px}px`), ...(s.overflow ? [`sideways scroll ${s.overflow}px`] : [])];
    total += bad.length;
    html.push(`<h3>${esc(s.n)} ${esc(s.who)}: ${esc(s.id)} (${(s.ms / 1000).toFixed(1)} s)</h3>`, `<div class=row>${s.frames.map((f) => `<a href="${esc(name)}/${esc(f)}"><img loading=lazy src="${esc(name)}/${esc(f)}" alt="${esc(f)}"></a>`).join("")}</div>`);
    for (const b of bad) html.push(`<div class=bad>${esc(b)}</div>`);
    for (const w of s.scroll?.warnings || []) html.push(`<div class=warn>${esc(w)}</div>`);
  }
  for (const p of problems) html.push(`<div class=bad>${esc(p.who)} ${esc(p.kind)}: ${esc(p.text)}</div>`);
}
html.push(`<p>${total} finding(s) across all walks.</p>`);
fs.writeFileSync(path.join(OUT, "filmstrip.html"), html.join("\n"));
console.log(`filmstrip: ${projects.length} walk(s), ${total} finding(s) -> walk-out/filmstrip.html`);
