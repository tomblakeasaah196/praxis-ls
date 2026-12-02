/**
 * The body Edit Delivery Note sends.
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

export function deliveryNotePatch(
  note: api.DeliveryNote,
  body: api.DeliveryNoteInput,
): api.DeliveryNoteInput {
  const out = withClears({ ...body }, note, CLEARABLE_HEADER);
  if (out.lines === undefined && (note.lines?.length ?? 0) > 0) out.lines = [];
  return out;
}
