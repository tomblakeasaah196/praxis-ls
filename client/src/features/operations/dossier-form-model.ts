/**
 * The body Edit Operations File sends.
 *
 * ONLY WHAT THE PERSON CHANGED IS SENT (FIL-03). The window used to send every
 * answer it held, so one opened before a colleague's save wrote the old values
 * back over the new ones.
 *
 * WHAT IS EMPTIED IS SENT. The client, the title and the person in charge are
 * optional on a file. A blank used to become an absent key, which the API reads
 * as "leave it alone", so taking the client off a file and saving kept the old
 * client. Each is an explicit `null`.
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

const blank = (v: unknown) => v === undefined || v === null || v === "";
const same = (a: unknown, b: unknown) => (blank(a) && blank(b)) || JSON.stringify(a) === JSON.stringify(b);

/** `opened` is the form as it opened. */
export function dossierBody(
  s: DossierFormState,
  opened: DossierFormState,
): Partial<api.DossierInput> & { details?: Record<string, unknown> } {
  const body: Partial<api.DossierInput> & { details?: Record<string, unknown> } = {};
  if (s.entityId !== opened.entityId) body.entity_id = s.entityId;
  if (s.clientId !== opened.clientId) body.client_id = s.clientId || null;
  if (s.title.trim() !== opened.title.trim()) body.title = s.title.trim() || null;
  if (s.inChargeId !== opened.inChargeId) body.owner_ops_id = s.inChargeId || null;
  // Another service asks its own questions: all that is on screen is its answer.
  const switched = !!s.serviceTypeId && s.serviceTypeId !== opened.serviceTypeId;
  if (switched) body.service_type_id = s.serviceTypeId;
  const details = Object.fromEntries(
    Object.entries(s.values).filter(([key, v]) => switched || !same(v, opened.values[key])),
  );
  if (Object.keys(details).length) body.details = details;
  return body;
}
