/**
 * A client billed without a tax number (NIU), as the Submit window handles it
 * (E2E-84): the number typed there is optional, and the invoice can go without
 * it (owner, 24/12/2026).
 */
import { countries } from "@shared";
import { regInvalid } from "@/features/masterdata/country-registration-fields";
import { sentForApproval } from "@/features/masterdata/pending-changes";
import type { InvoiceTotals } from "@/lib/finance-api";
import { tv } from "@/lib/i18n";
import { updateClient } from "@/lib/masterdata-api";

export type MissingTaxNumber = NonNullable<InvoiceTotals["tax_number_missing"]>;

/** What the client's country calls the number, and how it is written there. */
export const niuOf = (country: string) => countries.requirementsFor(country).find((r) => r.kind === "NIU");

/** What is wrong with the number as typed. Nothing typed is no mistake. */
export function taxNumberError({ country }: MissingTaxNumber, typed: string): string | null {
  const niu = niuOf(country);
  if (!niu || !regInvalid(niu, typed)) return null;
  return tv("This {{kind}} does not look right. Example: {{example}}", { kind: niu.kind, example: niu.placeholder });
}

/** Puts it on the client, and says what became of it: where changes are approved, a tax number waits for its approver. */
export async function saveTaxNumber({ client_id, client, country }: MissingTaxNumber, typed: string): Promise<string> {
  const saved = await updateClient(client_id, { registrations: [{ kind: "NIU", number: typed.trim(), country_code: country }] });
  return sentForApproval(saved)
    ? tv("The NIU of {{client}} was sent for approval.", { client })
    : tv("The NIU of {{client}} was added.", { client });
}
