// The refund button's page-side rules, apart from the screen so they can be tested.
const usd = (cents) => `$${((cents || 0) / 100).toFixed(2)}`;

// The dollars an owner types for a refund, as exact cents. Zero is refused: an amount left out means everything to the server.
export function refundAmount(typed) {
  const text = String(typed).trim().replace("$", "");
  const cents = Math.round(Number(text) * 100);
  if (!text || !Number.isFinite(cents) || cents < 0) return { error: "Type the amount as a number, like 1.50." };
  if (cents === 0) return { error: "Type an amount above zero." };
  return { amount_cents: cents };
}

// What the press sends: a paid visit always sends the exact cents typed; only a visit that cost nothing leaves the amount out.
// null = they closed the question.
export async function refundAsk(visit, ask) {
  if (!(visit.price_cents > 0)) return {};
  const typed = await ask({ title: "Refund this visit", input: "Dollars to send back", value: ((visit.price_cents - visit.refunded_cents) / 100).toFixed(2), yes: "Continue" });
  return typed ? refundAmount(typed) : null;
}

// Activity lines. "Refunded" is only ever a confirmed one. Lines from before the ledger carry no amount and were all simulated.
export const refundEvents = {
  refund_asked: (d) => `Refund asked for: ${usd(d.amount_cents)}`,
  refund_failed: (d) => `Refund of ${usd(d.amount_cents)} did not go through`,
  refunded: (d) => `${d.amount_cents === undefined ? "Visit refunded" : `Refunded ${usd(d.amount_cents)}`}${d.simulated === false ? "" : " (simulated)"}`,
};
