/** The client of this invoice has no NIU: said before it is submitted, with a box to add it. Never in the way (E2E-84). */
import { Callout } from "@/components/ui/callout";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/modal";
import { screenLang, tr, tv } from "@/lib/i18n";
import { useCan } from "@/lib/route-access";
import { niuOf, type MissingTaxNumber } from "./client-tax-number";

export function ClientTaxNumberField({ missing, value, error, onChange, onLeave }: {
  missing: MissingTaxNumber;
  value: string;
  error?: string;
  onChange: (typed: string) => void;
  /** The box is left: the time to say that what was typed is not a NIU. */
  onLeave: () => void;
}) {
  const mayAdd = useCan("MOD-03")("edit");
  const { client, country, declared_none: declaredNone, waiting } = missing;
  const niu = niuOf(country);
  if (waiting) {
    return (
      <Callout tone="info" title={tr("NIU Waiting for Approval")}>
        {tv("The NIU of {{client}} is waiting for approval. You can submit now: the invoice prints it once it is approved.", { client })}
      </Callout>
    );
  }
  const said = declaredNone
    ? mayAdd
      ? tv("{{client}} is recorded as having no NIU. If that has changed, add it below.", { client })
      : tv("{{client}} is recorded as having no NIU. You can submit without it.", { client })
    : mayAdd
      ? tv("An invoice should carry the NIU of {{client}}. Add it below, or submit without it.", { client })
      : tv("An invoice should carry the NIU of {{client}}. You can submit without it: someone who manages clients can add it.", { client });
  return (
    <div className="space-y-3">
      <Callout tone="warn" title={tr("No NIU on Record")}>{said}</Callout>
      {mayAdd && niu && (
        <Field label={screenLang() === "fr" ? niu.label_fr : niu.label_en} error={error} className="sm:max-w-xs">
          <Input value={value} placeholder={niu.placeholder} autoComplete="off" onChange={(e) => onChange(e.target.value)} onBlur={onLeave} />
        </Field>
      )}
    </div>
  );
}
