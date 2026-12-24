/**
 * The body Edit Operations File sends.
 *
 * WHAT IS EMPTIED IS SENT. The client, the title and the person in charge are
 * optional on a file. A blank used to become an absent key, which the API reads
 * as "leave it alone", so taking the client off a file and saving kept the old
 * client. Each is now an explicit `null`, sent only when the file held one.
 *
 * The service type is not cleared this way: it carries the milestone chain and
 * the detail form, so the form does not offer a blank for it.
 */
import type * as api from "@/lib/operations-api";

export type DossierFormState = {
  entityId: string;
  clientId: string;
  serviceTypeId: string;
  title: string;
  inChargeId: string;
  /** Only the answers the form shown asks for (`answersFor`). */
  values: Record<string, unknown>;
};

export function dossierBody(
  row: api.Dossier,
  s: DossierFormState,
): Partial<api.DossierInput> & { details?: Record<string, unknown> } {
  return {
    entity_id: s.entityId,
    client_id: s.clientId || (row.client_id ? null : undefined),
    service_type_id: s.serviceTypeId || undefined,
    title: s.title.trim() || (row.title ? null : undefined),
    owner_ops_id: s.inChargeId || (row.owner_ops_id ? null : undefined),
    details: s.values,
  };
}
