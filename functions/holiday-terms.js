// /holiday-terms: Scooter's Guest Recording Terms for the holiday booth, served only where the party
// is on (preview), and in production only once Scooter says go live (HOLIDAY_EVENT), like /holiday-rules.
import { holidayOn } from "./_lib/party.js";
import { freshPage, withParts } from "./_lib/parts.js";
import { decemberLinks } from "./_lib/december-links.js";

export async function onRequest(context) {
  if (holidayOn(context.env)) return withParts(context, decemberLinks(context.env, await freshPage(context)));
  return new Response("Nothing on right now.", { status: 404, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
}
