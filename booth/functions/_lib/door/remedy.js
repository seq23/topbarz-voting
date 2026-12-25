// A lost turn fixes itself (decision 18). Two ways, each at most once, both enforced by the database:
//   make_good    the booth broke: every paid guest who had not started gets a new code, once per outage. They may take a refund instead.
//   replacement  the guest's own button: one new code per order within replacement_hours, for a code that ran out or a turn with no song.
import { newId } from "../core/http.js";
import { requireIntSetting } from "../core/settings.js";
import { settleRemedy } from "../money/db.js";
import { drawCode } from "../pay/fulfil.js";
import { redeemRemedy } from "./db.js";

export async function replacementCutoff(env, booth, now) {
  const hours = await requireIntSetting(env, "replacement_hours", { booth_id: booth.id, venue_id: booth.venue_id });
  return new Date(now.getTime() - hours * 3600_000).toISOString();
}

export async function claimRemedy(env, { order_id, incident, kind, bound, now, draw = drawCode }) {
  const id = newId("rem");
  const ref = kind === "replacement" ? `reissue:${order_id}` : `make_good:${order_id}:${incident}`;
  const ledger = () => settleRemedy(env, { remedy_id: id, ref, kind: kind === "replacement" ? "reissue" : "make_good", now });
  // A drawn code that somebody else at this booth is holding rolls the whole claim back: draw again.
  for (let tries = 0; tries < 40; tries++) {
    try {
      return await redeemRemedy(env, { id, order_id, incident, kind, bound, code: draw(), now, ledger: ledger() });
    } catch (e) {
      if (!/UNIQUE constraint failed: access_codes/.test(String(e?.message))) throw e;
    }
  }
  throw new Error("REMEDY_NO_CODE");
}
