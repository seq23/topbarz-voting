// The local database is one file shared with the running booth, so a setup command can meet it mid-write and get SQLITE_BUSY:
// nothing was applied and the same command works a moment later. Only that refusal is tried again; any other failure is returned.
import { spawnSync as spawn } from "node:child_process";

export function spawnSync(cmd, args, options, { tries = 5, waitMs = 1000, start = spawn } = {}) {
  for (let n = 1; ; n++) {
    const r = start(cmd, args, options);
    if (r.status === 0 || n >= tries || !`${r.stderr ?? ""}${r.stdout ?? ""}`.includes("SQLITE_BUSY")) return r;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, waitMs);
  }
}
