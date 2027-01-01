/**
 * One record of a register, chosen by its name: a client, a supplier, a
 * vehicle, a place in the warehouse, a colleague.
 *
 * ── WHAT IT ENDS (owner, 30/12/2026) ────────────────────────────────────────
 *
 * Forms put "the clients" in a dropdown, which is the first 50 the API sends
 * unasked, so the 51st could not be chosen on a receipt or a purchase order.
 * These search the register itself: the first 50 names, any other as you type,
 * and 50 more on each press of Load More.
 *
 * ── A FORM HOLDS THE NAME WITH THE ID ───────────────────────────────────────
 *
 * The value is `{ id, name }`: from the record being edited, which names what it
 * points to, or from what was picked. So the field says its value before
 * anything is read, and still says one the list no longer offers, such as a
 * supplier who was approved the day the bill was entered.
 *
 * `onChange` also hands over the row picked, for a form that fills more from it.
 *
 * @example
 * const [client, setClient] = React.useState<Picked>(null);
 * <Field label={tr("Client")} required>
 *   <ClientSelect value={client} onChange={setClient} />
 * </Field>
 */
import * as React from "react";
import { AccessLink } from "@/components/ui/access-link";
import { SearchSelect, type Row } from "@/components/ui/search-select";
import type { Vehicle } from "@/lib/fleet-api";
import { num } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import type { Client, Supplier } from "@/lib/masterdata-api";
import type { Picked } from "@/lib/picked";
import { locationLabel, slotLabel, type InventoryItem, type WarehouseLocation } from "@/lib/wms-api";

/** What `<Field>` clones onto its control: its label, its error, its ⓘ. */
type FieldProps = React.AriaAttributes & { id?: string };

type SelectProps<T> = FieldProps & {
  value: Picked;
  /** With the row it came from. Both null when the choice is taken off. */
  onChange: (picked: Picked, row: T | null) => void;
  /** The answer is optional, so it can be taken off again. */
  clearable?: boolean;
  disabled?: boolean;
  /** Its name for a screen reader, where the field is not called after the register. */
  label?: string;
  /** What an empty field means here: "All vehicles", "Nobody". */
  placeholder?: string;
  /** The id of the record the form is about, where it cannot name itself. */
  without?: string;
};

/** A register to choose from. */
export type Register<T> = {
  /** Its list, which searches by `?q=`. */
  path: string;
  id: (row: T) => string;
  /** What the field shows once a row is picked. */
  name: (row: T) => string;
  /** What else tells two rows apart in the list. */
  under?: (row: T) => string;
  /** The rows it offers, where its list cannot say it: a row left out is never one the reader could pick. */
  keep?: (row: T) => boolean;
  /** Where only some of the register is offered: which, and the page that changes it. */
  only?: { says: () => string; page: string; open: () => string };
  label: () => string;
  placeholder: () => string;
};

export function RecordSelect<T extends Row>({
  of,
  value,
  onChange,
  clearable,
  disabled,
  label,
  placeholder,
  without,
  ...field
}: SelectProps<T> & { of: Register<T> }) {
  const { under, keep, only } = of;
  return (
    <SearchSelect
      path={of.path}
      label={label ?? of.label()}
      value={value?.name ?? null}
      placeholder={placeholder ?? of.placeholder()}
      disabled={disabled}
      getKey={(r) => of.id(r as T)}
      getLabel={(r) => of.name(r as T)}
      renderRow={
        under &&
        ((r) => (
          <>
            <span className="block text-foreground">{of.name(r as T)}</span>
            {under(r as T) ? <span className="micro block">{under(r as T)}</span> : null}
          </>
        ))
      }
      filter={(r) => of.id(r as T) !== without && (!keep || keep(r as T))}
      noMatch={only && `${tr("No matches.")} ${only.says()}`}
      // Beside the form, and not in its place: what is typed there stays.
      noMatchLink={
        only && (
          <AccessLink to={only.page} target="_blank" rel="noopener" className="inline-block text-primary-ink underline underline-offset-2">
            {only.open()}
          </AccessLink>
        )
      }
      onSelect={(r) => onChange({ id: of.id(r as T), name: of.name(r as T) }, r as T)}
      onClear={clearable ? () => onChange(null, null) : undefined}
      id={field.id}
      aria-invalid={field["aria-invalid"]}
      aria-describedby={field["aria-describedby"]}
    />
  );
}

const joined = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(" · ");

const CLIENTS: Register<Client> = {
  path: "/clients",
  id: (c) => c.client_id,
  name: (c) => c.name || "",
  label: () => tr("Client"),
  placeholder: () => tr("Search clients…"),
};
export const ClientSelect = (props: SelectProps<Client>) => <RecordSelect of={CLIENTS} {...props} />;

/** The suppliers an order or a bill may name: active, verified and approved. */
const USABLE_SUPPLIERS: Register<Supplier> = {
  path: "/suppliers?usable=1",
  id: (s) => s.supplier_id,
  name: (s) => s.name || "",
  only: {
    says: () => tr("Only suppliers who are active, verified and approved are listed."),
    page: "/master/suppliers",
    open: () => tr("Go to Suppliers"),
  },
  label: () => tr("Supplier"),
  placeholder: () => tr("Search suppliers…"),
};
export const SupplierSelect = (props: SelectProps<Supplier>) => <RecordSelect of={USABLE_SUPPLIERS} {...props} />;

const VEHICLES: Register<Vehicle> = {
  path: "/vehicles",
  id: (v) => v.vehicle_id,
  name: (v) => v.registration || v.vehicle_id.slice(0, 8),
  under: (v) => v.category || "",
  label: () => tr("Vehicle"),
  placeholder: () => tr("Search vehicles…"),
};
export const VehicleSelect = (props: SelectProps<Vehicle>) => <RecordSelect of={VEHICLES} {...props} />;

type Driver = { employee_id: string; full_name?: string | null; job_title?: string | null };
/** Anybody on staff may have driven. Those still at work come first. */
const DRIVERS: Register<Driver> = {
  path: "/employees",
  id: (e) => e.employee_id,
  name: (e) => e.full_name || e.employee_id.slice(0, 8),
  under: (e) => e.job_title || "",
  label: () => tr("Driver"),
  placeholder: () => tr("Search drivers…"),
};
export const DriverSelect = (props: SelectProps<Driver>) => <RecordSelect of={DRIVERS} {...props} />;

const LOCATIONS: Register<WarehouseLocation> = {
  path: "/locations",
  id: (l) => l.location_id,
  name: locationLabel,
  label: () => tr("Location"),
  placeholder: () => tr("Search locations…"),
};
export const LocationSelect = (props: SelectProps<WarehouseLocation>) => <RecordSelect of={LOCATIONS} {...props} />;

/** The same goods can lie in two places: each row says where, and how many. */
const STOCK: Register<InventoryItem> = {
  path: "/inventory",
  id: (i) => i.inventory_item_id,
  name: (i) => i.description || i.sku || i.inventory_item_id.slice(0, 8),
  under: (i) => joined(i.description ? i.sku : null, slotLabel(i), tv("{{n}} on hand", { n: num(i.qty_on_hand) })),
  label: () => tr("Stock Item"),
  placeholder: () => tr("Search stock…"),
};
export const StockItemSelect = (props: SelectProps<InventoryItem>) => <RecordSelect of={STOCK} {...props} />;

type Login = { user_id: string; full_name?: string | null };
const LOGINS: Register<Login> = {
  path: "/users",
  id: (u) => u.user_id,
  name: (u) => u.full_name || u.user_id.slice(0, 8),
  label: () => tr("Colleague"),
  placeholder: () => tr("Search people…"),
};
/** A colleague with a login. For anybody on staff, `EmployeeSelect`. */
export const UserSelect = (props: SelectProps<Login>) => <RecordSelect of={LOGINS} {...props} />;

type Procedure = { sop_document_id: string; title: string; version_no?: number | null };
const PROCEDURES: Register<Procedure> = {
  path: "/sops",
  id: (p) => p.sop_document_id,
  name: (p) => p.title,
  under: (p) => (p.version_no ? tv("Version {{n}}", { n: p.version_no }) : ""),
  label: () => tr("Procedure"),
  placeholder: () => tr("Search procedures…"),
};
export const ProcedureSelect = (props: SelectProps<Procedure>) => <RecordSelect of={PROCEDURES} {...props} />;
