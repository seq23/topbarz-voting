#!/usr/bin/env node
// Makes every static page (public/*.html) say the addresses in public/js/site.js: the canonical voting host
// (canonical link, og:url, og:image, the QR sign's visible address, the rules), the main site link and the
// contact address. The pages are plain files with no build step, so this is how the ONE line in site.js
// reaches them: change site.js, run `npm run sync-origin`, commit. `npm run sync-origin -- --check` changes
// nothing and exits 1 when a page differs; tests/site-hosts.test.mjs runs the same check.
// Never touched: the Instagram handle (@topbarz.xyz is a handle), and docs/ (the signed papers).
import fs from "node:fs";
import path from "node:path";
import { CONTACT_INBOX, MAIN_HOST, SITE_HOST } from "../public/js/site.js";

const ROOT = path.resolve(import.meta.dirname, "..");
const PUBLIC = path.join(ROOT, "public");

export const syncText = (text) => text
  .replace(/voting\.topbarz\.(?:com|xyz)/g, SITE_HOST)
  .replace(/\/\/www\.topbarz\.(?:com|xyz)/g, `//${MAIN_HOST}`)
  .replace(/info@topbarz\.(?:com|xyz)/g, CONTACT_INBOX)
  .replace(/>topbarz\.(?:com|xyz)<\/a>/g, `>${MAIN_HOST.replace(/^www\./, "")}</a>`);

export const staticPages = () => fs.readdirSync(PUBLIC).filter((f) => f.endsWith(".html")).map((f) => path.join(PUBLIC, f));

export function stalePages() {
  return staticPages().filter((file) => { const t = fs.readFileSync(file, "utf8"); return syncText(t) !== t; });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const stale = stalePages();
  if (process.argv.includes("--check")) {
    if (stale.length) { console.error(`SYNC_SITE_ORIGIN FAILED: ${stale.map((f) => path.relative(ROOT, f)).join(", ")} name an address other than public/js/site.js (run npm run sync-origin)`); process.exit(1); }
    console.log("SYNC_SITE_ORIGIN OK: every static page names the addresses in public/js/site.js");
  } else {
    for (const file of stale) fs.writeFileSync(file, syncText(fs.readFileSync(file, "utf8")));
    console.log(`SYNC_SITE_ORIGIN: ${stale.length} page(s) updated${stale.length ? `: ${stale.map((f) => path.basename(f)).join(", ")}` : ""}`);
  }
}
