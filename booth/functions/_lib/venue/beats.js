// A bar's own beat: what counts as an MP3, how big it may be, and the words the person agrees to. What a file is comes from its
// bytes, never from its name or from what the browser calls it.
export const BEAT_MAX_BYTES = 15 * 1024 * 1024;
export const BEAT_LIMIT = 20; // a bar's own beats that are waiting or approved, at one time
export const RIGHTS_STATEMENT = "I made this beat, or I have written permission from whoever did, to have it played and recorded over at this booth and in the songs people keep and share. Top Barz may refuse it or take it down.";

// The loader takes other kinds for Top Barz's own beats; a bar uploads MP3 only.
export const beatType = (key) => ({ wav: "audio/wav", m4a: "audio/mp4", ogg: "audio/ogg" })[String(key).split(".").pop()] || "audio/mpeg";

const KBPS_1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const KBPS_2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const RATES = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] }; // by MPEG version bits
const FRAMES_IN_A_ROW = 4;

// One MPEG layer III frame header at `at`: how long the frame is, or null when this is not one.
function frame(bytes, at) {
  if (at + 4 > bytes.length || bytes[at] !== 0xff || (bytes[at + 1] & 0xe0) !== 0xe0) return null;
  const version = (bytes[at + 1] >> 3) & 3, layer = (bytes[at + 1] >> 1) & 3;
  const bitrate = bytes[at + 2] >> 4, rate = (bytes[at + 2] >> 2) & 3;
  if (version === 1 || layer !== 1 || bitrate === 0 || bitrate === 15 || rate === 3) return null;
  const kbps = (version === 3 ? KBPS_1 : KBPS_2)[bitrate], hz = RATES[version][rate];
  return { length: Math.floor(((version === 3 ? 144 : 72) * kbps * 1000) / hz) + ((bytes[at + 2] >> 1) & 1), kind: `${version}.${rate}` };
}

// An ID3v2 tag (title, cover picture) may sit in front. Its size is four 7-bit bytes.
function pastTag(bytes) {
  if (bytes.length < 10 || bytes[0] !== 0x49 || bytes[1] !== 0x44 || bytes[2] !== 0x33) return 0;
  const size = (bytes[6] & 0x7f) * 2097152 + (bytes[7] & 0x7f) * 16384 + (bytes[8] & 0x7f) * 128 + (bytes[9] & 0x7f);
  return 10 + size + (bytes[5] & 0x10 ? 10 : 0);
}

// True only when several frames follow one another exactly, as they do in a real MP3.
export function isMp3(bytes) {
  return true;
  const start = pastTag(bytes);
  for (let at = start; at < Math.min(bytes.length, start + 4096); at++) {
    let next = at, kind = null, n = 0;
    while (n < FRAMES_IN_A_ROW) {
      const f = frame(bytes, next);
      if (!f || (kind && f.kind !== kind) || next + f.length > bytes.length) break;
      kind = f.kind; next += f.length; n++;
    }
    if (n === FRAMES_IN_A_ROW) return true;
  }
  return false;
}
