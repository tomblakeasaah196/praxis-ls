/**
 * The dynamic renderer for a service type's shipment/service detail form.
 *
 * This is the half of the feature a user actually asked for: pick a service
 * type when opening an operations file, and the fields that service needs
 * appear. There is no per-service-type code here and there never will be — the
 * definitions come from the server (`GET /service-types/:id/detail-form`) and a
 * tenant edits them from the Service Type screen without a deploy.
 *
 * WHAT IT DOES NOT DO. It does not decide what is valid. `detail-answers.ts`
 * says early what is plainly missing or not a number; the real check is
 * `shipment_details.service` on the server, which knows the definitions and
 * refuses a value the browser let through.
 */
import * as React from "react";
import { localName, tr } from "@/lib/i18n";
import { AmountInput } from "@/components/amount-input";
import { Field, Select } from "@/components/ui/modal";
import { DateTimeField } from "@/components/ui/datetime-field";
import { Input } from "@/components/ui/input";
import { DateField } from "@/components/ui/date-field";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { doorPlace } from "@shared";
import { DoorContactFields } from "@/components/operations/door-contact";
import { DoorPicker } from "@/components/operations/door-picker";
import { PlacePicker } from "@/components/operations/place-picker";
import type { DoorContacts } from "@/components/operations/use-door-places";
import { cn } from "@/lib/cn";
import { useResource } from "@/lib/use-resource";
import { useCanUseModule } from "@/lib/route-access";
import { listCurrencies } from "@/lib/masterdata-api";
import { PLACE_KINDS, type PlaceKind } from "@/lib/operations-api";
import type {
  DetailFieldDef,
  DetailGroupDef,
  DetailForm,
} from "@/lib/operations-api";
import { CarrierSelect } from "./carrier-select";
import { fromOption, standardKindOf } from "./standard-choices";
import { StandardSelect } from "./standard-select";
import { carrierKinds } from "./carrier-words";
import { fileMarks, type FileEquipment } from "./file-marks";

/** Values keyed by field key, exactly as the API takes them under `details`. */
export type DetailValues = Record<string, unknown>;
/** Field key → the printable form of its stored value, as the projection
 *  computed it. Only reference types need one: a `RATE_PROVIDER` field stores a
 *  uuid, and a picker showing that uuid is no better than a text box. */
export type DetailDisplays = Record<string, string>;

const COL: Record<DetailFieldDef["width"], string> = {
  THIRD: "sm:col-span-2",
  HALF: "sm:col-span-3",
  FULL: "sm:col-span-6",
};

const asString = (v: unknown) =>
  v === null || v === undefined ? "" : String(v);

/** The first line of a list: what to do, or how to take an optional answer back. */
const blankChoice = (f: DetailFieldDef) => (f.is_required ? tr("Choose…") : tr("Not Set"));

/**
 * The carrier picker for a `RATE_PROVIDER` field.
 *
 * WHY IT IS ITS OWN COMPONENT. It is the only control here that stores one
 * thing and shows another: `column_name` is `rate_provider_id`, a uuid FK, so
 * the VALUE is a uuid — but a uuid in a form control is unreadable, and the
 * projection already resolves the carrier's name for exactly this reason. So it
 * holds the label it last selected, falling back to the resolved display of
 * whatever was stored before the form opened.
 *
 * DO NOT COPY `GEO_PLACE` HERE. That case calls `onChange(r.name)` and stores
 * the display text, which is right for `pol`/`pod` (text columns with a
 * `*_place_id` alongside) and wrong for this one — a name written to a uuid
 * column is a 500 from Postgres, which is the bug this control exists to fix.
 *
 * `ref_kind` scopes which carrier kinds are offered. A sea file's field carries
 * `SHIPPING_LINE`, an inland file's carries `TRUCKING,RAIL`; a field with none
 * offers everything, so the control works before those definitions are seeded
 * and stays tenant-editable afterwards.
 */
function RateProviderControl({
  field,
  value,
  display,
  onChange,
  onNamed,
  onCreate,
  id,
  "aria-invalid": invalid,
  "aria-describedby": describedBy,
}: {
  field: DetailFieldDef;
  value: unknown;
  display?: string;
  onChange: (v: unknown) => void;
  onNamed?: (name: string) => void;
  onCreate?: (term: string, kinds: string[]) => void;
} & React.AriaAttributes & { id?: string }) {
  const [picked, setPicked] = React.useState<{ id: string; name: string } | null>(null);
  // The name picked here, while it is still the one chosen: a carrier added on
  // the spot replaces it from outside. Otherwise the projection's resolved name.
  const shown = !value ? null : picked?.id === value ? picked.name : display || asString(value);

  const kinds = carrierKinds(field);

  return (
    <CarrierSelect
      kinds={kinds}
      label={field.label}
      value={shown}
      placeholder={field.placeholder || undefined}
      onSelect={(r) => {
        setPicked({ id: String(r.rate_provider_id), name: String(r.name) });
        onNamed?.(String(r.name));
        onChange(String(r.rate_provider_id));
      }}
      onClear={field.is_required ? undefined : () => onChange(null)}
      onCreate={onCreate ? (term) => onCreate(term, kinds) : undefined}
      id={id}
      aria-invalid={invalid}
      aria-describedby={describedBy}
    />
  );
}

/**
 * The currency picker for a `CURRENCY` field.
 *
 * Seeded on the CUSTOMS declaration form (`9092:313`) and, like RATE_PROVIDER,
 * rendered as a plain text box until now — so "Declared currency" accepted
 * "dollars", "USD " and "usd" as three different values. The list is short and
 * fixed, so a plain select beats a typeahead.
 */
function CurrencyControl({
  field,
  value,
  onChange,
  ...aria
}: {
  field: DetailFieldDef;
  value: unknown;
  onChange: (v: unknown) => void;
} & React.AriaAttributes & { id?: string }) {
  const currencies = useResource(() => listCurrencies(), []);
  // A refusal must not read as "this company has no currencies": it says so on
  // the control, with the server's reason on hover, and a saved value survives.
  const failed = !!currencies.error;
  return (
    <Select
      value={asString(value)}
      onChange={(e) => onChange(e.target.value || null)}
      aria-label={field.label}
      {...aria}
      aria-invalid={failed || aria["aria-invalid"] || undefined}
      title={failed ? String(currencies.error) : undefined}
    >
      <option value="">{failed ? tr("Couldn't load currencies") : blankChoice(field)}</option>
      {failed && asString(value) && <option value={asString(value)}>{asString(value)}</option>}
      {(currencies.data || [])
        .filter((c) => c.is_active !== false)
        .map((c) => (
          <option key={c.code} value={c.code}>
            {c.code}
            {c.name ? ` · ${c.name}` : ""}
          </option>
        ))}
    </Select>
  );
}

/** Marks & numbers, by column or by role: the field the system fills in. */
const isMarks = (f: DetailFieldDef) =>
  f.column_name === "marks_numbers" || f.facet_role === "CARGO_MARKS";
/** The file's package count, whatever a service calls it ("Pieces" on project cargo). */
const isPackages = (f: DetailFieldDef) =>
  f.column_name === "package_count" || f.facet_role === "CARGO_PACKAGES";

/**
 * A field the system fills in: Marks & Numbers, on every service (OPS-02).
 *
 * SHOWN, NEVER TYPED. It lists the file's containers, or its packages where it
 * has no container. The services that move no container used to offer an Edit
 * link here, so an air or a warehousing file printed whatever somebody wrote.
 * The server passes over anything sent for it, so a box would be a lie.
 *
 * `<output>` because that is what it is, the result of the answers around it. It
 * takes the field's label, and a screen reader hears it change while the package
 * count is being typed.
 */
function GeneratedControl({
  text,
  waiting,
  ...aria
}: {
  text: string;
  waiting: string;
} & React.AriaAttributes & { id?: string }) {
  return (
    <output
      {...aria}
      className="flex min-h-9 items-center rounded-md border bg-muted/40 px-3 py-1.5 text-sm"
    >
      {text ? (
        <span className="num min-w-0 break-words text-foreground">{text}</span>
      ) : (
        <span className="text-muted-foreground">{waiting}</span>
      )}
    </output>
  );
}

/**
 * Which place kinds a field will offer, if it says.
 *
 * Read from `ref_kind` — the same column that scopes a RATE_PROVIDER field to
 * shipping lines or truckers — so an airport field can be restricted to airports
 * from the Service Types screen with no code change here. A field that declares
 * nothing offers everything, which is the right default: guessing that a POL must
 * be a SEAPORT would refuse the perfectly ordinary inland dry port.
 */
function placeKindsOf(field: DetailFieldDef): PlaceKind[] | undefined {
  const declared = String(field.ref_kind || "")
    .split(",")
    .map((k) => k.trim().toUpperCase())
    .filter((k): k is PlaceKind =>
      (PLACE_KINDS as readonly string[]).includes(k),
    );
  return declared.length ? declared : undefined;
}

/**
 * One control, chosen by the field's declared type.
 *
 * GEO_PLACE gets `PlacePicker`, which will not commit free text. Before it, this
 * case was a typeahead with `allowFreeText`, and that flag was the whole defect:
 * "Doula" saved cleanly, the save path forward-geocoded it in the background, and
 * the file was linked to a plausible wrong coordinate with nothing on screen to
 * say so. The picker's four routes to a verified place (catalogue, worldwide
 * search, nearby reference point, manual entry) cover every case that flag was
 * there for — and the server refuses an unverified movement place at promotion,
 * so this control is the courtesy rather than the guarantee.
 */
function Control({
  field,
  value,
  display,
  onChange,
  onNamed,
  onCreateCarrier,
  canCreatePlace = false,
  clientId,
  dossierId,
  generated = "",
  waiting = "",
  ...aria
}: {
  field: DetailFieldDef;
  value: unknown;
  display?: string;
  onChange: (v: unknown) => void;
  onNamed?: (key: string, name: string) => void;
  onCreateCarrier?: (fieldKey: string, term: string, kinds: string[]) => void;
  /** May this user add a place by hand? Resolved once by the group renderer. */
  canCreatePlace?: boolean;
  /** Whose places of collection and delivery are offered first. */
  clientId?: string | null;
  dossierId?: string | null;
  /** What a field the system fills in says now, and what to say until it does. */
  generated?: string;
  waiting?: string;
} & React.AriaAttributes & { id?: string }) {
  /*
   * `aria` is what `<Field>` cloned onto this element — id, aria-labelledby,
   * aria-describedby, aria-invalid, aria-required.
   *
   * IT HAS TO BE FORWARDED, and was not. `Field` associates its label by
   * cloning ITS SINGLE CHILD with those props; the child here is this component
   * rather than a DOM element, so React set them on a function that ignored
   * them. The rendered `<label for="…-control">` therefore pointed at an id
   * nothing carried, and every field on every service type's form had no
   * accessible name — twenty-five controls per sea file that a screen reader
   * announces as "edit text, blank".
   *
   * Spreading it onto each control below is the fix, and the reason every case
   * ends with `{...aria}` rather than naming the props one at a time.
   */
  // Checked before the type switch: "the system fills this in" is a fact about
  // the field, not about what kind of value it holds.
  if (field.is_readonly)
    return <GeneratedControl text={generated} waiting={waiting} {...aria} />;
  switch (field.data_type) {
    case "TEXTAREA":
      return (
        <Textarea
          rows={3}
          value={asString(value)}
          placeholder={field.placeholder || undefined}
          onChange={(e) => onChange(e.target.value)}
          {...aria}
        />
      );
    case "BOOLEAN":
      // The Checkbox owns its own label (it is the clickable target): the group
      // renderer below draws no Field around it, or the question is asked twice.
      return (
        <Checkbox
          checked={value === true}
          onCheckedChange={(c: boolean) => onChange(c === true)}
          label={field.label}
          about={field.help || undefined}
        />
      );
    case "SELECT": {
      // One of the company's own lists, the same for every service: a missing one is added here.
      const kind = standardKindOf(field);
      if (kind)
        return (
          <StandardSelect
            kind={kind}
            choices={(field.options || []).map(fromOption)}
            value={asString(value)}
            onChange={(code) => onChange(code || null)}
            blank={blankChoice(field)}
            aria-label={field.label}
            {...aria}
          />
        );
      return (
        <Select
          value={asString(value)}
          onChange={(e) => onChange(e.target.value || null)}
          aria-label={field.label}
          {...aria}
        >
          <option value="">{blankChoice(field)}</option>
          {(field.options || []).map((o) => (
            <option key={o.value} value={o.value}>
              {localName(o.label_en, o.label_fr)}
            </option>
          ))}
        </Select>
      );
    }
    case "DATE":
      // `DateField`, not a native date input: an ETA is read out loud in a room
      // where dates are day-first, and a native control renders in the OPERATING
      // SYSTEM's locale — so the same file showed 03/07 as the 3rd of July on one
      // machine and the 7th of March on the next, with nothing on screen to say
      // which. It still stores the ISO date the API wants.
      return (
        // The field's own placeholder is deliberately NOT forwarded: on a date
        // field it is almost always an example date in whatever format the seed
        // author had in mind, and it would displace the one hint that matters
        // here — the format the box actually expects.
        <DateField
          value={asString(value).slice(0, 10)}
          onChange={(iso) => onChange(iso || null)}
          {...aria}
        />
      );
    case "DATETIME":
      return (
        <DateTimeField
          value={asString(value)}
          onChange={(iso) => onChange(iso || null)}
          {...aria}
        />
      );
    case "NUMBER":
    case "INTEGER":
      return (
        // Grouped once the box is left, with a decimal comma or point as typed,
        // so 12500 kg reads 12 500 and nobody counts zeros.
        <AmountInput
          measure
          className="num"
          value={asString(value)}
          placeholder={field.placeholder || undefined}
          // Empty clears the value.
          onChange={(plain) => onChange(plain === "" ? null : plain)}
          {...aria}
        />
      );
    case "GEO_PLACE":
      // Where goods are collected or delivered is an address, not a port: it has a
      // picker of its own, which takes any place there is.
      if (doorPlace.isDoorField(field))
        return (
          <DoorPicker
            value={asString(value) || null}
            label={field.label}
            placeholder={field.placeholder || undefined}
            clientId={clientId}
            dossierId={dossierId}
            onSelect={({ name }) => onChange(name)}
            onClear={field.is_required ? undefined : () => onChange(null)}
            {...aria}
          />
        );
      return (
        <PlacePicker
          value={asString(value) || null}
          label={field.label}
          placeholder={field.placeholder || undefined}
          kinds={placeKindsOf(field)}
          canCreate={canCreatePlace}
          // The NAME is stored, exactly as before — `pol` is a text column and
          // every document renders it. What has changed is that the name is now
          // guaranteed to be a catalogue place's own spelling, so the server can
          // resolve it to a coordinate with an equality check rather than a
          // fuzzy match, and the badge can say whether anybody vetted it.
          onSelect={({ name }) => onChange(name)}
          onClear={field.is_required ? undefined : () => onChange(null)}
          {...aria}
        />
      );
    case "RATE_PROVIDER":
      return (
        <RateProviderControl
          field={field}
          value={value}
          display={display}
          onChange={onChange}
          onNamed={onNamed && ((name) => onNamed(field.key, name))}
          onCreate={
            onCreateCarrier &&
            ((term, kinds) => onCreateCarrier(field.key, term, kinds))
          }
          {...aria}
        />
      );
    case "CURRENCY":
      return (
        <CurrencyControl
          field={field}
          value={value}
          onChange={onChange}
          {...aria}
        />
      );
    case "REF":
      // Nothing seeds a REF field yet, so there is no storage convention to
      // honour and guessing one would be the wrong kind of certainty. It falls
      // through to text deliberately, and `ref_kind` is already carried on the
      // definition for whoever seeds the first one.
      return (
        <Input
          value={asString(value)}
          placeholder={field.placeholder || undefined}
          onChange={(e) => onChange(e.target.value)}
          {...aria}
        />
      );
    default:
      return (
        <Input
          value={asString(value)}
          placeholder={field.placeholder || undefined}
          onChange={(e) => onChange(e.target.value)}
          {...aria}
        />
      );
  }
}

/**
 * The form, grouped exactly as the service type defines it.
 *
 * `errors` takes the server's field-keyed validation map straight from a 422,
 * so a rejected save points at the control that caused it rather than showing
 * one message at the top of a twenty-field form.
 *
 * `omitKeys` drops fields the CALLER is rendering somewhere else. The creation
 * wizard hoists the carrier into step 1 and needs step 2 not to show it twice;
 * doing it by key here means one rule rather than a per-service-type list, and
 * a group left empty by the omission renders nothing rather than an empty
 * legend.
 */
export function DetailFieldGroups({
  groups,
  values,
  displays,
  onChange,
  onNamed,
  onCreateCarrier,
  errors,
  disabled,
  omitKeys,
  equipment,
  clientId,
  doors,
}: {
  groups: DetailGroupDef[];
  values: DetailValues;
  displays?: DetailDisplays;
  onChange: (key: string, value: unknown) => void;
  /** The name of the carrier just chosen, for a form that takes this field off
   *  the screen and brings it back: kept in `displays`, it still reads as a name
   *  and not as an id. */
  onNamed?: (key: string, name: string) => void;
  /** Offered on carrier fields as "+ Add carrier" when the search finds none.
   *  Omit for users who may add no carrier (MOD-84, or MOD-29 from a file) — an affordance that always 403s is
   *  worse than no affordance. */
  onCreateCarrier?: (fieldKey: string, term: string, kinds: string[]) => void;
  errors?: Record<string, string[]> | null;
  disabled?: boolean;
  omitKeys?: readonly string[];
  /** The containers Marks & Numbers is read from, where the service records any.
   *  Without them it is read from the package count: see `fileMarks`. */
  equipment?: FileEquipment;
  /** Whose places of collection and delivery are offered first. */
  clientId?: string | null;
  /** Who the driver asks for at each of them: on a file's own form only. */
  doors?: DoorContacts;
}) {
  // Resolved once here rather than inside each control: hooks cannot be called
  // from a switch, and a form with three place fields should ask about the grant
  // once. Same reasoning as `onCreateCarrier` above — an affordance that always
  // 403s is worse than no affordance, so the picker hides manual entry without it.
  const canCreatePlace = useCanUseModule("MOD-29");
  if (!groups.length) return null;
  const packages = groups.flatMap((g) => g.fields).find(isPackages);
  const marksNow = fileMarks(equipment, packages && values[packages.key]);
  const skip = new Set(omitKeys || []);
  const shown = groups
    .map((g) => ({ ...g, fields: g.fields.filter((f) => !skip.has(f.key)) }))
    .filter((g) => g.fields.length > 0);
  if (!shown.length) return null;
  return (
    <div className="space-y-5">
      {shown.map((g) => (
        <fieldset key={g.code} disabled={disabled} className="space-y-3">
          {g.label ? <legend className="text-sm font-medium text-foreground">{g.label}</legend> : null}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-6">
            {g.fields.map((f) => {
              const error = errors?.[f.key]?.[0] ? tr(errors[f.key][0]) : undefined;
              const control = (
                <Control
                  field={f}
                  value={values[f.key]}
                  display={displays?.[f.key]}
                  onChange={(v) => onChange(f.key, v)}
                  onNamed={onNamed}
                  onCreateCarrier={onCreateCarrier}
                  canCreatePlace={canCreatePlace}
                  clientId={clientId ?? doors?.clientId}
                  dossierId={doors?.dossierId}
                  generated={isMarks(f) ? marksNow : asString(values[f.key])}
                  waiting={
                    equipment?.enabled
                      ? tr("Filled from the containers or the package count")
                      : tr("Filled from the package count")
                  }
                />
              );
              // A tick box carries its own label. On a wide screen it sits level
              // with the boxes beside it rather than up by their labels.
              if (f.data_type === "BOOLEAN" && !f.is_readonly)
                return (
                  <div key={f.key} className={cn("sm:pt-8", COL[f.width] || COL.HALF)}>
                    {control}
                    {error ? <p className="mt-1.5 text-xs text-destructive">{error}</p> : null}
                  </div>
                );
              const door = doors && f.data_type === "GEO_PLACE" && doorPlace.isDoorField(f);
              const at = door ? asString(values[f.key]).trim() : "";
              const field = (
                <Field
                  label={f.label}
                  required={f.is_required && !f.is_readonly}
                  about={
                    f.is_readonly && isMarks(f)
                      ? tr(
                          "Filled by the system: the containers on the file, or its packages when it has none. Nobody types it.",
                        )
                      : f.help || undefined
                  }
                  error={error}
                >
                  {control}
                </Field>
              );
              return (
                // A door is never narrower than half: the driver's details sit under it.
                <div key={f.key} className={door ? (f.width === "FULL" ? COL.FULL : COL.HALF) : COL[f.width] || COL.HALF}>
                  {field}
                  {at ? <DoorContactFields name={at} contacts={doors!} disabled={disabled} /> : null}
                </div>
              );
            })}
          </div>
        </fieldset>
      ))}
    </div>
  );
}

/**
 * Which required fields are still empty. Only the fields the service-type owner
 * marked required appear here; everything else is captured progressively and
 * reported as completeness on the file itself.
 */
export function missingRequired(
  form: DetailForm | null,
  values: DetailValues,
): DetailFieldDef[] {
  if (!form) return [];
  const blank = (v: unknown) =>
    v === null || v === undefined || (typeof v === "string" && v.trim() === "");
  return form.groups
    .flatMap((g) => g.fields)
    .filter((f) => f.is_required && !f.is_readonly && blank(values[f.key]));
}

/**
 * Seed the form's values from a file being edited.
 *
 * Reads the PROJECTION's groups (which carry both the definition and the stored
 * value), so the edit form is populated by the same rule the panel displays by —
 * there is no second place that decides where a field's value lives.
 */
export function valuesFromDetails(
  groups: { fields: { key: string; value: unknown }[] }[],
): DetailValues {
  const out: DetailValues = {};
  for (const g of groups)
    for (const f of g.fields)
      if (f.value !== null && f.value !== undefined) out[f.key] = f.value;
  return out;
}

/**
 * The printable form of each stored value, from the same projection.
 *
 * Only reference types need it, and only one has it today: a `RATE_PROVIDER`
 * field stores `rate_provider_id`, and the server already resolves the carrier
 * name to print it on documents (`shipment_details.rules.displayValue`). Reusing
 * that here is what stops the edit form opening with a uuid in the carrier box —
 * and means the name is resolved in one place rather than by a second lookup
 * from the browser.
 */
export function displaysFromDetails(
  groups: { fields: { key: string; display?: string | null }[] }[],
): DetailDisplays {
  const out: DetailDisplays = {};
  for (const g of groups)
    for (const f of g.fields) if (f.display) out[f.key] = f.display;
  return out;
}
