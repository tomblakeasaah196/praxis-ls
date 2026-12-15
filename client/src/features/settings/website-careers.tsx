/**
 * The careers page's own settings (13792), on the Careers card (D8).
 *
 * ── THREE CONTROLS, NOT A PAGE BUILDER ────────────────────────────────────
 *
 *   · OPEN APPLICATIONS. A CV with no vacancy attached. It lands in HR ›
 *     Talent pool › Past applicants, labelled "Open application".
 *   · JOB ALERTS. One email when a role opens, to people who asked for one.
 *   · CULTURE TAG. Which Insights tag feeds the "Life Here" strip. A tag
 *     rather than a second editor: Insights already has one.
 *
 * The vacancies themselves are HR recruitment's, and the card links there.
 *
 * ── BOTH SWITCHES ARRIVE OFF, AND THAT IS THE DECISION ────────────────────
 *
 * Defaulting them on would have started every tenant receiving CVs into a
 * pipeline nobody told them about. Turning one on is a decision with a person
 * behind it.
 */
import * as React from "react";
import { Input } from "@/components/ui/input";
import { Field, Toggle } from "@/components/settings/controls";
import { useCan } from "@/lib/route-access";
import { tr } from "@/lib/i18n";
import type * as api from "@/lib/site-settings-api";

export const CAREERS_DEFAULTS: api.SiteCareers = {
  open_applications: false,
  alerts_enabled: false,
  culture_tag: null,
};

/** The stored shape: a blank tag is null, never "", which would filter the
 *  strip to nothing and read as a broken feature. */
export const careersTo = (v: api.SiteCareers): api.SiteCareers => ({
  open_applications: v.open_applications,
  alerts_enabled: v.alerts_enabled,
  culture_tag: v.culture_tag?.trim() || null,
});

export function CareersBand({
  value,
  onChange,
}: {
  value: api.SiteCareers;
  onChange: (next: api.SiteCareers) => void;
}) {
  // Saving these is `edit` on the website module (site_settings.routes.js).
  const can = useCan("MOD-80");
  const editable = can("edit");
  const set = <K extends keyof api.SiteCareers>(k: K, v: api.SiteCareers[K]) => {
    if (editable) onChange({ ...value, [k]: v });
  };
  return (
    <div className="flex flex-col gap-3">
      <Toggle
        checked={value.open_applications}
        onChange={(v) => set("open_applications", v)}
        label={tr("Accept Open Applications")}
        hint={tr("A CV with no role attached, kept in HR's talent pool.")}
      />
      <Toggle
        checked={value.alerts_enabled}
        onChange={(v) => set("alerts_enabled", v)}
        label={tr("Offer Job Alerts")}
        hint={tr("One email a day when roles are published, with an unsubscribe link.")}
      />
      <Field
        label={tr("Life Here Tag")}
        about={tr("Published Insights posts carrying this tag appear under Life Here on the careers page. Leave it blank for no strip: an empty one reads worse than none.")}
      >
        <Input
          value={value.culture_tag || ""}
          maxLength={60}
          placeholder={tr("careers")}
          readOnly={!editable}
          onChange={(e) => set("culture_tag", e.target.value)}
        />
      </Field>
    </div>
  );
}
