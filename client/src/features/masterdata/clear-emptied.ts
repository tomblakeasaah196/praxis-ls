/**
 * What the master-data and sales edit forms may clear. The mechanism is
 * `withClears` in `@/lib/clear-on-edit`.
 */

/**
 * What Edit Client may empty. `phone` is not here: the seeded tenant policy
 * makes it required (13900) and the form marks it so. `legal_name` is the
 * required name the form derives `name` from. Mirrors `CLEARABLE` in
 * packages/shared/schemas/client-master.js.
 */
export const CLIENT_CLEARABLE = [
  "trading_name",
  "entity_id",
  "email",
  "payment_terms_days",
  "credit_limit",
  "client_type_id",
  "industry",
  "website",
  "default_currency",
  "preferred_language",
] as const;

/** What Edit Supplier may empty; a set of payment methods empties to `[]`. */
export const SUPPLIER_CLEARABLE = [
  "trading_name",
  "supplier_type_id",
  "email",
  "rating",
  "payment_methods",
  "industry",
  "website",
  "default_currency",
  "withholding_rate",
  "momo_network",
  "momo_number",
] as const;

/**
 * The NIU and RCCM are typed in the country's registration block and mirrored
 * onto the master by the server only when they are FILLED. A box the operator
 * emptied says nothing to that mirror, so the master column is cleared
 * directly. A box the country does not show keeps its loaded value and is
 * never cleared.
 */
export function emptiedRegistrations(
  regs: Record<string, string | undefined>,
): string[] {
  return (["NIU", "RCCM"] as const)
    .filter((kind) => !(regs[kind] ?? "").trim())
    .map((kind) => kind.toLowerCase());
}
