// A WAV from storage with byte ranges (Safari will not play audio without them).
import { json } from "../core/http.js";

export function parseRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header || "");
  if (!m || (!m[1] && !m[2])) return null;
  let start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  let end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  if (start > end || start >= size) return "unsatisfiable";
  return { offset: start, length: end - start + 1 };
}

// Storage that does not answer is "not known right now" (503), never "not found": the file may well be there.
const unread = () => json({ ok: false, error: "storage_unavailable" }, 503);

export async function serveAudio(env, request, key, filename = null, type = "audio/wav") {
  let head;
  try { head = await env.MEDIA.head(key); } catch { return unread(); }
  if (!head) return json({ ok: false, error: "not_found" }, 404);
  const headers = { "content-type": type, "x-content-type-options": "nosniff", "accept-ranges": "bytes", "cache-control": "private, no-store" };
  if (filename) headers["content-disposition"] = `attachment; filename="${filename}"`;
  const range = parseRange(request.headers.get("range"), head.size);
  if (range === "unsatisfiable") return new Response(null, { status: 416, headers: { "content-range": `bytes */${head.size}` } });
  let file;
  try { file = await env.MEDIA.get(key, range ? { range } : undefined); } catch { return unread(); }
  if (!file) return json({ ok: false, error: "not_found" }, 404);
  if (!range) return new Response(file.body, { headers: { ...headers, "content-length": String(head.size) } });
  return new Response(file.body, { status: 206, headers: { ...headers, "content-length": String(range.length), "content-range": `bytes ${range.offset}-${range.offset + range.length - 1}/${head.size}` } });
}
