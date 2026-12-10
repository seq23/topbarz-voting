// /entry: the CultureCon contest entry page (its own prize: studio time at Studio 404). While the holiday
// party is on, that page would contradict Scooter's holiday rules (another prize), so it sends people to
// /holiday-rules instead (reviewer of #29, 10 Dec 2026). Off, the page is served as it always was.
import { holidayOn } from "./_lib/party.js";

export async function onRequest(context) {
  if (!holidayOn(context.env)) return context.next();
  return new Response(null, { status: 302, headers: { location: "/holiday-rules", "cache-control": "no-store" } });
}
