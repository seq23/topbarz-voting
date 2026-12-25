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
  await put(row);
  retryNow();
}

export async function savedMix(take) {
  return memory.get(`${take}:mix`)?.wav || (await tx("readonly", (s) => s.get(`${take}:mix`)).catch(() => null))?.wav || null;
}

const put = (row) => tx("readwrite", (s) => s.put(row)).catch(() => { memory.set(row.key, row); });

// The ceiling: a file that has failed for a whole day stops being sent. It stays on this device, the check-in lists it for
// headquarters, and it is sent again only when somebody there asks.
export const waiting = async () => (await all()).filter((r) => !r.refused && !r.stopped).length;
export const kept = async () => (await all()).filter((r) => r.stopped).map(({ session, take, part }) => ({ session, take, part }));
const tell = async () => {
  const left = await waiting(), held = (await kept()).length;
  listeners.forEach((fn) => fn(left, held));
  return left;
};
export function onUploads(fn) { listeners.add(fn); tell(); return () => listeners.delete(fn); }

export async function retryKept() {
  for (const { stopped, failing_since, ...row } of await all()) if (stopped || failing_since) await put(row);
  retryNow();
}

export function retryNow() { delay = 2000; clearTimeout(timer); pump(); }

async function pump() {
  if (busy) return;
  busy = true;
  let stuck = false;
  try {
    for (const row of await all()) {
      if (row.stopped) continue;
      if (row.refused) { if (Date.now() - row.saved_at > DAY) await drop(row.key); continue; }
      let status = 0;
      try {
        status = (await fetch(`/api/session/takes/upload?session=${row.session}&take=${row.take}&part=${row.part}`, { method: "PUT", body: row.wav, headers: { "content-type": "audio/wav" } })).status;
      } catch { /* no internet */ }
      if (status === 200) await drop(row.key);
      else if ([400, 404, 409, 413].includes(status)) { // it can never be accepted: stop asking, keep it a day for the team
        await put({ ...row, refused: status });
      } else {
        const now = Date.now(), stopped = now - (row.failing_since || now) >= DAY;
        await put({ ...row, failing_since: row.failing_since || now, stopped });
        if (!stopped) { // the server or the line is down: every file has been failing since now at the latest
          for (const other of await all()) if (!other.failing_since && !other.refused) await put({ ...other, failing_since: now });
          stuck = true;
          break;
        }
      }
      await tell();
    }
  } finally { busy = false; }
  const left = await tell();
  if (left) { timer = setTimeout(pump, stuck ? delay : 0); if (stuck) delay = Math.min(30000, delay * 2); }
}

window.addEventListener("online", retryNow);
