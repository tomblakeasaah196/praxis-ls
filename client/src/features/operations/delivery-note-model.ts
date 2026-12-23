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
import type * as api from "@/lib/operations-api";
import { withClears } from "@/lib/clear-on-edit";

/** The optional header fields the form edits. The file and the entity are not
 *  here: the file is fixed once the note exists, and the entity follows it. */
export const CLEARABLE_HEADER = [
  "consignee",
  "city_zone",
  "contact_person",
  "address",
  "phone",
  "delivery_date",
] as const;

/** What may still change once the note is issued: where the driver goes, and
 *  when. Mirrors POST_ISSUE_EDITABLE_FIELDS in delivery_note.rules. */
export const POST_ISSUE_FIELDS = ["city_zone", "contact_person", "address", "phone", "delivery_date"] as const;

export function deliveryNotePatch(
  note: api.DeliveryNote,
  body: api.DeliveryNoteInput,
): api.DeliveryNoteInput {
  if (note.status === "ISSUED") {
    const src = body as Record<string, unknown>;
    const open = Object.fromEntries(POST_ISSUE_FIELDS.filter((k) => src[k] !== undefined).map((k) => [k, src[k]]));
    return withClears(open as api.DeliveryNoteInput, note, POST_ISSUE_FIELDS);
  }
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
