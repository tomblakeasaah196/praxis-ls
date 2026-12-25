/**
 * The last resort, and a necessary one: name a place nothing else knows about.
 *
 * WHY THIS HAS TO EXIST. A verified-places rule with no escape hatch is a rule
 * that stops work. Real files route through places no catalogue and no geocoder
 * hold: a private terminal behind a gate, a bonded shed with no street address, a
 * customer's yard on a road that was built last year. Refusing those would push
 * the operator into typing the real location into a notes field and picking
 * something wrong from the picker to get past the form — which is worse than free
 * text was, because it looks verified.
 *
 * WHY IT IS PERMISSION-GATED. A place added here is reference data every future
 * file and the Control Tower map inherit, and it is recorded as MANUAL, which
 * makes it authoritative — a later geocode will not overwrite it. That is real
 * authority, so it needs the same grant as creating any other operations
 * reference record. Callers pass `canCreate` from `useCanUseModule`.
 *
 * WHY IT ASKS FOR COORDINATES AND DOES NOT PRETEND OTHERWISE. There is no
 * geocoder in this path by definition — we are here because geocoding failed. So
 * the form asks for latitude and longitude plainly, tells the operator where to
 * get them (a phone's map app, a right-click on any web map), and validates the
 * range. Hiding that behind a fake address box would just move the failure.
 */
import * as React from "react";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Checkbox } from "@/components/ui/checkbox";
import { CountrySelect } from "@/components/country-select";
import { ErrorState } from "@/components/ui/states";
import { Field, Select } from "@/components/ui/modal";
import { Input } from "@/components/ui/input";
import { tr } from "@/lib/i18n";
import { errMsg } from "@/lib/use-resource";
import * as api from "@/lib/operations-api";

/** A sensible default for a new place: the kind the field is asking for. */
export type ManualPlaceDefaults = {
  name?: string;
  kind?: api.PlaceKind;
  country?: string;
};

export function ManualPlaceDialog({
  open,
  defaults,
  onClose,
  onCreated,
}: {
  open: boolean;
  defaults?: ManualPlaceDefaults;
  onClose: () => void;
  onCreated: (place: api.GeoPlace) => void;
}) {
  const [name, setName] = React.useState(defaults?.name || "");
  const [kind, setKind] = React.useState<api.PlaceKind>(
    defaults?.kind || "ADDRESS",
  );
  const [country, setCountry] = React.useState(defaults?.country || "");
  const [lat, setLat] = React.useState("");
  const [lng, setLng] = React.useState("");
  const [formatted, setFormatted] = React.useState("");
  const [isReference, setIsReference] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  // Re-seed when the dialog is reopened for a different field: the defaults
  // change with the caller, and a stale name from the last attempt is worse than
  // an empty box.
  React.useEffect(() => {
    if (!open) return;
    setName(defaults?.name || "");
    setKind(defaults?.kind || "ADDRESS");
    setCountry(defaults?.country || "");
    setLat("");
    setLng("");
    setFormatted("");
    setIsReference(false);
    setError(null);
  }, [open, defaults?.name, defaults?.kind, defaults?.country]);

  const latNum = Number(lat);
  const lngNum = Number(lng);
  const latOk =
    lat.trim() !== "" &&
    Number.isFinite(latNum) &&
    latNum >= -90 &&
    latNum <= 90;
  const lngOk =
    lng.trim() !== "" &&
    Number.isFinite(lngNum) &&
    lngNum >= -180 &&
    lngNum <= 180;
  const canSave = name.trim().length > 0 && latOk && lngOk && !busy;

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const place = await api.createGeoPlace({
        name: name.trim(),
        latitude: latNum,
        longitude: lngNum,
        kind,
        ...(country ? { country } : {}),
        ...(formatted.trim() ? { formatted: formatted.trim() } : {}),
        ...(isReference ? { is_reference_point: true } : {}),
      });
      onCreated(place);
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  if (!open) return null;

  return (
    <Dialog
      open
      onClose={onClose}
      title={tr("Add a Place")}
      description={tr("For a terminal, a warehouse or an address the search does not know.")}
      footer={
        <>
          <Button
            type="button"
            variant="ghost"
            onClick={onClose}
            disabled={busy}
          >
            {tr("Cancel")}
          </Button>
          <Button
            type="button"
            onClick={save}
            disabled={!canSave}
            loading={busy}
          >
            {tr("Add Place")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Callout tone="info" title={tr("Everyone will be able to pick this place")}>
          {tr("Name it the way people will search for it. Adding the town usually does it.")}
        </Callout>

        <Field label={tr("Name")} required>
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={160}
            // @french:keep a sample name
            placeholder="Entrepôt Bonabéri, Douala"
          />
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Kind of Place")}>
            <Select value={kind} onChange={(e) => setKind(e.target.value as api.PlaceKind)}>
              {api.PLACE_KINDS.map((k) => (
                <option key={k} value={k}>
                  {tr(api.PLACE_KIND_LABEL[k])}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={tr("Country")}>
            <CountrySelect value={country} onChange={setCountry} label={tr("Country")} />
          </Field>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={tr("Latitude")}
            required
            about={tr("On a phone map, press and hold the spot. On a computer map, right-click it. Copy the two numbers.")}
            error={lat.trim() === "" || latOk ? undefined : tr("Enter a number between -90 and 90.")}
          >
            <Input
              inputMode="decimal"
              value={lat}
              onChange={(e) => setLat(e.target.value)}
              placeholder="4.0669"
            />
          </Field>
          <Field
            label={tr("Longitude")}
            required
            error={lng.trim() === "" || lngOk ? undefined : tr("Enter a number between -180 and 180.")}
          >
            <Input
              inputMode="decimal"
              value={lng}
              onChange={(e) => setLng(e.target.value)}
              placeholder="9.6759"
            />
          </Field>
        </div>

        <Field
          label={tr("Address or Description")}
          hint={tr("A gate number, a landmark: whatever helps the driver.")}
        >
          <Input
            value={formatted}
            onChange={(e) => setFormatted(e.target.value)}
            maxLength={500}
          />
        </Field>

        <Checkbox
          checked={isReference}
          onCheckedChange={(c: boolean) => setIsReference(c === true)}
          label={tr("This is near the real place, not the exact spot")}
          about={tr("It is saved as a reference point. Your delivery instructions stay on the file.")}
          aboutLabel={tr("About reference points")}
        />

        {error && <ErrorState message={error} />}
      </div>
    </Dialog>
  );
}
