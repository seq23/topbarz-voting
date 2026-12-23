// The contest flyer: a JPEG the bar cuts to 4:5 on the iPad (public/js/flyer.js), checked here by what the bytes are, never by what
// the caller says they are. A contest with no picture gets a plain flyer drawn from its own words.
export const FLYER_MAX_BYTES = 1.5 * 1024 * 1024;

export function isJpeg(bytes) {
  return bytes.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff && bytes[bytes.length - 2] === 0xff && bytes[bytes.length - 1] === 0xd9;
}

export const flyerKey = (contest_id) => `flyers/${contest_id}.jpg`;

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const wrap = (text, max) => {
  const lines = []; let line = "";
  for (const w of String(text ?? "").split(/\s+/).filter(Boolean)) {
    if ((line + " " + w).trim().length > max) { if (line) lines.push(line); line = w; } else line = (line + " " + w).trim();
  }
  if (line) lines.push(line);
  return lines.slice(0, 4);
};

export function fallbackFlyer({ name, prompt, prize_text, presented_by, accent_color }) {
  const accent = /^#[0-9a-fA-F]{6}$/.test(accent_color || "") ? accent_color : "#f5b301";
  const text = (lines, y, size, fill, weight = 700) => lines.map((l, i) => `<text x="400" y="${y + i * size * 1.25}" text-anchor="middle" font-family="sans-serif" font-size="${size}" font-weight="${weight}" fill="${fill}">${esc(l)}</text>`).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 1000" role="img" aria-label="${esc(name)}"><rect width="800" height="1000" fill="#111"/><rect x="40" y="40" width="720" height="920" rx="24" fill="none" stroke="${accent}" stroke-width="8"/>`
    + text(["SONG CONTEST"], 150, 40, accent) + text(wrap(name, 16), 300, 76, "#fff") + text(wrap(prompt, 34), 560, 36, "#ddd", 400)
    + text(wrap(`Prize: ${prize_text}`, 30), 780, 38, accent) + (presented_by ? text([`Presented by ${presented_by}`], 920, 30, "#aaa", 400) : "") + "</svg>";
}
