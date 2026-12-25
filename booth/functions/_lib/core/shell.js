// Serves one static page from public/ under a route of its own (/booth/<slug>, /pay/<slug>, /s/<id>), never cached.
import { notFoundPage, unavailablePage } from "./page.js";

export async function serveShell({ request, env }, file) {
  const asset = (path) => env.ASSETS.fetch(new Request(new URL(path, request.url), { method: "GET" }));
  let res = await asset(`/${file}.html`);
  if (res.status >= 300 && res.status < 400) res = await asset(`/${file}`); // the asset server's clean-URL redirect
  const out = new Response(res.body, { status: res.status, headers: res.headers });
  out.headers.set("cache-control", "no-store");
  return out;
}

// A page route: the shell when `lookup` finds what the address names, else a page a person can read (never a line of data).
export async function openPage(context, file, kind, lookup) {
  let found;
  try { found = await lookup(); } catch { return unavailablePage(context); }
  return found ? serveShell(context, file) : notFoundPage(context, kind);
}
