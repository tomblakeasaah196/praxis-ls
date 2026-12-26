/**
 * What the transit-order form sends on a save.
 *
 * "From the file" is a blank Issuing Entity. On a new order the server fills a
 * blank from the operations file. On an edit a blank used to be dropped, which
 * the PATCH reads as "leave it alone", so switching back to "From the file" kept
 * the entity picked earlier. An edit now sends `null`, and the server looks the
 * file's entity up again.
 *
 * Only a draft is saved here: an approved order is locked, and is opened again
 * with a reason before its form is.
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

export function transitOrderSaveBody(
  body: api.TransitOrderInput,
  { isNew }: { isNew: boolean },
): api.TransitOrderInput {
  return isNew ? body : { ...body, entity_id: body.entity_id || null };
}
