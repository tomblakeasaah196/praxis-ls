/** How a supplier's invoice is called and where it stands, on its list and its own page. */
import { tr, tv } from "@/lib/i18n";
import type * as api from "@/lib/procurement-api";

export const PAYABLES_PATH = "/payments/payables";

type Named = Pick<api.SupplierInvoice, "ref" | "supplier_ref">;
/** Its number, else the supplier's own: it takes ours when it is posted. */
export const billTitle = (b: Named): string =>
  b.ref || (b.supplier_ref ? tv("Draft of {{ref}}", { ref: b.supplier_ref }) : tr("Draft Supplier Invoice"));

/** Sent for approval, it is still a draft in the books: the reader is told it waits. */
export const billStatus = (status: string, waiting?: boolean): string => (waiting ? "SUBMITTED_FOR_APPROVAL" : status);
