/**
 * Master data — suppliers, as a 360° command centre (spec §8.2).
 *
 * The flat CRUD list became a list + rich dossier, mirroring the client master:
 * pick a supplier to see AVL/compliance state, KYC documents, banks, contacts,
 * registrations and the GL-derived payables rollup, with verify / block / convert
 * actions. The detail view is shared (party-360.tsx); the edit form stays here.
 */
import * as React from "react";
import { tr, tv, trc } from "@/lib/i18n";
import { IndexRow } from "@/components/ui/index-row";
import { SortControl, UpdatedOn } from "@/components/list-order";
import { Button } from "@/components/ui/button";
import { FormButtons } from "@/components/ui/form-buttons";
import { Input } from "@/components/ui/input";
import { Modal, Field, Select } from "@/components/ui/modal";
import { usePrompt } from "@/components/ui/use-prompt";
import { EmptyState, ErrorState, LoadingRow } from "@/components/ui/states";
import { SplitPane } from "@/components/ui/split-pane";
import { IndexList, IndexPane } from "@/components/ui/index-pane";
import { isDesktopNow } from "@/lib/use-media-query";
import { useRecordParam, useTrailTitle } from "@/app/layout/nav-trail-context";
import { PageHeader } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { SmartCountryPicker } from "@/components/smart-country-picker";
import {
  CountryRegistrationFields,
  useCountryRegistrations,
  toRegistrationsPayload,
  type RegValues,
} from "./country-registration-fields";
import { DedupeHint } from "./dedupe-hint";
import { SUPPLIER_CLEARABLE, emptiedRegistrations } from "./clear-emptied";
import { editPatch } from "@/lib/clear-on-edit";
import { useToast } from "@/components/ui/toast";
import { CurrencySelect } from "@/components/currency-select";
import { EntityPicker } from "@/components/entity-picker";
import { useRequiredFields, requiredMessage, missingRequired } from "./required-fields";
import { contactErrors } from "./contact-errors";
import { sentForApproval } from "./pending-changes";
import { FormSection } from "./form-section";
import { Pill } from "@/components/ui/pill";
import { useReadAgain, useResource, errMsg } from "@/lib/use-resource";
import { useRevealInvalid } from "@/lib/use-reveal-invalid";
import { enumLabel, labelOf } from "@/lib/format";
import * as api from "@/lib/masterdata-api";
import { supplierCategoryName } from "@/lib/names";
import { shell } from "./shared";

const STATUS_TONE: Record<string, "ok" | "mute" | "blue" | "orange" | "warn"> = {
  ACTIVE: "ok",
  PENDING_REVIEW: "blue",
  DRAFT: "mute",
  SUSPENDED: "orange",
  DEACTIVATED: "mute",
  ARCHIVED: "mute",
};
import { PartyDossier } from "./party-360";
import { MasterDataSettings } from "./master-data-settings";
import { useImportPartiesItem } from "./import-parties-action";
import { PageActionsMenu } from "@/components/page-actions-menu";
import { PageSettingsButton } from "@/components/page-settings-button";
import { useCan } from "@/lib/route-access";
import { PAYMENT_METHOD_LABEL } from "./party-labels";
import { usePartyRegister, REGISTER_PAGE_SIZE } from "./party-register";
import { Pagination } from "@/components/ui/pagination";

/** The form value of a nullable column: "" for none. */
const str = (v: unknown) => (v === null || v === undefined ? "" : String(v));

export function SupplierForm({
  row,
  onClose,
  onSaved,
}: {
  row: (api.Supplier & Partial<api.PartyExtras>) | null;
  onClose: () => void;
  onSaved: (saved?: api.Supplier) => void | Promise<void>;
}) {
  const isNew = row === null;
  const toast = useToast();
  const required = useRequiredFields("SUPPLIER");
  const req = (key: string) => isNew && required.has(key);
  const extra = (row ?? {}) as Record<string, unknown>;
  /**
   * Review #29: payment methods are a SET. A vendor paid by bank transfer
   * for invoices and mobile money for small disbursements records both; the
   * server mirrors the first entry onto the legacy scalar for old readers.
   */
  const loadedMethods: string[] = row?.payment_methods?.length
    ? row.payment_methods
    : row?.payment_method
      ? [row.payment_method]
      : [];
  /** What the form opened with, as typed: the "before" of an edit (F-04). */
  const initial = React.useMemo(
    () => ({
      country_code: row?.country_code ?? "CM",
      legal_name: row?.legal_name ?? row?.name ?? "",
      trading_name: str(row?.trading_name),
      supplier_type_id: str(row?.supplier_type_id),
      entity_id: str(row?.entity_id),
      industry: str(extra.industry),
      website: str(extra.website),
      default_currency: str(extra.default_currency),
      email: str(row?.email),
      rating: str(row?.rating),
      withholding_rate: str(extra.withholding_rate),
      momo_network: str(row?.momo_network),
      momo_number: str(row?.momo_number),
      is_non_resident: row?.is_non_resident ?? false,
    }),
    // The form is mounted per record; `row` does not change under it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const [v, setV] = React.useState(initial);
  const set = <K extends keyof typeof initial>(key: K, value: (typeof initial)[K]) => {
    setV((prev) => ({ ...prev, [key]: value }));
    setLocal((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key as string];
      return next;
    });
  };
  const [methods, setMethods] = React.useState<string[]>(loadedMethods);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  /** Required-field messages, by field key, said at each box (F-01). */
  const [local, setLocal] = React.useState<Record<string, string>>({});
  const { formRef, reveal } = useRevealInvalid<HTMLFormElement>();

  // #28: the registry the category picker offers. Loaded here (not globally):
  // the list is tiny and the form is the only consumer on this screen.
  const types = useResource(() => api.listSupplierTypes(), []);
  const supplierTypes = (types.data || []).filter(
    (t) => t.is_active !== false || t.supplier_type_id === v.supplier_type_id,
  );
  const [promptFor, promptDialog] = usePrompt();
  // POST /supplier-types is `create` on Suppliers (MOD-04), not `edit`.
  const canAddCategory = useCan("MOD-04")("create");

  /** Inline "Add a Category": create in the registry, then select it. */
  async function addCategory() {
    const name = await promptFor({
      title: tr("Add a Supplier Category"),
      label: tr("Category Name"),
      placeholder: tr("Customs broker"),
    });
    if (!name || !name.trim()) return;
    try {
      const created = await api.createSupplierType({
        code: name
          .trim()
          .toUpperCase()
          .replace(/[^A-Z0-9]+/g, "_")
          .replace(/^_+|_+$/g, "")
          .slice(0, 40),
        name: name.trim(),
      });
      types.reload();
      set("supplier_type_id", created.supplier_type_id);
    } catch (err) {
      setError(errMsg(err));
    }
  }

  // Country drives the dynamic tax/legal IDs (§2.2); registrations + primary
  // contact/address are collected here and written as their own rows on save.
  const reqs = useCountryRegistrations(v.country_code);
  const initialRegs = React.useMemo<RegValues>(
    () => ({ NIU: str(row?.niu), RCCM: str(row?.rccm) }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const [regs, setRegs] = React.useState<RegValues>(initialRegs);
  const [contact, setContact] = React.useState({ name: "", email: "", phone: "" });
  const [address, setAddress] = React.useState({
    line1: row?.address ?? "",
    city: row?.city ?? "",
  });
  const momo = methods.includes("MOBILE_MONEY");

  const primaryContact = () =>
    contact.name.trim()
      ? {
          name: contact.name.trim(),
          email: contact.email.trim() || undefined,
          phone: contact.phone.trim() || undefined,
        }
      : undefined;
  const primaryAddress = () =>
    address.line1.trim() || address.city.trim()
      ? {
          line1: address.line1.trim() || undefined,
          city: address.city.trim() || undefined,
          country_code: v.country_code || undefined,
        }
      : undefined;

  /** The body the server reads, every box parsed: "" is "not filled in". */
  function bodyOf(): Record<string, unknown> {
    const num = (s: string) => (s.trim() === "" ? undefined : Number(s));
    const txt = (s: string) => s.trim() || undefined;
    return {
      name: v.legal_name.trim() || v.trading_name.trim(),
      legal_name: txt(v.legal_name),
      trading_name: txt(v.trading_name),
      supplier_type_id: txt(v.supplier_type_id),
      entity_id: txt(v.entity_id),
      industry: txt(v.industry),
      website: txt(v.website),
      default_currency: txt(v.default_currency),
      email: txt(v.email),
      country_code: txt(v.country_code),
      rating: num(v.rating),
      withholding_rate: num(v.withholding_rate),
      momo_network: momo ? txt(v.momo_network) : undefined,
      momo_number: momo ? txt(v.momo_number) : undefined,
      is_non_resident: v.is_non_resident,
      // The list is canonical; the server mirrors [0] onto the legacy scalar.
      payment_methods: methods,
    };
  }

  /** The company's required fields, and a contact the server would refuse, said at each box. New only. */
  function checkRequired(): boolean {
    if (!isNew) return true;
    const missing = missingRequired("SUPPLIER", required, {
      ...bodyOf(),
      registrations: toRegistrationsPayload(reqs, regs, v.country_code),
      primary_contact: primaryContact(),
      primary_address: primaryAddress(),
    });
    const next: Record<string, string> = {};
    for (const key of missing) next[key === "name" ? "legal_name" : key] = requiredMessage(key === "name" ? "legal_name" : key);
    const { name: noName, email, phone } = contactErrors(contact);
    if (noName) next["contacts.operations"] = noName;
    if (email) next.contact_email = email;
    if (phone) next.contact_phone = phone;
    setLocal(next);
    return missing.length === 0 && !noName && !email && !phone;
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!v.legal_name.trim()) {
      setLocal((prev) => ({ ...prev, legal_name: requiredMessage("legal_name") }));
      reveal();
      return;
    }
    if (!checkRequired()) {
      reveal();
      return;
    }
    setBusy(true);
    const body = bodyOf();
    try {
      let saved: api.Supplier;
      if (isNew) {
        saved = await api.createSupplier({
          ...(body as api.SupplierInput),
          payment_methods: methods.length
            ? (methods as api.SupplierInput["payment_methods"])
            : undefined,
          registrations: toRegistrationsPayload(reqs, regs, v.country_code),
          primary_contact: primaryContact(),
          primary_address: primaryAddress(),
        });
      } else {
        // Only what changed (F-04), read on the values as typed against what
        // the form opened with; an emptied box is sent as null. No Active
        // tick: status moves through the header's Activate and Deactivate (F-03).
        const raw = {
          ...v,
          name: body.name,
          ...(momo ? {} : { momo_network: initial.momo_network, momo_number: initial.momo_number }),
        };
        const changed = editPatch(
          raw as Record<string, unknown>,
          // The "before" legal name is the stored one, as on Edit Client: the box opens on
          // the display name when none is stored, and that name must then be sent.
          { ...initial, name: row?.name ?? "", legal_name: row?.legal_name ?? "" },
          SUPPLIER_CLEARABLE.filter((k) => k !== "payment_methods"),
        );
        const patch: Record<string, unknown> = Object.fromEntries(
          Object.entries(changed).map(([k, val]) => [k, val === null ? null : body[k]]),
        );
        if ([...methods].sort().join() !== [...loadedMethods].sort().join()) {
          patch.payment_methods = methods;
        }
        const regsChanged = ["NIU", "RCCM"].some(
          (k) => (regs[k] ?? "").trim() !== (initialRegs[k] ?? "").trim(),
        );
        if (regsChanged) {
          patch.registrations = toRegistrationsPayload(reqs, regs, v.country_code);
          for (const key of emptiedRegistrations(regs)) {
            if ((initialRegs[key.toUpperCase()] ?? "").trim()) patch[key] = null;
          }
        }
        if (Object.keys(patch).length === 0) {
          onClose();
          return;
        }
        saved = await api.updateSupplier(row!.supplier_id, patch as Partial<api.SupplierInput>);
      }
      // The page shows the new name first, then the message (PPL-08).
      await onSaved(saved);
      toast.success(isNew ? tr("Supplier created") : sentForApproval(saved) ? tr("Sent for approval") : tr("Supplier saved"));
      onClose();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  const requiredKinds = ["NIU", "RCCM"].filter((k) => req(k.toLowerCase()));

  return (
    <Modal
      open
      onClose={onClose}
      title={isNew ? tr("New Supplier") : tr("Edit Supplier")}
      description={tr("Vendor master: country, registrations, payment method and withholding.")}
    >
      <form ref={formRef} className="space-y-4" onSubmit={submit} noValidate>
        <div className="grid gap-4 sm:grid-cols-2">
          {/* Identity: country first, it decides the registration IDs. */}
          <Field label={tr("Country")} required className="sm:col-span-2">
            <SmartCountryPicker
              value={v.country_code}
              onChange={(c) => set("country_code", c)}
              allowEmpty={false}
            />
          </Field>
          <Field label={tr("Legal Name")} required error={local.legal_name}>
            <Input
              value={v.legal_name}
              onChange={(e) => set("legal_name", e.target.value)}
              placeholder="Bolloré Transport SA" // @french:keep a sample name
            />
          </Field>
          <Field label={tr("Trading Name")} required={req("trading_name")} error={local.trading_name}>
            <Input
              value={v.trading_name}
              onChange={(e) => set("trading_name", e.target.value)}
              placeholder="Bolloré" // @french:keep a sample name
            />
          </Field>

          <FormSection>{tr("Tax and Legal Registration")}</FormSection>
          <CountryRegistrationFields
            country={v.country_code}
            values={regs}
            onChange={(next) => {
              setRegs(next);
              setLocal((prev) => {
                const { niu: _n, rccm: _r, ...rest } = prev;
                return rest;
              });
            }}
            errors={{ NIU: local.niu, RCCM: local.rccm }}
            requiredKinds={isNew ? requiredKinds : undefined}
          />

          {/* Non-blocking duplicate detection (§5.1), advisory and dismissible. */}
          <DedupeHint
            kind="supplier"
            legalName={v.legal_name}
            name={v.trading_name}
            email={contact.email || v.email}
            excludeId={isNew ? undefined : row?.supplier_id}
            registrations={[
              { kind: "NIU", number: regs.NIU },
              { kind: "RCCM", number: regs.RCCM },
            ].filter((r) => r.number)}
          />

          {/* #28: the categories registry, not free text. */}
          <Field
            label={tr("Category")}
            required={req("supplier_type_id")}
            error={local.supplier_type_id}
            about={canAddCategory ? tr("From the supplier categories registry: add one inline if it is missing.") : undefined}
          >
            <div className="flex items-center gap-2">
              <Select
                value={v.supplier_type_id}
                onChange={(e) => set("supplier_type_id", e.target.value)}
                aria-label={tr("Category")}
              >
                <option value="">{trc("None", "feminine")}</option>
                {supplierTypes.map((t) => (
                  <option key={t.supplier_type_id} value={t.supplier_type_id}>
                    {supplierCategoryName(t.name)}
                  </option>
                ))}
              </Select>
              {canAddCategory && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={addCategory}
                  title={tr("Add a Category")}
                  aria-label={tr("Add a Category")}
                >
                  +
                </Button>
              )}
            </div>
          </Field>
          <Field
            label={tr("Corporate Entity")}
            about={tr("Which of our entities buys from this supplier. Only active entities are offered for a new link.")}
          >
            {/* F-12: a supplier can now be linked to an entity from its form. */}
            <EntityPicker
              label={tr("Corporate Entity")}
              value={v.entity_id || null}
              onChange={(id) => set("entity_id", id ?? "")}
              placeholder={trc("None", "feminine")}
            />
          </Field>
          <Field label={tr("Industry")} required={req("industry")} error={local.industry}>
            <Input
              value={v.industry}
              onChange={(e) => set("industry", e.target.value)}
              placeholder={tr("Logistics")}
            />
          </Field>
          <Field label={tr("Website")} required={req("website")} error={local.website}>
            <Input
              type="url"
              value={v.website}
              onChange={(e) => set("website", e.target.value)}
              placeholder={tr("https://supplier.cm")}
            />
          </Field>

          {/* Primary contact and address: New only; the 360 adds more. */}
          {isNew && (
            <>
              <FormSection>{tr("Primary Contact and Address")}</FormSection>
              <Field
                label={tr("Contact Name")}
                required={req("contacts.operations")}
                error={local["contacts.operations"]}
              >
                <Input
                  autoComplete="on"
                  name="contact_name"
                  value={contact.name}
                  onChange={(e) => {
                    setContact({ ...contact, name: e.target.value });
                    setLocal(({ "contacts.operations": _c, ...rest }) => rest);
                  }}
                  placeholder="Jean Fotso" // @french:keep a sample name
                />
              </Field>
              <Field label={tr("Contact Email")} error={local.contact_email}>
                <Input
                  type="email"
                  value={contact.email}
                  onChange={(e) => setContact({ ...contact, email: e.target.value })}
                  placeholder={tr("ap@supplier.cm")}
                />
              </Field>
              <Field label={tr("Contact Phone")} error={local.contact_phone}>
                <Input
                  type="tel"
                  value={contact.phone}
                  onChange={(e) => setContact({ ...contact, phone: e.target.value })}
                  placeholder="+237 6 99 00 00 00"
                />
              </Field>
              <Field
                label={tr("Address Line")}
                required={req("addresses.registered")}
                error={local["addresses.registered"]}
              >
                <Input
                  value={address.line1}
                  onChange={(e) => {
                    setAddress({ ...address, line1: e.target.value });
                    setLocal(({ "addresses.registered": _a, ...rest }) => rest);
                  }}
                  placeholder="Zone industrielle, Bonabéri" // @french:keep a sample place
                />
              </Field>
              <Field label={tr("City")}>
                <Input
                  value={address.city}
                  onChange={(e) => setAddress({ ...address, city: e.target.value })}
                  placeholder={tr("Douala")}
                />
              </Field>
            </>
          )}

          <FormSection>{trc("Payment Terms", "heading")}</FormSection>
          {/* #29: every method the vendor accepts, not one. */}
          <Field
            label={tr("Payment Methods")}
            required={req("payment_method")}
            error={local.payment_method}
            className="sm:col-span-2"
          >
            <div className="flex flex-wrap gap-x-4 gap-y-1.5 pt-1">
              {(["BANK", "CHEQUE", "CASH", "MOBILE_MONEY"] as const).map((m) => (
                <label key={m} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={methods.includes(m)}
                    onChange={(e) => {
                      setMethods((prev) =>
                        e.target.checked ? [...prev, m] : prev.filter((x) => x !== m),
                      );
                      setLocal(({ payment_method: _p, ...rest }) => rest);
                    }}
                  />
                  {labelOf(PAYMENT_METHOD_LABEL, m)}
                </label>
              ))}
            </div>
          </Field>
          {momo && (
            <>
              <Field label={tr("Mobile Money Network")}>
                <Select
                  value={v.momo_network}
                  onChange={(e) => set("momo_network", e.target.value)}
                  aria-label={tr("Mobile Money Network")}
                >
                  <option value="">{tr("None")}</option>
                  <option value="MTN">MTN</option>
                  <option value="ORANGE">Orange</option>
                  {v.momo_network && !["MTN", "ORANGE"].includes(v.momo_network) && (
                    <option value={v.momo_network}>{v.momo_network}</option>
                  )}
                </Select>
              </Field>
              <Field label={tr("Mobile Money Number")}>
                <Input
                  type="tel"
                  className="num"
                  value={v.momo_number}
                  onChange={(e) => set("momo_number", e.target.value)}
                  placeholder="+237 6 99 00 00 00"
                />
              </Field>
            </>
          )}
          <Field
            label={tr("Currency")}
            required={req("default_currency")}
            error={local.default_currency}
            about={tr("The currency this supplier bills in when a document does not say.")}
          >
            <CurrencySelect
              value={v.default_currency}
              onChange={(c) => set("default_currency", c)}
              placeholder={trc("None", "feminine")}
              aria-label={tr("Currency")}
            />
          </Field>
          <Field
            label={tr("Withholding Rate (%)")}
            required={req("withholding_rate")}
            error={local.withholding_rate}
            about={tr("The tax withheld on this supplier's invoices, when it differs from the rule for its residency.")}
          >
            <Input
              type="number"
              min="0"
              max="100"
              step="0.01"
              className="num"
              value={v.withholding_rate}
              onChange={(e) => set("withholding_rate", e.target.value)}
            />
          </Field>
          <Field label={tr("Email")} about={tr("Where purchase orders are sent.")}>
            <Input
              type="email"
              value={v.email}
              onChange={(e) => set("email", e.target.value)}
              placeholder={tr("ap@supplier.cm")}
            />
          </Field>
          <Field label={tr("Rating")}>
            <Input
              type="number"
              min="1"
              max="5"
              className="num"
              value={v.rating}
              onChange={(e) => set("rating", e.target.value)}
              placeholder={tr("1 to 5")}
            />
          </Field>
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <input
              type="checkbox"
              checked={v.is_non_resident}
              onChange={(e) => set("is_non_resident", e.target.checked)}
            />
            {tr("Non-Resident for Withholding")}
          </label>
        </div>
        {error && <ErrorState message={error} />}
        <FormButtons
          busy={busy}
          onCancel={onClose}
          saveLabel={isNew ? tr("Create Supplier") : tr("Save Changes")}
        />
      </form>
      {promptDialog}
    </Modal>
  );
}

export function SuppliersPage() {
  const can = useCan("MOD-04");
  const suppliers = usePartyRegister<api.Supplier>("/suppliers", (s) => s.supplier_id);
  const { q, setQ, search } = suppliers;
  const [editing, setEditing] = React.useState<api.Supplier | "new" | null>(
    null,
  );
  const readAgain = useReadAgain();
  const [settings, setSettings] = React.useState(false);
  const importItem = useImportPartiesItem("supplier");

  const rows = suppliers.rows;
  // The open supplier lives in the URL (`?focus=<id>`), as on Clients — so a
  // ⌘K result, a drill-in or the back arrow can land on one (meeting 6, G5).
  const {
    record: selected,
    id: selId,
    open: select,
    openId,
    close,
    preselect,
  } = useRecordParam(suppliers.known, (s) => s.supplier_id);
  // Opens the first supplier beside a desktop's detail pane — never on a
  // phone, where it is a full-screen sheet over the list (SplitPane onClose).
  React.useEffect(() => {
    if (!selId && rows.length && isDesktopNow()) preselect(rows[0]);
  }, [rows, selId, preselect]);
  useTrailTitle(selected ? selected.name : null);

  return (
    <section className={shell}>
      <PageHeader
        eyebrow={<HubCrumb area="Master Data" to="/master" />}
        title={tr("Suppliers")}
        description={tr("Vendor master with a live 360: AVL, KYC, banks, WHT and payables.")}
        action={
          <div className="flex items-center gap-2">
            {can("create") && <Button onClick={() => setEditing("new")}>{tr("New Supplier")}</Button>}
            <PageSettingsButton label={tr("Settings")} onClick={() => setSettings(true)} />
            <PageActionsMenu items={[importItem]} />
          </div>
        }
      />
      <HubTabs />
      {suppliers.error ? (
        <ErrorState message={suppliers.error} />
      ) : (
        <SplitPane
          storageKey="master.suppliers"
          label={tr("Supplier list width")}
          defaultSize={260}
          min={200}
          max={480}
          activeKind={tr("Supplier")}
          active={!!selected}
          recordKey={selId}
          onClose={close}
          sheetTitle={selected?.name}
          selectionInUrl
        >
          <IndexPane>
            <Input
              type="search"
              aria-label={tr("Search Suppliers")}
              placeholder={tr("Name, reference, NIU or email")}
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            <SortControl order={suppliers.order} />
            <IndexList>
              {suppliers.loading ? (
                <LoadingRow label={tr("Loading suppliers…")} />
              ) : rows.length === 0 ? (
                search ? (
                  <div className="px-3 py-4 micro">
                    {tv("No supplier matches “{{q}}”.", { q: search })}
                  </div>
                ) : (
                  <EmptyState
                    title={tr("No suppliers yet")}
                    action={
                      can("create") ? (
                        <Button size="sm" onClick={() => setEditing("new")}>
                          {tr("New Supplier")}
                        </Button>
                      ) : undefined
                    }
                  />
                )
              ) : (
                rows.map((s) => {
                  // Bug #10: prefer the lifecycle ladder over the boolean.
                  const status = s.registration_status || (s.is_active ? "ACTIVE" : "DEACTIVATED");
                  return (
                    <IndexRow
                      key={s.supplier_id}
                      selected={s.supplier_id === selId}
                      onClick={() => select(s)}
                      className="items-center justify-between gap-2"
                    >
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{s.name}</span>
                        <UpdatedOn at={s.changed_at} />
                      </span>
                      <Pill tone={STATUS_TONE[status] || "mute"}>
                        {enumLabel(status)}
                      </Pill>
                    </IndexRow>
                  );
                })
              )}
            </IndexList>
            <Pagination
              page={suppliers.page}
              pageSize={REGISTER_PAGE_SIZE}
              total={suppliers.total}
              onPageChange={suppliers.setPage}
            />
          </IndexPane>
          {selected ? (
            <PartyDossier
              kind="supplier"
              partyId={selected.supplier_id}
              onEdit={() => setEditing(selected)}
              onChanged={suppliers.reload}
            />
          ) : (
            <EmptyState
              title={suppliers.focusMissing ? tr("This supplier could not be found") : tr("No supplier selected")}
              hint={suppliers.focusMissing ? undefined : tr("Choose a supplier from the list.")}
            />
          )}
        </SplitPane>
      )}
      {editing !== null && (
        <SupplierForm
          row={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={async (saved) => {
            // The open 360 re-reads too: its header kept the old name (P-01).
            await readAgain();
            // A new supplier opens, as a new client does (L-03): its papers
            // and Activate are on its 360.
            if (editing === "new" && saved?.supplier_id) openId(saved.supplier_id);
          }}
        />
      )}
      <MasterDataSettings
        open={settings}
        onClose={() => setSettings(false)}
        initialSide="SUPPLIER"
      />
    </section>
  );
}
