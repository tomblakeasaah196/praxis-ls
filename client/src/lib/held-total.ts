/**
 * What a person's open advances come to: in their own currency while they all
 * share one, else in francs, each at the rate it was paid out at.
 */
export interface HeldCash {
  open_balance?: number | string | null;
  currency?: string | null;
  exchange_rate_to_xaf?: number | string | null;
}

const cents = (n: number) => Math.round(n * 100) / 100;

export function heldTotal(rows: readonly HeldCash[]): { amount: number; currency: string } {
  const currencies = new Set(rows.map((r) => r.currency || "XAF"));
  if (currencies.size <= 1) {
    return { amount: cents(rows.reduce((s, r) => s + Number(r.open_balance || 0), 0)), currency: [...currencies][0] || "XAF" };
  }
  const francs = rows.reduce((s, r) => s + Math.round(Number(r.open_balance || 0) * Number(r.exchange_rate_to_xaf || 1)), 0);
  return { amount: francs, currency: "XAF" };
}
