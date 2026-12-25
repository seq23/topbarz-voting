// A bar's own look: its name, its logo and one accent colour on the dark guest screens. A colour too dark to read falls back to the
// booth's own orange, and a brand challenge keeps the brand's colour.
import { json } from "../core/http.js";
import { isJpeg } from "../contest/flyer.js";
import { lookRow } from "./db.js";

export const LOGO_MAX_BYTES = 1.5 * 1024 * 1024;
const DARKEST_SURFACE = "#191b1d"; // --color-paper-3 in booth.css, the lightest of the booth's dark backgrounds

const luminance = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a, b) => (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05);

export const HEX = /^#[0-9a-fA-F]{6}$/;
export const readAccent = (value) => (HEX.test(value || "") && contrast(value, DARKEST_SURFACE) >= 4.5 ? value.toLowerCase() : null);

export function pictureType(bytes) {
  if (isJpeg(bytes)) return "image/jpeg";
  if (bytes.length > 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => bytes[i] === b)) return "image/png";
  return null;
}

// What a guest screen needs. `logoUrl` is the address that screen is allowed to ask for.
export async function lookOf(env, venue_id, logoUrl) {
  const row = await lookRow(env, venue_id);
  return { accent: readAccent(row?.accent_color), logo: row?.logo_key ? logoUrl : null };
}

// What the booth and pay screens wear. While a brand challenge is live there, they keep the brand's look, not the bar's.
export const screenLook = async (env, venue_id, logoUrl, contest) => (contest?.kind === "brand" ? { accent: null, logo: null } : lookOf(env, venue_id, logoUrl));

export async function logoResponse(env, venue_id) {
  const row = venue_id ? await lookRow(env, venue_id) : null;
  const file = row?.logo_key ? await env.MEDIA.get(row.logo_key) : null;
  if (!file) return json({ ok: false, error: "not_found" }, 404);
  return new Response(file.body, { headers: { "content-type": file.httpMetadata?.contentType || "application/octet-stream", "cache-control": "private, max-age=60", "x-content-type-options": "nosniff" } });
}
