/**
 * The same money in two currencies (E2E-95): what a payment in euros takes from
 * an account in francs, or what a transfer in dollars is worth to the client,
 * at the day's rate. The server works it out, as it will when it posts; nothing
 * is asked when both sides are in one currency, which is nearly always.
 */
import { tenant } from "./api-client";
import { currentLocale, tv } from "./i18n";
import { dateDmy } from "./format";
import { useDebounced } from "./use-debounced";
import { useResource } from "./use-resource";

export type Exchange = {
  /** The day whose rates were used. */
  on: string;
  amount: number;
  currency: string;
  account_amount: number;
  account_currency: string;
  /** Francs for one unit of each. */
  rate: number;
  account_rate: number;
};

const codeOf = (code?: string | null) => String(code || "XAF").toUpperCase();

export type CrossRate = {
  /** The two sides are in different currencies, so two amounts are needed. */
  crosses: boolean;
  /** The document's currency, and the account's. */
  currency: string;
  accountCurrency: string;
  /** What the day's rate says of the amount typed; null until it is known. */
  data: Exchange | null;
  error: string | null;
};

/** Give the one amount that is typed: the document's, or the account's own. */
export function useExchange({
  account,
  currency,
  amount,
  accountAmount,
  on,
}: {
  account: { treasury_account_id: string; currency?: string | null } | null | undefined;
  /** The document's currency; francs when it says none. */
  currency?: string | null;
  amount?: number;
  accountAmount?: number;
  on: string;
}): CrossRate {
  const from = codeOf(currency);
  const to = account ? codeOf(account.currency) : from;
  const crosses = from !== to;
  const typed = Number(accountAmount ?? amount ?? 0);
  const ask = new URLSearchParams({ currency: from, on, [accountAmount === undefined ? "amount" : "account_amount"]: String(typed) });
  const wanted = account && crosses && typed > 0 && on ? `/treasury-accounts/${account.treasury_account_id}/exchange?${ask}` : "";
  const path = useDebounced(wanted, 300);
  const { data, error } = useResource<Exchange | null>(() => (path ? tenant<Exchange>(path) : Promise.resolve(null)), [path]);
  const answered = path === wanted;
  return { crosses, currency: from, accountCurrency: to, data: answered ? data : null, error: answered && wanted ? error : null };
}

/** "1 EUR = 655.957 XAF on 25/12/2026", from whichever side is worth more. */
export function rateLine(x: Exchange): string {
  const straight = x.rate >= x.account_rate;
  const rate = straight ? x.rate / x.account_rate : x.account_rate / x.rate;
  return tv("1 {{from}} = {{rate}} {{to}} on {{date}}", {
    from: straight ? x.currency : x.account_currency,
    to: straight ? x.account_currency : x.currency,
    rate: rate.toLocaleString(currentLocale(), { maximumFractionDigits: 6 }),
    date: dateDmy(x.on),
  });
}
