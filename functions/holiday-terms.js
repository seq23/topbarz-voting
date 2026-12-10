// /holiday-terms: Scooter's Guest Recording Terms for the holiday booth, served only where the party
// is on (preview), and in production only once Scooter says go live (HOLIDAY_EVENT), like /holiday-rules.
import { holidayOn } from "./_lib/party.js";

export async function onRequest(context) {
  if (holidayOn(context.env)) return context.next();
  return new Response("Nothing on right now.", { status: 404, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
}
