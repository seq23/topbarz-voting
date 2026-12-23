// Every take is saved on this device first, then sent, and sent again until the server has it. It is deleted here only once the
// server says it arrived. The queue belongs to the page, not to a customer: it keeps going after the booth resets or reloads.
const DB = "topbarz-booth", STORE = "uploads";
const DAY = 24 * 3600 * 1000;
const memory = new Map(); // if this browser will not store files, the take still survives until the page closes
const listeners = new Set();
let busy = false, timer = null, delay = 2000;

const open = () => new Promise((ok, no) => {
  const r = indexedDB.open(DB, 1);
  r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: "key" });
  r.onsuccess = () => ok(r.result);
  r.onerror = () => no(r.error);
});
async function tx(mode, fn) {
  const db = await open();
  try {
    return await new Promise((ok, no) => {
      const t = db.transaction(STORE, mode), req = fn(t.objectStore(STORE));
      t.oncomplete = () => ok(req?.result);
      t.onerror = t.onabort = () => no(t.error);
    });
  } finally { db.close(); }
}
const all = async () => [...memory.values(), ...((await tx("readonly", (s) => s.getAll()).catch(() => [])) || [])];
const drop = async (key) => { memory.delete(key); await tx("readwrite", (s) => s.delete(key)).catch(() => {}); };

export async function save(item) {
  const row = { ...item, key: `${item.take}:${item.part}`, saved_at: Date.now() };
  await tx("readwrite", (s) => s.put(row)).catch(() => { memory.set(row.key, row); });
  retryNow();
}

export async function savedMix(take) {
  return memory.get(`${take}:mix`)?.wav || (await tx("readonly", (s) => s.get(`${take}:mix`)).catch(() => null))?.wav || null;
}

export const waiting = async () => (await all()).filter((r) => !r.refused).length;
export function onUploads(fn) { listeners.add(fn); waiting().then(fn); return () => listeners.delete(fn); }

export function retryNow() { delay = 2000; clearTimeout(timer); pump(); }

async function pump() {
  if (busy) return;
  busy = true;
  let stuck = false;
  try {
    for (const row of await all()) {
      if (row.refused) { if (Date.now() - row.saved_at > DAY) await drop(row.key); continue; }
      let status = 0;
      try {
        status = (await fetch(`/api/session/takes/upload?session=${row.session}&take=${row.take}&part=${row.part}`, { method: "PUT", body: row.wav, headers: { "content-type": "audio/wav" } })).status;
      } catch { /* no internet */ }
      if (status === 200) await drop(row.key);
      else if ([400, 404, 413].includes(status)) { // it can never be accepted: stop asking, keep it a day for the team
        const refused = { ...row, refused: status };
        await tx("readwrite", (s) => s.put(refused)).catch(() => { memory.set(row.key, refused); });
      } else { stuck = true; break; }
      const left = await waiting();
      listeners.forEach((fn) => fn(left));
    }
  } finally { busy = false; }
  const left = await waiting();
  listeners.forEach((fn) => fn(left));
  if (left) { timer = setTimeout(pump, stuck ? delay : 0); if (stuck) delay = Math.min(30000, delay * 2); }
}

window.addEventListener("online", retryNow);
