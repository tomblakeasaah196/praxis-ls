/** What the invoice's windows read of its supporting bills (BIL-05). */
import * as React from "react";
import { ApiError } from "@/lib/api-client";
import { fileReadyToInvoice } from "@/lib/finance-api";
import { getInvoicePackage, type InvoicePackage, type PackageBlocker } from "@/lib/invoice-package-api";
import { errMsg, useResource } from "@/lib/use-resource";
import { blockerText } from "./supporting-bills-words";

/** Read again each time the window opens: a bill is added any minute. */
export function useInvoiceBills(invoiceId: string | null) {
  const read = useResource(() => (invoiceId ? getInvoicePackage(invoiceId) : Promise.resolve(null)), [invoiceId], { fresh: true });
  const [pack, setPack] = React.useState<InvoicePackage | null>(null);
  React.useEffect(() => setPack(read.data ?? null), [read.data]);
  return { pack: pack?.invoice?.invoice_id === invoiceId ? pack : null, setPack };
}

/** What the server found when it opened every bill. */
export function billsRefused(e: unknown): PackageBlocker[] | null {
  if (!(e instanceof ApiError) || (e.code !== "SUPPORTING_BILLS_INCOMPLETE" && e.code !== "PACKAGE_FILE_UNREADABLE")) return null;
  const { blockers } = (e.fields || {}) as unknown as { blockers?: PackageBlocker[] };
  return Array.isArray(blockers) && blockers.length ? blockers : null;
}

/** Why the package was refused: what it names, in the reader's words, else what the server said. */
export function packageRefusal(e: unknown): string {
  const blockers = billsRefused(e);
  return blockers ? blockers.map(blockerText).join(" ") : errMsg(e);
}

/** Whether the chosen file can be invoiced, asked before anybody types a line. Null while nothing stands in the way. */
export function useFileNotReady(dossierId: string): string | null {
  const { data } = useResource(() => (dossierId ? fileReadyToInvoice(dossierId) : Promise.resolve(null)), [dossierId], { fresh: true });
  return (dossierId && data?.why_not) || null;
}
