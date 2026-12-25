// The three waits at a booth, in one place. Each is a settings row, so the owner changes it here and no code changes.
import { requireIntSetting } from "../core/settings.js";
import { putSettings } from "./db.js";

export const WAITS = [
  { key: "access_code_minutes", label: "Minutes a guest has to get in once it is their turn", min: 5, max: 60 },
  { key: "unpaid_minutes", label: "Minutes a payment page holds a place before anyone has paid", min: 5, max: 30 },
  { key: "line_minutes", label: "Minutes to allow for each guest (sets the wait we tell people)", min: 1, max: 60 },
];

export async function readWaits(env, booth) {
  const scope = { booth_id: booth.id, venue_id: booth.venue_id };
  return Promise.all(WAITS.map(async (w) => ({ ...w, value: await requireIntSetting(env, w.key, scope) })));
}

// Every one of the three, each a whole number inside its limits, or nothing at all is changed.
export function newWaits(body) {
  const values = {};
  for (const w of WAITS) {
    const n = Number(body[w.key]);
    if (!Number.isInteger(n) || n < w.min || n > w.max) return { error: `${w.label}: a whole number from ${w.min} to ${w.max}.` };
    values[w.key] = n;
  }
  return { values };
}

export const saveWaits = (env, booth, values, now) => putSettings(env, `booth:${booth.id}`, values, now.toISOString());
