// Pure checks for the session routes (no SQL, no env).
export const ID = /^[a-z]{2,6}_[A-Za-z0-9_-]{16}$/;
export const SONG_ID = /^[0-9a-f]{64}$/; // 32 random bytes, lower-case hex: addresses are lower-cased before they are checked
export const PARTS = ["vocal", "mix"];
export const MAX_WAV_BYTES = 24 * 1024 * 1024; // two minutes of 16-bit 44.1 kHz stereo is 21 MB

export function newSongId() {
  return [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function cleanTitle(value) {
  const t = String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, "").trim().replace(/\s+/g, " ");
  return t.length > 60 ? t.slice(0, 60).trim() : t;
}

// Reads a WAV header: 16-bit PCM only (what the booth writes). Null for anything else, so nothing but audio is ever stored.
export function readWav(buf) {
  if (buf.byteLength < 46) return null;
  const v = new DataView(buf);
  const tag = (o) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
  if (tag(0) !== "RIFF" || tag(8) !== "WAVE" || tag(12) !== "fmt " || tag(36) !== "data") return null;
  const channels = v.getUint16(22, true);
  const rate = v.getUint32(24, true);
  const bytes = v.getUint32(40, true);
  if (v.getUint16(20, true) !== 1 || v.getUint16(34, true) !== 16 || channels < 1 || channels > 2 || rate < 8000 || rate > 96000) return null;
  if (bytes !== buf.byteLength - 44) return null; // cut off on the way: refuse it, so the booth sends it again
  return { channels, rate, duration_ms: Math.round((bytes / (channels * 2) / rate) * 1000) };
}

export function maskEmail(email) {
  const [user, domain] = String(email || "").split("@");
  return domain ? `${user.slice(0, 1)}•••@${domain}` : "";
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export function songEmail({ name, title, venue_name, url, days }) {
  const site = url.split("/s/")[0];
  const policies = [["Terms", "terms"], ["Refunds", "refunds"], ["Privacy", "privacy"]];
  const text = `${name}, your song "${title}" from ${venue_name} is ready.\n\nHear it, download it and share it here:\n${url}\n\nThis private link opens your song for ${days} days. Anyone you give it to can listen.\n\n${policies.map(([word, path]) => `${word}: ${site}/${path}`).join("\n")}\n\nTop Barz. JUMP IN THE BOOTH.`;
  const html = `<div style="font:16px/1.5 Arial,sans-serif;color:#111;max-width:480px"><p>${esc(name)}, your song <strong>${esc(title)}</strong> from ${esc(venue_name)} is ready.</p>` +
    `<p><a href="${esc(url)}" style="display:inline-block;padding:14px 24px;background:#ff6e24;color:#111;text-decoration:none;font-weight:bold">HEAR YOUR SONG</a></p>` +
    `<p>This private link opens your song for ${days} days. Anyone you give it to can listen.</p><p>${policies.map(([word, path]) => `<a href="${esc(site)}/${path}">${word}</a>`).join(" &middot; ")}</p><p>Top Barz. JUMP IN THE BOOTH.</p></div>`;
  return { subject: `Your song "${title}" is ready`, text, html };
}
