/** What a draft invoice or credit note still needs before it can be posted. */
import { pickCharge, sayWhyNoVat } from "@/lib/charge-refusal";
import type { InvoiceTotals } from "@/lib/finance-api";
import { tr } from "@/lib/i18n";
import { billedAgainText } from "./billed-on";

/** One sentence for each thing still missing. `say` words the two a form asks for. */
export function stillNeeds(
  draft: Pick<InvoiceTotals, "missing" | "unnamed" | "vat_reasons" | "billed_again"> | null,
  say: Record<"client_id" | "dossier_id", string>,
): string[] {
  return [
    ...new Set([
      ...(draft?.missing ?? []).map((what) => tr(say[what])),
      ...(draft?.unnamed ?? []).map((l) => pickCharge(l)),
      ...(draft?.vat_reasons ?? []).map((l) => sayWhyNoVat(l)),
      ...(draft?.billed_again ?? []).map((l) => billedAgainText(l)),
    ]),
  ];
}
