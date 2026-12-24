/**
 * Adding a carrier from inside the file you are opening.
 *
 * WHY IT IS HERE AND NOT A TRIP TO SETTINGS. A booking arrives naming a haulier
 * nobody has priced before. The alternative to this window is: abandon the
 * half-filled file, find the carriers in Master Data, add the row, come back,
 * enter everything again. In practice what happens instead is that the clerk
 * picks the nearest-looking carrier, and the file is wrong in a way that only
 * shows up when the rate resolves against somebody else's rate card.
 *
 * ITS NAME AND ITS KIND, AND NO MORE. Somebody who keeps the register is asked
 * for its country and trade code too, because they would otherwise come back for
 * them. Everything else on `rate_provider` has a sensible default, and a window
 * that asked for sort order mid-booking would be answered with whatever dismisses
 * it fastest. Its code comes from its name (`@shared` carrier).
 */
import * as React from "react";
import { carrier } from "@shared";
import { SmartCountryPicker } from "@/components/smart-country-picker";
import { Dialog } from "@/components/ui/dialog";
import { FormButtons } from "@/components/ui/form-buttons";
import { Input } from "@/components/ui/input";
import { Field, Select } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { focusFirstInvalid } from "@/lib/focus-first-invalid";
import { tr } from "@/lib/i18n";
import { addCarrierFromFile, createRateProvider, CARRIER_KINDS, type RateProvider, type RateProviderKind } from "@/lib/masterdata-api";
import { errMsg } from "@/lib/use-resource";
import { carrierKindLabel } from "./carrier-words";

export function CarrierQuickAdd({
  initialName = "",
  kinds,
  full = false,
  onClose,
  onCreated,
}: {
  /** What the user had typed in the picker when they gave up searching. */
  initialName?: string;
  /** The kinds the field accepts. One kind is preselected and the choice
   *  hidden: asking "is this a haulier?" on a field that only takes hauliers is
   *  a question with one answer. */
  kinds?: string[];
  /** The reader keeps the carriers register (MOD-10): ask for the rest of it. */
  full?: boolean;
  onClose: () => void;
  onCreated: (row: RateProvider) => void;
}) {
  const allowed = kinds?.length ? (kinds as RateProviderKind[]) : CARRIER_KINDS;
  const [name, setName] = React.useState(initialName);
  const [kind, setKind] = React.useState<RateProviderKind>(allowed[0]);
  const [country, setCountry] = React.useState("");
  const [carrierCode, setCarrierCode] = React.useState("");
  const [tried, setTried] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const formRef = React.useRef<HTMLFormElement>(null);
  const code = carrier.codeFromName(name);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    // It opens on top of a form, and React hands that form this submit too.
    e.stopPropagation();
    if (!code) {
      setTried(true);
      focusFirstInvalid(formRef.current);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const row = full
        ? await createRateProvider({
            kind,
            code,
            name: name.trim(),
            carrier_code: carrierCode.trim() || null,
            country_code: country || null,
          })
        : await addCarrierFromFile({ name: name.trim(), kind });
      onCreated(row);
      onClose();
    } catch (err) {
      setError(errMsg(err));
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={tr("New Carrier")}
      description={tr("Kept with your carriers: every file and every rate card can use it afterwards.")}
    >
      <form ref={formRef} className="space-y-4" onSubmit={submit} noValidate>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label={tr("Name")} required error={tried && !code ? tr("Enter the carrier's name.") : undefined} className="sm:col-span-2">
            <Input autoComplete="off" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          {/* One allowed kind means no question to ask. */}
          {allowed.length > 1 && (
            <Field label={tr("Kind")} required>
              <Select value={kind} onChange={(e) => setKind(e.target.value as RateProviderKind)}>
                {allowed.map((k) => (
                  <option key={k} value={k}>
                    {carrierKindLabel(k)}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {full && (
            <>
              <Field label={tr("Country")}>
                <SmartCountryPicker value={country} onChange={setCountry} allowEmpty label={tr("Country")} />
              </Field>
              <Field
                label={tr("Trade Code")}
                about={tr("The SCAC or IATA code of the carrier, if it has one. It is shown beside the name in every list.")}
              >
                <Input
                  className="num"
                  autoComplete="off"
                  maxLength={20}
                  placeholder="MAEU"
                  value={carrierCode}
                  onChange={(e) => setCarrierCode(e.target.value.toUpperCase())}
                />
              </Field>
            </>
          )}
        </div>
        {error && <ErrorState message={error} />}
        <FormButtons busy={busy} onCancel={onClose} saveLabel={tr("Add Carrier")} />
      </form>
    </Dialog>
  );
}
