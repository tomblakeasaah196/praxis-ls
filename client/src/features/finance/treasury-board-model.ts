/**
 * The Treasury › Accounts board's arithmetic, apart from its drawing so it can
 * be tested on its own (Transact restructure §7.1, TRX-61).
 */
import type * as api from "@/lib/treasury-api";

/** An account not reconciled for longer than this is flagged (§7.1). */
export const STALE_DAYS = 30;

/** Days since `iso`, or null when there is no date. */
export function daysSince(iso: string | null, now: Date = new Date()): number | null {
  if (!iso) return null;
  const then = new Date(iso);
  if (Number.isNaN(then.getTime())) return null;
  return Math.floor((now.getTime() - then.getTime()) / 86_400_000);
}

/** Never reconciled, or not for more than STALE_DAYS. */
export function isStale(a: Pick<api.AccountPosition, "last_reconciled_on">, now: Date = new Date()): boolean {
  const d = daysSince(a.last_reconciled_on, now);
  return d === null || d > STALE_DAYS;
}

/**
 * The answer as the board reads it: a missing or malformed `accounts` is no
 * accounts, so an odd reply shows the empty state rather than a crash.
 */
export function positionsOf(raw: unknown): api.Positions {
  const p = (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) as Partial<api.Positions>;
  return {
    accounts: Array.isArray(p.accounts) ? p.accounts : [],
    held_in_advances: Number(p.held_in_advances || 0),
    in_transit: Number(p.in_transit || 0),
  };
}

/**
 * The board's headline figures, from the accounts and the class 5 holdings.
 * Total Available adds only the accounts kept in the base currency: a euro
 * account's balance is not a number of francs, and the card shows it as is.
 */
export function boardTotals(p: api.Positions, baseCurrency: string, now: Date = new Date()) {
  const inBase = (a: api.AccountPosition) => !a.currency || a.currency === baseCurrency;
  return {
    available: p.accounts.filter(inBase).reduce((s, a) => s + Number(a.balance || 0), 0),
    inTransit: Number(p.in_transit || 0),
    heldInAdvances: Number(p.held_in_advances || 0),
    stale: p.accounts.filter((a) => isStale(a, now)).length,
  };
}

