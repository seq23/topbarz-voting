// POST /api/admin/location { booth, details? | hours? | contact? | repair? }: one of the four. Anything that looks like a Wi-Fi password is refused.
import { newId } from "../../_lib/core/http.js";
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { DETAIL_FIELDS, addRepair, contacts, saveContact, saveDetails, saveHours, venueForBooth } from "../../_lib/admin/db.js";
import { hqPost, note, refuse } from "../../_lib/admin/route.js";

const text = (v, max) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const PASSWORD = /(pass\s*word|passcode|passphrase|\bpwd\b|\bpw\b|wi-?fi\s*(key|code))\s*[:=]?/i;
const holdsPassword = (values) => values.some((v) => v && PASSWORD.test(v));

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
// [{ weekday, open, close }] for the days the bar opens, or null if any of it is not a time. A day with both boxes empty is closed.
function week(hours) {
  if (!Array.isArray(hours) || hours.length > 7) return null;
  const days = hours.filter((d) => d && (d.open || d.close));
  const fine = days.every((d) => Number.isInteger(d.weekday) && d.weekday >= 0 && d.weekday <= 6 && TIME.test(d.open) && TIME.test(d.close));
  return fine && new Set(days.map((d) => d.weekday)).size === days.length ? days : null;
}
const post = hqPost(async ({ env, body, acct, now }) => {
  const v = await venueForBooth(env, String(body.booth || ""));
  if (!v) return refuse("unknown_booth", 404, "That booth does not exist.");
  if (v.is_made_up) return refuse("sample_booth", 409, "This is a made-up sample location.");
  const iso = now.toISOString();
  if (body.details && typeof body.details === "object") {
    const values = Object.fromEntries(DETAIL_FIELDS.map((f) => [f, text(body.details[f], 1000)]));
    if (holdsPassword(Object.values(values))) return refuse("no_passwords", 400, "Never write a Wi-Fi password here. Say who manages the Wi-Fi instead.");
    await saveDetails(env, v.venue_id, values, iso);
    await note(env, acct, "location_saved", v.slug);
    return json({ ok: true, message: "Saved." });
  }
  if (body.hours) {
    const days = week(body.hours);
    if (!days) return refuse("bad_hours", 400, "Give both an opening and a closing time, or leave both empty for a closed day.");
    await saveHours(env, v.venue_id, days, iso);
    await note(env, acct, "hours_saved", v.slug);
    return json({ ok: true, message: days.length ? "Saved. Down alerts now wait for opening hours." : "Saved. No opening hours are set." });
  }
  if (body.contact && typeof body.contact === "object") {
    const c = body.contact;
    const slot = { main: ["Main contact", 0], backup: ["Backup contact", 0], after_hours: ["After hours", 1] }[c.slot];
    const [name, phone, email] = [text(c.name, 80), text(c.phone, 30), text(c.email, 120)];
    if (!slot || !name) return refuse("contact_name", 400, "Add a name.");
    if (!phone && !email) return refuse("contact_reach", 400, "Add a phone number or an email.");
    if (phone && !/^[+()\d\s.-]{7,30}$/.test(phone)) return refuse("contact_phone", 400, "That phone number does not look right.");
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return refuse("contact_email", 400, "That email does not look right.");
    const old = (await contacts(env)).find((x) => x.venue_id === v.venue_id && x.role === slot[0]);
    await saveContact(env, { id: old?.id || newId("con"), venue_id: v.venue_id, role: slot[0], name, phone, email, after_hours: slot[1], now: iso });
    await note(env, acct, "contact_saved", v.slug, { detail: { role: slot[0] } });
    return json({ ok: true, message: "Saved." });
  }
  const words = text(body.repair, 500);
  if (!words) return refuse("nothing_to_save", 400, "Write what broke and how it was fixed.");
  if (holdsPassword([words])) return refuse("no_passwords", 400, "Never write a Wi-Fi password here.");
  await addRepair(env, { id: newId("srv"), booth_id: v.booth_id, venue_id: v.venue_id, kind: "repair", note: words, by: acct.id, now: iso });
  await note(env, acct, "repair_added", v.slug);
  return json({ ok: true, message: "Added to the repair history." });
});
export const onRequest = methods({ POST: post });
