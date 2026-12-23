// Money is whole cents. One split function, integer math only, and one invariant: venue + platform + fee = price, always.
// There are NO default shares, prices or fee payers here: the caller passes them from the venue or campaign row, and anything
// missing or odd throws. A sale's split is saved on its order at sale time; reports read that, never today's settings.

const BASES = ["gross_sale", "net_of_fees"];
const PAYERS = ["platform", "venue"];

const isCents = (n) => Number.isInteger(n) && n >= 0;

export function splitSale({ price_cents, venue_share_bps, share_basis, fee_payer, fee_cents }) {
  if (!isCents(price_cents)) throw new Error("SPLIT_BAD_PRICE");
  if (!isCents(fee_cents)) throw new Error("SPLIT_BAD_FEE");
  if (!Number.isInteger(venue_share_bps) || venue_share_bps < 0 || venue_share_bps > 10000) throw new Error("SPLIT_BAD_SHARE");
  if (!BASES.includes(share_basis)) throw new Error("SPLIT_BAD_BASIS");
  if (!PAYERS.includes(fee_payer)) throw new Error("SPLIT_BAD_FEE_PAYER");
  if (fee_cents > price_cents) throw new Error("SPLIT_FEE_OVER_PRICE");

  const base = share_basis === "gross_sale" ? price_cents : price_cents - fee_cents;
  const share = Math.floor((base * venue_share_bps) / 10000);

  let venue_cents;
  let platform_cents;
  if (fee_payer === "platform") {
    venue_cents = share;
    platform_cents = price_cents - fee_cents - venue_cents;
  } else {
    // The venue bears the fee out of its share. If its share cannot cover it the venue gets 0 and the platform carries the rest.
    venue_cents = Math.max(0, share - fee_cents);
    platform_cents = price_cents - fee_cents - venue_cents;
  }
  if (platform_cents < 0) throw new Error("SPLIT_NEGATIVE_PLATFORM"); // venue share above 100% of what is left: refuse, never invent money
  if (venue_cents + platform_cents + fee_cents !== price_cents) throw new Error("SPLIT_INVARIANT");
  return { price_cents, fee_cents, venue_cents, platform_cents };
}

export const formatUsd = (cents) => `$${(cents / 100).toFixed(2)}`;
