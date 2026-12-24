// The contest flyer is cut to 4:5 on the iPad before it is sent, so the picture is the size every phone shows and the file stays small.
// The person says which part shows. The server still checks what the bytes are; this only prepares them.
export const FLYER_W = 800;
export const FLYER_H = 1000;
export const FLYER_MAX_BYTES = 1.5 * 1024 * 1024;
export const UNREADABLE = "This photo type will not open here. Take a new one or skip.";
const STEP = 0.2;

const clamp = (at) => (Number.isFinite(at) ? Math.min(1, Math.max(0, at)) : 0.5);

// The biggest 4:5 window in a picture w by h; at says how far along the spare side it sits (0 top or left, 1 bottom or right).
export function cropRect(w, h, at = 0.5) {
  if (!(w > 0) || !(h > 0)) return null;
  const ratio = FLYER_W / FLYER_H;
  const cw = w / h > ratio ? Math.round(h * ratio) : w;
  const ch = w / h > ratio ? h : Math.round(w / ratio);
  return { sx: Math.floor((w - cw) * clamp(at)), sy: Math.floor((h - ch) * clamp(at)), sw: cw, sh: ch };
}

// A picked photo in; the opened picture out, or null when this browser cannot open that kind of file.
export async function openPhoto(file) {
  try {
    const bitmap = await createImageBitmap(file);
    return bitmap.width > 0 && bitmap.height > 0 ? bitmap : null;
  } catch { return null; }
}

function paint(canvas, bitmap, at) {
  const r = cropRect(bitmap.width, bitmap.height, at);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, FLYER_W, FLYER_H);
  ctx.drawImage(bitmap, r.sx, r.sy, r.sw, r.sh, 0, 0, FLYER_W, FLYER_H);
}

// The frame as a JPEG Blob, or null when it will not fit the limit.
async function toFlyer(canvas) {
  for (const q of [0.85, 0.7, 0.55]) {
    const blob = await new Promise((done) => canvas.toBlob(done, "image/jpeg", q));
    if (blob && blob.size <= FLYER_MAX_BYTES) return blob;
  }
  return null;
}

// Move the crop: drag inside the frame, or use the two buttons. onUse gets the JPEG (or null); onSkip leaves the flyer as it was.
export function cropper(bitmap, { h, onUse, onSkip }) {
  let at = 0.5, drag = null;
  const whole = cropRect(bitmap.width, bitmap.height, 0);
  const tall = bitmap.height - whole.sh, wide = bitmap.width - whole.sw;
  const spare = Math.max(tall, wide), upDown = tall >= wide;
  const canvas = h("canvas", { class: "v-crop", width: String(FLYER_W), height: String(FLYER_H), role: "img", "aria-label": "Your flyer picture. Drag to choose what shows." });
  const move = (to) => { at = clamp(to); canvas.dataset.at = at.toFixed(2); paint(canvas, bitmap, at); };
  canvas.addEventListener("pointerdown", (e) => { drag = { from: upDown ? e.clientY : e.clientX, at }; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener("pointermove", (e) => {
    if (!drag || !spare || !canvas.clientWidth) return;
    const shown = spare * (canvas.clientWidth / whole.sw);
    move(drag.at - ((upDown ? e.clientY : e.clientX) - drag.from) / shown);
  });
  for (const end of ["pointerup", "pointercancel"]) canvas.addEventListener(end, () => { drag = null; });
  const button = (label, onclick, cls = "btn btn-ghost") => h("button", { class: cls, type: "button", onclick }, label);
  const buttons = spare ? [button(upDown ? "Show more of the top" : "Show more of the left", () => move(at - STEP)), button(upDown ? "Show more of the bottom" : "Show more of the right", () => move(at + STEP))] : [];
  move(0.5);
  return h("div", { class: "v-cropper", "data-cropper": true }, canvas, ...buttons,
    button("Use this photo", async () => onUse(await toFlyer(canvas)), "btn"), button("Skip", onSkip));
}
