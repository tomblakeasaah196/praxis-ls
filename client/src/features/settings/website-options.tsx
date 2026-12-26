/**
 * The website's switches (14600, website v2), drawn where they act (D8).
 *
 * The section switches sit on the card of the page whose band they govern
 * (Case Notes and Corridors on Home, Portfolio on Our Work, Careers in the
 * Header on Careers), the visitor dark mode switch on Theme, and what belongs
 * to the whole site (the languages and the top rail) on the Site Options card.
 *
 * ── WHY EVERY SWITCH STARTS OFF ───────────────────────────────────────────
 *
 * One public-web build serves every tenant, so a section removed in code is
 * removed for all of them. The owner's answer was switches, default off: a
 * section a tenant has not asked for is a section nobody there has checked.
 *
 * ── LANGUAGES ARE NOT A COSMETIC SWITCH ───────────────────────────────────
 *
 * French offered changes which half of every bilingual field is REQUIRED
 * (`siteLanguages.requiredLanguage`). Turning French off never deletes a
 * French sentence; the site simply stops serving them. So the choice is a
 * select with both outcomes named, and the consequence is printed.
 *
 * A company allowed one language in the admin console (LAN-03) has nothing to
 * choose: the card says which one, and there is no select.
 */
import { Callout } from "@/components/ui/callout";
import { Field, Select } from "@/components/ui/modal";
import { Toggle } from "@/components/settings/controls";
import { useCan } from "@/lib/route-access";
import { tr } from "@/lib/i18n";
import type * as api from "@/lib/site-settings-api";
import type { SwitchKey } from "./website-registry";
import { SWITCH_COPY } from "./website-options-model";



/** The switches among `keys`, as toggles. A reader sees them, unmovable. */
export function SwitchToggles({
  keys,
  value,
  onChange,
}: {
  keys: SwitchKey[];
  value: api.SiteSwitches;
  onChange: (next: api.SiteSwitches) => void;
}) {
  const can = useCan("MOD-80");
  const editable = can("edit");
  return (
    <div className="flex flex-col gap-3">
      {keys.map((k) => (
        <Toggle
          key={k}
          checked={value[k]}
          onChange={(v) => editable && onChange({ ...value, [k]: v })}
          label={SWITCH_COPY[k].label()}
          hint={SWITCH_COPY[k].hint()}
        />
      ))}
    </div>
  );
}

export function LanguagesField({
  value,
  onChange,
}: {
  value: api.SiteSwitches;
  onChange: (next: api.SiteSwitches) => void;
}) {
  const can = useCan("MOD-80");
  const french = value.languages.includes("fr");
  if (value.languages_allowed?.length === 1) {
    return (
      <Callout tone="info">
        {french
          ? tr("Your website and client portal are in French only. Contact support to offer another language.")
          : tr("Your website and client portal are in English only. Contact support to offer another language.")}
      </Callout>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <Callout tone="info">
        {french
          ? tr("French is offered, so French is required on every bilingual field.")
          : tr("English only: English is required on every field and French is never shown.")}
      </Callout>
      <Field label={tr("Languages Offered")}>
        <Select
          value={french ? "en,fr" : "en"}
          disabled={!can("edit")}
          onChange={(e) => onChange({ ...value, languages: e.target.value === "en,fr" ? ["en", "fr"] : ["en"] })}
        >
          <option value="en">{tr("English only")}</option>
          <option value="en,fr">{tr("English and French")}</option>
        </Select>
      </Field>
    </div>
  );
}
