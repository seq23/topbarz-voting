// Serves one static page from public/ under a route of its own (/booth/<slug>, /pay/<slug>, /s/<id>), never cached.
export async function serveShell({ request, env }, file) {
  const asset = (path) => env.ASSETS.fetch(new Request(new URL(path, request.url), { method: "GET" }));
  let res = await asset(`/${file}.html`);
  if (res.status >= 300 && res.status < 400) res = await asset(`/${file}`); // the asset server's clean-URL redirect
  const out = new Response(res.body, { status: res.status, headers: res.headers });
  out.headers.set("cache-control", "no-store");
  return out;
}
