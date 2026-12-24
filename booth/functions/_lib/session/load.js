// Shared by the session routes: read the body and find the session it names.
import { json, readJson } from "../core/http.js";
import { sessionById } from "./db.js";
import { ID } from "./rules.js";

export const refuse = (error, status, message) => json({ ok: false, error, message }, status);

export async function findSession(env, id) {
  const found = ID.test(String(id || "")) ? await sessionById(env, String(id)) : null;
  return found && !found.erased_at ? found : null;
}

export async function loadSession({ request, env }) {
  const body = await readJson(request);
  if (body.error) return { response: refuse(body.error, body.error === "too_large" ? 413 : 400) };
  const session = await findSession(env, body.value.session);
  if (!session) return { response: refuse("not_found", 404, "This session was not found.") };
  return { session, body: body.value };
}
