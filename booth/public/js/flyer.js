// The contest flyer is cut to 4:5 on the iPad before it is sent, so the picture is the size every phone shows and the file stays small.
// The server still checks what the bytes are; this only prepares them.
export const FLYER_W = 800;
export const FLYER_H = 1000;
export const FLYER_MAX_BYTES = 1.5 * 1024 * 1024;

// The biggest 4:5 window in the middle of a picture w by h.
export function cropRect(w, h) {
  if (!(w > 0) || !(h > 0)) return null;
  const ratio = FLYER_W / FLYER_H;
  const cw = w / h > ratio ? Math.round(h * ratio) : w;
  const ch = w / h > ratio ? h : Math.round(w / ratio);
  return { sx: Math.floor((w - cw) / 2), sy: Math.floor((h - ch) / 2), sw: cw, sh: ch };
}

// A picked photo in, a 4:5 JPEG Blob out (or null when it cannot be read as a picture or will not fit the limit).
export async function flyerFromFile(file) {
  let bitmap;
  try { bitmap = await createImageBitmap(file); } catch { return null; }
  const r = cropRect(bitmap.width, bitmap.height);
  if (!r) return null;
  const canvas = document.createElement("canvas");
  canvas.width = FLYER_W; canvas.height = FLYER_H;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, FLYER_W, FLYER_H);
  ctx.drawImage(bitmap, r.sx, r.sy, r.sw, r.sh, 0, 0, FLYER_W, FLYER_H);
  for (const q of [0.85, 0.7, 0.55]) {
    const blob = await new Promise((done) => canvas.toBlob(done, "image/jpeg", q));
    if (blob && blob.size <= FLYER_MAX_BYTES) return blob;
  }
  return null;
}
