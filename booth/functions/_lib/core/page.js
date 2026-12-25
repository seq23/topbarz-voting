// The small pages a person reads when the booth has nothing else to show them: a link that will not open, an address with nothing
// behind it, a check that could not be made. Every word here is a constant of ours: nothing from a request goes into a page.
import { NOINDEX } from "./http.js";

export const page = (title, body, status, extra = {}) =>
  new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow">${extra.head || ""}<title>${title}</title>` +
      `<style>body{margin:0;min-height:100vh;display:grid;place-items:center;font:18px/1.5 system-ui,sans-serif;background:#111;color:#f4f4f4;text-align:center;padding:24px}@media(prefers-color-scheme:light){body{background:#fafafa;color:#161616}}h1{font-size:2rem;margin:0 0 8px}p{margin:0;opacity:.8;max-width:30rem}.test{margin:0 0 16px;font-size:.875rem}a{display:inline-flex;align-items:center;min-height:44px;margin-top:24px;color:inherit;font-size:.875rem;opacity:.7}</style></head>` +
      `<body><main>${extra.label || ""}<h1>${title}</h1><p>${body}</p>${extra.after || ""}</main></body></html>`,
    { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": NOINDEX } },
  );

export const testLabel = (env) => (env.BOOTH_MODE === "live" ? "" : '<p class="test" role="status">TEST MODE: nothing here is real money</p>');

const NOT_FOUND = {
  booth: ["Booth not found", "There is no booth at this address. Check the spelling, or ask the bar staff."],
  pay: ["Booth not found", "There is no booth to pay at this address. Scan the code on the booth screen again, or ask the bar staff."],
  song: ["Song not found", "There is no song at this address. It may have been deleted, or part of the link may be missing. Open the full link you were given."],
  vote: ["Vote not found", "There is no vote at this address right now. Scan the code on the booth screen again, or ask the bar staff."],
};

// The way back is only offered to someone who can take it: the booth list asks a guest's phone for the staff password.
export function notFoundPage({ env, data }, kind) {
  const staff = data?.auth && data.auth.kind !== "pass";
  return page(...NOT_FOUND[kind], 404, { label: testLabel(env), after: staff ? '<a href="/">Go to the booth list</a>' : "" });
}

// Could not look is not "not found". The page asks again by itself, so the booth's own iPad is not left standing on it.
export const unavailablePage = ({ env }) =>
  page("One moment", "The booth could not check this address. This page tries again by itself. If it stays, tell the bar staff.", 503,
    { label: testLabel(env), head: '<meta http-equiv="refresh" content="15">' });
