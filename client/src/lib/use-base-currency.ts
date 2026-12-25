/**
 * What a screen needs from the company's currency table (Settings →
 * Currencies): the base currency's code, and how many decimals a currency has.
 *
 * The base currency code is for screens that label amounts in it.
 *
 * WHY. Several admin screens hardcoded "(XAF)" in field labels and column
 * headers, because the `*_xaf` columns they read are base-currency amounts. The
 * currency master (Settings → Currencies) already lets a tenant change the base
 * away from XAF; those labels would then lie. This hook resolves the actual
 * base code from `/currencies` so a label reads "(USD)" or "(EUR)" when that is
 * what the tenant actually runs in.
 *
 * Falls back to "XAF" while loading / when no currency is flagged base, which
 * is the seeded default — so a screen never renders "(null)" or an empty
 * suffix, and behaviour for the unconfigured case is unchanged.
 */
import * as React from "react";
import { currencies } from "@shared";
import { useQuery } from "@tanstack/react-query";
import { tenant } from "./api-client";
import { tenantKey } from "./query-client";

type CurrencyRow = { code: string; is_base?: boolean; decimals?: number | null };
const NONE: CurrencyRow[] = [];

function useCurrencyTable(): CurrencyRow[] {
  const { data } = useQuery<CurrencyRow[]>({
    queryKey: tenantKey("currencies"),
    queryFn: () => tenant<CurrencyRow[]>("/currencies"),
    staleTime: 5 * 60 * 1000,
  });
  return Array.isArray(data) ? data : NONE;
}

export function useBaseCurrency(): string {
  return useCurrencyTable().find((c) => c.is_base)?.code || "XAF";
}

/**
 * How many decimals a currency has: none for the franc, two for the euro and
 * the dollar (owner, 24/12/2026, E2E-83). What a screen rounds its own
 * arithmetic with, so that it shows what the server saves. The ISO reference
 * answers until the table is read, and for a code it does not hold.
 */
export function useDecimalsOf(): (code?: string | null) => number {
  const rows = useCurrencyTable();
  return React.useCallback(
    (code) => {
      const ccy = String(code || "XAF").toUpperCase();
      return rows.find((c) => c.code === ccy)?.decimals ?? currencies.decimalsFor(ccy);
    },
    [rows],
  );
}
