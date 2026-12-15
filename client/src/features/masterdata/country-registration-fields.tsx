/**
 * Country-driven tax/legal ID fields (PR3-B §2.2).
 *
 * The revamped create/edit form is country-first: pick a country and the tax /
 * legal registration IDs it mandates render here — NIU + RCCM for CM/OHADA, VAT
 * (+ EORI) for the EU, EIN for the US — each with its statutory bilingual label,
 * placeholder and regex, from the SAME shared reference the backend validates
 * against (`countries.requirementsFor`), so the form and the API cannot show a
 * different set. The values are kept as a `{ kind: number }` map and turned into
 * the `registrations` array the create service persists.
 */
import * as React from "react";
import { countries, type RegistrationRequirement } from "@shared";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import i18n, { tr, tv } from "@/lib/i18n";
import type { PartyRegistrationInput } from "@/lib/masterdata-api";

export type RegValues = Record<string, string>;

/** The registration requirements for a country (empty until one is chosen). */
export function useCountryRegistrations(
  country?: string | null,
): RegistrationRequirement[] {
  return React.useMemo(
    () => (country ? countries.requirementsFor(country) : []),
    [country],
  );
}

/** True when a value is present but does not match its requirement's regex. */
export function regInvalid(
  req: RegistrationRequirement,
  value: string,
): boolean {
  const v = (value || "").trim();
  if (!v || !req.regex) return false;
  try {
    return !new RegExp(req.regex).test(v);
  } catch {
    return false;
  }
}

/** Build the `registrations` payload from the entered values (blanks dropped). */
export function toRegistrationsPayload(
  reqs: RegistrationRequirement[],
  values: RegValues,
  country?: string | null,
): PartyRegistrationInput[] {
  return reqs
    .filter((r) => (values[r.kind] || "").trim())
    .map((r) => ({
      kind: r.kind,
      number: (values[r.kind] || "").trim(),
      country_code: country || undefined,
    }));
}

export function CountryRegistrationFields({
  country,
  values,
  onChange,
  lang,
  noNiu,
  onNoNiuChange,
  errors,
  requiredKinds,
}: {
  country?: string | null;
  values: RegValues;
  onChange: (next: RegValues) => void;
  /** Defaults to the reader's language (audit F-07: the English app showed
   *  "Numéro d'Identifiant Unique"). */
  lang?: "fr" | "en";
  /** A message per kind ("NIU is required."), shown at its own box (F-01). */
  errors?: Record<string, string | undefined>;
  /** The kinds this company requires (Settings · Required Fields). When
   *  given, the asterisk follows it rather than the country's own list, so
   *  the star and the refusal say the same thing. */
  requiredKinds?: string[];
  /** "No NIU" (live QA 08/12/2026): a party with no taxpayer number says so
   *  with a tick instead of a made-up value. Offered only when the form passes
   *  a handler, and only beside an NIU field. Ticking empties and locks it. */
  noNiu?: boolean;
  onNoNiuChange?: (next: boolean) => void;
}) {
  const reqs = useCountryRegistrations(country);
  const reading = lang ?? (i18n.language?.startsWith("fr") ? "fr" : "en");
  if (!country) {
    return (
      <p className="sm:col-span-2 micro text-muted-foreground">
        {tr("Select a country to see its tax and legal IDs.")}
      </p>
    );
  }
  if (reqs.length === 0) {
    return (
      <p className="sm:col-span-2 micro text-muted-foreground">
        {tr("None for this country. Add them on the Registrations tab.")}
      </p>
    );
  }
  return (
    <>
      {reqs.map((r) => {
        const v = values[r.kind] ?? "";
        const declaredNone = r.kind === "NIU" && !!onNoNiuChange && !!noNiu;
        const invalid = !declaredNone && regInvalid(r, v);
        const message = declaredNone ? undefined : errors?.[r.kind];
        const isRequired = requiredKinds ? requiredKinds.includes(r.kind) : r.required;
        const describedBy = message || invalid ? `reg-${r.kind}-error` : undefined;
        return (
          <div key={r.kind} className="space-y-1.5">
            <label
              htmlFor={`reg-${r.kind}`}
              className="block text-sm font-medium text-foreground"
            >
              {reading === "fr" ? r.label_fr : r.label_en}
              {isRequired && !declaredNone && <span className="text-bad"> *</span>}
            </label>
            <Input
              id={`reg-${r.kind}`}
              value={declaredNone ? "" : v}
              placeholder={declaredNone ? "" : r.placeholder}
              disabled={declaredNone}
              aria-invalid={invalid || !!message || undefined}
              aria-describedby={describedBy}
              onChange={(e) =>
                onChange({ ...values, [r.kind]: e.target.value })
              }
            />
            {r.kind === "NIU" && onNoNiuChange ? (
              <Checkbox
                checked={!!noNiu}
                onCheckedChange={(next) => {
                  if (next) onChange({ ...values, NIU: "" });
                  onNoNiuChange(next);
                }}
                label={tr("No NIU")}
              />
            ) : null}
            {(message || invalid) && (
              <p id={`reg-${r.kind}-error`} role="alert" className="micro text-bad">
                {message || tv("This {{kind}} does not look right. Example: {{example}}", { kind: r.kind, example: r.placeholder })}
              </p>
            )}
          </div>
        );
      })}
    </>
  );
}
