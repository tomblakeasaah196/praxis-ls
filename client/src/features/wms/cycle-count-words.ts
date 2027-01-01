/** What a stock count is called, on its list and on its page. */
import { num } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import type { CycleCount } from "@/lib/wms-api";

export const COUNTS_LIST = "/wms/cycle-counts";

/** Its number, or the start of its id on one made before they were numbered. */
export const countRef = (c: Pick<CycleCount, "doc_number" | "cycle_count_id">): string => c.doc_number || c.cycle_count_id.slice(0, 8);
export const countTitle = (c: Pick<CycleCount, "doc_number" | "cycle_count_id">): string => c.doc_number || `${tr("Stock Count")} ${countRef(c)}`;

/** A signed difference, "+3" or "-2". */
export const signed = (n: number): string => (n > 0 ? `+${num(n)}` : num(n));

/** What the count found, in words, and whether the stock was right. */
export function countResult({ discrepancy_summary: s }: Pick<CycleCount, "discrepancy_summary">): { right: boolean; words: string } {
  if (!s || !s.has_discrepancy) return { right: true, words: tr("Stock Right") };
  return { right: false, words: tv("{{count}} off, net {{net}}", { count: s.off_lines, net: signed(s.net_variance) }) };
}
