/**
 * What opening a file and editing one both ask: the client, the service, the
 * person in charge, and the carrier added on the spot. One copy, so the two
 * cannot come to ask differently.
 */
import * as React from "react";
import { Callout } from "@/components/ui/callout";
import { Select } from "@/components/ui/modal";
import { SearchSelect, type Row } from "@/components/ui/search-select";
import { localName, tr, tv } from "@/lib/i18n";
import type * as api from "@/lib/operations-api";

/** What `<Field>` clones onto its control: its label, its error, its ⓘ. */
type FieldProps = React.AriaAttributes & { id?: string };

export type PickedClient = { id: string; name: string } | null;

export function ClientSelect({
  value,
  onChange,
  clearable,
  disabled,
  ...field
}: FieldProps & { value: PickedClient; onChange: (c: PickedClient) => void; clearable?: boolean; disabled?: boolean }) {
  return (
    <SearchSelect
      path="/clients"
      label={tr("Client")}
      value={value?.name ?? null}
      placeholder={tr("Search clients…")}
      disabled={disabled}
      getKey={(r) => String(r.client_id)}
      getLabel={(r) => String(r.name || "")}
      onSelect={(r) => onChange({ id: String(r.client_id), name: String(r.name || "") })}
      onClear={clearable ? () => onChange(null) : undefined}
      id={field.id}
      aria-invalid={field["aria-invalid"]}
      aria-describedby={field["aria-describedby"]}
    />
  );
}

export type PickedPerson = { id: string; name: string } | null;

/** What being in charge of a file means, wherever it is asked. */
export const aboutInCharge = () =>
  tr("Who follows this file. They are told when it is late, its client's messages reach them, and they can declare receipts and ask for payments on it.");

/** Matched by name or by job, as the server matches them. */
const personWords = (r: Row) => [r.name, r.job_title].filter(Boolean).join(" ");

export function InChargeSelect({
  value,
  onChange,
  disabled,
  ...field
}: FieldProps & { value: PickedPerson; onChange: (p: PickedPerson) => void; disabled?: boolean }) {
  return (
    <SearchSelect
      path="/operations/in-charge-candidates"
      label={tr("Person in Charge")}
      value={value?.name ?? null}
      placeholder={tr("Nobody for now")}
      disabled={disabled}
      getKey={(r) => String(r.user_id)}
      getLabel={personWords}
      renderRow={(r) => (
        <>
          <span className="block text-foreground">{String(r.name || "")}</span>
          {r.job_title ? <span className="micro block">{String(r.job_title)}</span> : null}
        </>
      )}
      onSelect={(r) => onChange({ id: String(r.user_id), name: String(r.name || "") })}
      onClear={() => onChange(null)}
      id={field.id}
      aria-invalid={field["aria-invalid"]}
      aria-describedby={field["aria-describedby"]}
    />
  );
}

export const serviceName = (s: { name_en?: string | null; name_fr?: string | null; key?: string }) =>
  localName(s.name_en, s.name_fr) || s.key || "";

export function ServiceTypeSelect({
  types,
  value,
  onChange,
  held,
  disabled,
  ...field
}: FieldProps & {
  types: api.ServiceType[];
  value: string;
  onChange: (id: string) => void;
  /** The service a file already has. It is still offered once archived, and there
   *  is no blank beside it: a file changes service, it never loses one. */
  held?: { id: string; name: string } | null;
  disabled?: boolean;
}) {
  return (
    <Select value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} {...field}>
      {held ? null : <option value="">{tr("Choose…")}</option>}
      {held && !types.some((s) => s.service_type_id === held.id) ? <option value={held.id}>{held.name}</option> : null}
      {types.map((s) => (
        <option key={s.service_type_id} value={s.service_type_id}>
          {s.has_active_template === false ? tv("{{name}} (no milestones)", { name: serviceName(s) }) : serviceName(s)}
        </option>
      ))}
    </Select>
  );
}

/** A service nobody has given questions to yet: the file still opens. */
export function NoFormYet() {
  return (
    <Callout tone="warn" title={tr("This service asks for no details yet")}>
      {tr("The file records only its client, its service and its title. The questions are set on the service's page, in the Details tab.")}
    </Callout>
  );
}
