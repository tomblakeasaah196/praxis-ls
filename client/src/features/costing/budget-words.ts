/**
 * A variance reads the same on every screen: the budget less what was spent, so
 * above zero is money left and below zero is over the budget. The word beside the
 * figure says it for whoever does not know the rule.
 */
import { tr } from "@/lib/i18n";
import { money } from "@/lib/format";

/** The figure with its sign: "+36,714,213 XAF", "-5,000 XAF". */
export const signed = (n: number | null | undefined, currency?: string) =>
  n === null || n === undefined ? "—" : `${n > 0 ? "+" : ""}${money(n, currency)}`;

export const budgetWord = (variance: number | null | undefined) =>
  variance === null || variance === undefined ? undefined : variance < 0 ? tr("Over budget") : tr("Within budget");

/** The rule in a sentence, for the ⓘ beside the title of a screen with variances. */
export const varianceRule = () => tr("The variance is the budget less the actual: above zero is money left, below zero is over the budget.");
