// Every limit (recording length, attempts, countdown, code minutes, reset seconds, cooldowns ...) is a settings row, never a
// constant in code. The narrowest scope wins: booth:<id>, then venue:<id>, then global. Nothing here has a default.
import { settingRows } from "./db.js";

// Pure: pick the narrowest row. `rows` are { scope, value }.
export function pickSetting(rows, { booth_id, venue_id }) {
  const order = [booth_id && `booth:${booth_id}`, venue_id && `venue:${venue_id}`, "global"].filter(Boolean);
  for (const scope of order) {
    const row = rows.find((r) => r.scope === scope);
    if (row) return row.value;
  }
  return null;
}

export async function getSetting(env, key, scope = {}) {
  const scopes = [scope.booth_id && `booth:${scope.booth_id}`, scope.venue_id && `venue:${scope.venue_id}`, "global"].filter(Boolean);
  return pickSetting(await settingRows(env, key, scopes), scope);
}

// A setting the caller needs: missing or not a whole number is an error, never a made-up value.
export async function requireIntSetting(env, key, scope = {}) {
  const raw = await getSetting(env, key, scope);
  const n = raw === null ? NaN : Number(raw);
  if (!Number.isInteger(n)) throw new Error(`SETTING_MISSING:${key}`);
  return n;
}
