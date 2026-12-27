/**
 * What the transit-order form sends on a save.
 *
 * "From the file" is a blank Issuing Entity. On a new order the server fills a
 * blank from the operations file. On an edit a blank used to be dropped, which
 * the PATCH reads as "leave it alone", so switching back to "From the file" kept
 * the entity picked earlier. An edit now sends `null`, and the server looks the
 * file's entity up again.
 *
 * An order that has its number stays on its file and its company, so neither is
 * sent: the form shows them, and the server refuses to change them.
 */
import type * as api from "@/lib/operations-api";

/** The form's answer when the regime is not in the company's list; never a code of it. */
export const OTHER_REGIME = "(other)";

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
  { isNew, numbered = false }: { isNew: boolean; numbered?: boolean },
): api.TransitOrderInput {
  if (isNew) return body;
  if (!numbered) return { ...body, entity_id: body.entity_id || null };
  const { entity_id: _entity, dossier_id: _file, ...rest } = body;
  return rest;
}

/** The lines do not add up to what is declared. */
export const cargoMismatch = (o: Pick<api.TransitOrder, "totals">) => Boolean(o.totals && !o.totals.reconciles);

/** The step an order is at, of the four its page shows. A cancelled one is on none. */
export function orderStep(o: Pick<api.TransitOrder, "status" | "approval_state" | "awaits_our_signature">): "PREPARE" | "APPROVE" | "SEND" | "SIGNED" | null {
  if (o.status === "CANCELLED") return null;
  if (o.status === "SIGNED" || o.status === "LODGED") return "SIGNED";
  // Approving signs it for us. One that could not be signed then is still there.
  if (o.status === "ISSUED") return o.awaits_our_signature ? "APPROVE" : "SEND";
  return o.approval_state === "PENDING" || o.approval_state === "APPROVED" ? "APPROVE" : "PREPARE";
}
