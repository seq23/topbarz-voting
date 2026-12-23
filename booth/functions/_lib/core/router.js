// A tiny method router for Pages Functions: `methods({ GET, POST })` becomes an onRequest that answers 405 for everything else.
import { json } from "./http.js";

export function methods(table) {
  return async (context) => {
    const handler = table[context.request.method] || (context.request.method === "HEAD" ? table.GET : null);
    if (!handler) return json({ ok: false, error: "method_not_allowed" }, 405, { allow: Object.keys(table).join(", ") });
    return handler(context);
  };
}
