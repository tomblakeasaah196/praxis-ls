/**
 * Whose request is this? (E2E-45)
 *
 * A link, or a page read again, can carry only the request
 * (`/sales/leads?request=<id>`). The Leads list then opened the FIRST company of
 * the list with somebody else's request over it, so Mark Won named the wrong
 * company and New Quotation sent the wrong one. The request knows its own
 * company, and this asks it, before anything is opened.
 */
import { useResource } from "@/lib/use-resource";
import { fetchRequest, type RequestRow } from "@/lib/lead-api";

export type RequestCompany = { lead_id: string; company_name: string };

/** The company a request sits on: the one its row was merged into, when it was. */
export function companyOf(r: RequestRow | null | undefined): RequestCompany | null {
  const id = r ? r.lead_merged_into || r.lead_id : null;
  return id ? { lead_id: String(id), company_name: String(r?.lead_company_name || r?.requester_company || "") } : null;
}

/** `asking` while the answer is on its way: nothing else may be opened meanwhile. */
export function useRequestCompany(requestId: string | null): { company: RequestCompany | null; asking: boolean } {
  const res = useResource<RequestRow | null>(
    () => (requestId ? fetchRequest(requestId) : Promise.resolve(null)),
    [requestId],
  );
  if (!requestId) return { company: null, asking: false };
  // A request that cannot be read (deleted, or another account's) names no
  // company: the list opens as usual and the sheet says what is wrong with it.
  return { company: companyOf(res.data), asking: res.loading && !res.error };
}
