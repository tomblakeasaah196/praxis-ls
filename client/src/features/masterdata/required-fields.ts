/**
 * What this company requires on New Client / New Supplier (Settings ·
 * Required Fields), for the forms to star and check before they submit.
 *
 * The server is the enforcement point (`enforceRequired`); this is the same
 * rule from the same shared module (`partyConfig`), said at each box instead
 * of as one refusal after the round trip (audit F-01, F-05, D6).
 */
import * as React from "react";
import { partyConfig } from "@shared";
import { tr, tv } from "@/lib/i18n";
import { useResource } from "@/lib/use-resource";
import { getMasterConfig } from "@/lib/masterdata-api";

export type Side = "CLIENT" | "SUPPLIER";

/** The keys the New form must fill, per this company. Seeded defaults until the config answers. */
export function useRequiredFields(side: Side): Set<string> {
  const cfg = useResource(() => getMasterConfig(side), [side]);
  return React.useMemo(() => {
    const rows = cfg.data?.fields ?? partyConfig.defaultsFor(side);
    return new Set(
      rows
        .filter((r) => r.is_required && partyConfig.isFormField(side, r.field_key))
        .map((r) => r.field_key),
    );
  }, [cfg.data, side]);
}

/** "Legal Name is required.", in the reader's language. */
export function requiredMessage(key: string): string {
  return tv("{{field}} is required.", { field: tr(partyConfig.labelFor(key)) });
}

/** Which of `required` the payload leaves blank, by the server's own reading. */
export function missingRequired(
  side: Side,
  required: Set<string>,
  payload: Record<string, unknown>,
): string[] {
  const rows = [...required].map((field_key) => ({ applies_to: side, field_key, is_required: true }));
  return partyConfig.checkRequired(
    payload,
    rows as unknown as Parameters<typeof partyConfig.checkRequired>[1],
  ).missing;
}
