/**
 * What the transit-order form sends on a save.
 *
 * Two rules the server enforces, mirrored here so a save does not fail:
 *
 * 1. "From the file" is a blank Issuing Entity. On a new order the server fills
 *    a blank from the operations file. On an edit a blank used to be dropped,
 *    which the PATCH reads as "leave it alone", so switching back to "From the
 *    file" kept the entity picked earlier. An edit now sends `null`, and the
 *    server looks the file's entity up again.
 *
 * 2. Once issued, only the departure date, the instructions and the document
 *    checklist may change (`POST_ISSUE_EDITABLE_FIELDS` in
 *    transit_order.rules). The form sent every field, so the server refused
 *    the whole save with LOCKED whatever had been edited.
 */
import type * as api from "@/lib/operations-api";

/** The form's answer when the regime is not one of the five the order prints. */
export const OTHER_REGIME = "OTHER";

/** What the Customs Regime field shows: a regime, "another one", or not answered yet. */
export const regimeChoice = (o: { customs_regime?: string | null; customs_regime_other?: string | null } | null) =>
  o?.customs_regime || (o?.customs_regime_other ? OTHER_REGIME : "");

/** And what that answer is saved as: one of the two, never both. */
export const regimeBody = (choice: string, other: string) => ({
  customs_regime: choice && choice !== OTHER_REGIME ? choice : null,
  customs_regime_other: choice === OTHER_REGIME ? other.trim() || null : null,
});

/** Mirrors POST_ISSUE_EDITABLE_FIELDS in transit_order.rules. */
export const POST_ISSUE_FIELDS = [
  "departure_date",
  "instructions",
  "submitted_docs",
] as const;

export function transitOrderSaveBody(
  body: api.TransitOrderInput,
  { isNew, locked }: { isNew: boolean; locked: boolean },
): api.TransitOrderInput {
  if (isNew) return body;
  if (locked) {
    const out: Record<string, unknown> = {};
    const src = body as Record<string, unknown>;
    for (const k of POST_ISSUE_FIELDS) if (src[k] !== undefined) out[k] = src[k];
    return out as api.TransitOrderInput;
  }
  return { ...body, entity_id: body.entity_id || null };
}
