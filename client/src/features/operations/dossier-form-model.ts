/**
 * The body New/Edit Operations File sends.
 *
 * The client is optional on a file, and the picker offers a blank. On EDIT that
 * blank used to become an absent key, which the API reads as "leave it alone",
 * so taking the client off a file and saving kept the old client. It is now an
 * explicit `null`, sent only when the file held a client.
 *
 * The service type is not cleared this way: it carries the milestone chain and
 * the detail form, so the edit form does not offer a blank for a file that has
 * one (see `dossier-form.tsx`).
 */
import type * as api from "@/lib/operations-api";

export type DossierFormState = {
  entityId: string;
  clientId: string;
  serviceTypeId: string;
  values: Record<string, unknown>;
};

export function dossierBody(
  row: api.Dossier | null,
  s: DossierFormState,
): api.DossierInput & { details?: Record<string, unknown> } {
  return {
    entity_id: s.entityId,
    client_id: s.clientId || (row?.client_id ? null : undefined),
    service_type_id: s.serviceTypeId || undefined,
    details: s.values,
  };
}
