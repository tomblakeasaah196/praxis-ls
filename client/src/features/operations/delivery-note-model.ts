/**
 * What the delivery note form opens with, and the body it sends.
 *
 * The form turns a blank into "absent" (`x || undefined`), which is right for a
 * new note and wrong for an edit: the API reads an absent key as "leave it
 * alone", so emptying the phone or the contact person and saving left the old
 * one on the note, and it printed on the next copy. On EDIT, a header field the
 * operator emptied is sent as `null`, and only when the note held a value.
 *
 * The same goes for the goods: removing every package line used to send no
 * `lines` at all, which kept them.
 */
import { deliveryProof } from "@praxis/shared";
import type * as api from "@/lib/operations-api";
import { withClears } from "@/lib/clear-on-edit";
import { localName } from "@/lib/i18n";

/** The optional header fields the form edits. The file and the entity are not
 *  here: the file is fixed once the note exists, and the entity follows it. */
export const CLEARABLE_HEADER = [
  "consignee",
  "city_zone",
  "contact_person",
  "address",
  "phone",
  "gate_note",
  "delivery_date",
] as const;

export function deliveryNotePatch(
  note: api.DeliveryNote,
  body: api.DeliveryNoteInput,
): api.DeliveryNoteInput {
  // A numbered note stays on its file and its company: the form shows them, and
  // the server refuses to change them.
  if (note.ref) body = { ...body, dossier_id: undefined, entity_id: undefined };
  const out = withClears({ ...body }, note, CLEARABLE_HEADER);
  if (out.lines === undefined && (note.lines?.length ?? 0) > 0) out.lines = [];
  return out;
}

/**
 * The boxes already on a note, as the form sends them back.
 *
 * A box picked from the file is named by its id: the server copies its number,
 * seal and weight again. A box typed by hand has nothing behind it, so all of
 * it travels, or saving another field would empty it.
 */
export function pickedContainers(note: api.DeliveryNote | undefined): api.DeliveryNoteContainer[] {
  return (note?.containers || []).map((c) => {
    const said = { notes: c.notes ?? null, redelivery_reason: c.redelivery_reason ?? null };
    if (c.dossier_container_unit_id) return { dossier_container_unit_id: c.dossier_container_unit_id, ...said };
    if (c.dossier_container_line_id)
      return { dossier_container_line_id: c.dossier_container_line_id, qty: c.qty ?? null, ...said };
    const kg = c.gross_weight_kg == null ? null : Number(c.gross_weight_kg);
    return { container_no: c.container_no, seal_no: c.seal_no ?? null, gross_weight_kg: kg, ...said };
  });
}

/** How many boxes that is: a group counts its quantity, a box counts one. */
export const boxCount = (picked: api.DeliveryNoteContainer[]): number =>
  picked.reduce((n, c) => n + (c.dossier_container_line_id ? Number(c.qty) || 1 : 1), 0);

/**
 * Corrected as its next version, which both sides sign again (SIG-01), and not
 * only opened: the client has signed it, or has the goods. So is a draft that
 * somebody signed all the same, which nothing else can change.
 */
export const becomesNextVersion = (n: Pick<api.DeliveryNote, "status" | "paper" | "client_signature">): boolean =>
  n.status === "DELIVERED" || (n.status === "DRAFT" && Boolean(n.paper?.signed)) || (n.status === "ISSUED" && Boolean(n.client_signature));

/** The step a note is at, of the four its page shows. A cancelled one is on none. */
export function noteStep(n: Pick<api.DeliveryNote, "status" | "approval_state" | "awaits_our_signature">): "PREPARE" | "APPROVE" | "SEND" | "SIGNED" | null {
  if (n.status === "CANCELLED") return null;
  if (n.status === "DELIVERED") return "SIGNED";
  // Approving signs it for us. One that could not be signed then is still there.
  if (n.status === "ISSUED") return n.awaits_our_signature ? "APPROVE" : "SEND";
  return n.approval_state === "PENDING" || n.approval_state === "APPROVED" ? "APPROVE" : "PREPARE";
}

/**
 * Its two signatures: the client's is given when the goods are received. Handed
 * over without one, who has the goods is said, and never as a signature (BIL-10).
 */
export const noteSignatures = (n: api.DeliveryNote) => {
  const unsigned = deliveryProof.notSigned(n.proof);
  return {
    ...n,
    signed_at: unsigned ? null : n.received_at,
    signed_by_name: unsigned ? null : n.received_by_name,
    remarks: n.reservations,
    handed: unsigned ? { name: n.received_by_name || "", at: n.received_at, reason: n.proof_reason, message: n.proof_vault_id } : null,
  };
};

/** The steps in the reader's language, in the order they are done. */
export const stepNames = (note: Pick<api.DeliveryNote, "steps_left">): string =>
  (note.steps_left || []).map((s) => localName(s.label_en, s.label_fr) || s.code).join(", ");

/** Nothing else is missing on the draft: the milestones are its next step, and its main button says so. */
export const milestonesAreNext = (note: api.DeliveryNote): boolean =>
  note.status === "DRAFT" && Boolean(note.steps_left?.length) && !note.issue_blockers?.length && !["PENDING", "APPROVED"].includes(note.approval_state || "");

/** The milestones of its file, where the steps are finished. */
export const milestonesPath = (note: Pick<api.DeliveryNote, "dossier_id">): string =>
  `/operations/files/${encodeURIComponent(note.dossier_id || "")}?tab=milestones`;
