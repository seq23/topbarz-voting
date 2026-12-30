// /entry: the CultureCon contest entry page (its own prize: studio time at Studio 404). While the holiday
// party is on, that page would contradict Scooter's holiday rules (another prize), so it sends people to
// /holiday-rules instead (reviewer of #29, 10 Dec 2026). Off, the page is served as it always was.
import { holidayOn, nyeOn } from "./_lib/party.js";
import { freshPage, withParts } from "./_lib/parts.js";

export async function onRequest(context) {
  if (!holidayOn(context.env)) return withParts(context, await freshPage(context));
  return new Response(null, { status: 302, headers: { location: nyeOn(context.env) ? "/" : "/holiday-rules", "cache-control": "no-store" } });
}
