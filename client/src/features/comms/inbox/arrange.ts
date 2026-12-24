/** Small facts the mail list, the open conversation and their controls share. */
import type { MailArrange } from "@/lib/preferences";

export const NEWEST_FIRST: MailArrange = { sort: "date", dir: "desc" };

const KINDS: Record<string, string> = { client: "Client", lead: "Lead", dossier: "File", supplier: "Supplier", invoice: "Invoice" };

/**
 * What to call the linked record when its name did not come: the reader may not open that kind of record,
 * or it lives in TEST. The kind alone, never the code behind it ("Lead a964163d", seen 23/12/2026).
 */
export const recordKind = (ref?: string | null) => KINDS[String(ref || "").split(":")[0]] || "Record";

/** Whether a list in this order can start at a letter. */
export const hasLetters = (sort?: MailArrange["sort"]) => sort === "from" || sort === "to" || sort === "subject";
