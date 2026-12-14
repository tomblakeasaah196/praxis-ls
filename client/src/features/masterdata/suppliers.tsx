/**
 * Master data — suppliers, as a 360° command centre (spec §8.2).
 *
 * The flat CRUD list became a list + rich dossier, mirroring the client master:
 * pick a supplier to see AVL/compliance state, KYC documents, banks, contacts,
 * registrations and the GL-derived payables rollup, with verify / block / convert
 * actions. The detail view is shared (party-360.tsx); the edit form stays here.
 */
import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import { IndexRow } from "@/components/ui/index-row";
import { Button } from "@/components/ui/button";
import { FormButtons } from "@/components/ui/form-buttons";
import { Input } from "@/components/ui/input";
import { Modal, Field, Select } from "@/components/ui/modal";
import { usePrompt } from "@/components/ui/use-prompt";
import { EmptyState, ErrorState, LoadingRow } from "@/components/ui/states";
import { SplitPane } from "@/components/ui/split-pane";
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
import { withClears } from "@/lib/clear-on-edit";
import { Pill } from "@/components/ui/pill";
import { useResource, errMsg } from "@/lib/use-resource";
import { enumLabel } from "@/lib/format";
import * as api from "@/lib/masterdata-api";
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
import { useCan } from "@/lib/route-access";
import { usePartyRegister, REGISTER_PAGE_SIZE } from "./party-register";
import { PageSettingsButton } from "@/components/page-settings-button";
import { Pagination } from "@/components/ui/pagination";

function SupplierForm({
  row,
  onClose,
  onSaved,
}: {
  row: (api.Supplier & Partial<api.PartyExtras>) | null;
  onClose: () => void;
  onSaved: (saved?: api.Supplier) => void;
}) {
  const isNew = row === null;
  const [countryCode, setCountryCode] = React.useState(
    row?.country_code ?? "CM",
  );
  const [legalName, setLegalName] = React.useState(
    row?.legal_name ?? row?.name ?? "",
  );
  const [tradingName, setTradingName] = React.useState(row?.trading_name ?? "");
  /**
   * Review #28 — the category is the supplier_type REGISTRY, not free text.
   * `supplier_type_id` is the canonical FK (the shared schema says so); the
   * legacy free-text `supplier_type` column is left alone on rows that carry
   * one. The select offers the registry's active rows plus an inline
   * "Add a category…" path, so a category the tenant has not seeded yet costs
   * one prompt rather than a trip to Settings.
   */
  const [typeId, setTypeId] = React.useState(row?.supplier_type_id ?? "");
  const [email, setEmail] = React.useState(row?.email ?? "");
  /**
   * Review #29 — payment methods are a SET. A vendor paid by bank transfer
   * for invoices and mobile money for small disbursements records both; the
   * server mirrors the first entry onto the legacy scalar for old readers.
   */
  const loadedMethods: string[] = row?.payment_methods?.length
    ? row.payment_methods
    : row?.payment_method
      ? [row.payment_method]
      : [];
  const [methods, setMethods] = React.useState<string[]>(loadedMethods);
  const [rating, setRating] = React.useState(
    row?.rating != null ? String(row.rating) : "",
  );
  const [nonResident, setNonResident] = React.useState(
    row?.is_non_resident ?? false,
  );
  const [active, setActive] = React.useState(row?.is_active ?? true);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  // #28 — the registry the category picker offers. Loaded here (not globally):
  // the list is tiny and the form is the only consumer on this screen.
  const types = useResource(() => api.listSupplierTypes(), []);
  const supplierTypes = (types.data || []).filter(
    (t) => t.is_active !== false || t.supplier_type_id === typeId,
  );
  const [promptFor, promptDialog] = usePrompt();
  // POST /supplier-types is `create` on Suppliers (MOD-04), not `edit`.
  const canAddCategory = useCan("MOD-04")("create");

  /** Inline "Add a category…" — create in the registry, then select it. */
  async function addCategory() {
    const name = await promptFor({
      title: tr("Add a supplier category"),
      label: tr("Category name"),
      hint: tr("Appears in this picker for every supplier from now on."),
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
      setTypeId(created.supplier_type_id);
    } catch (err) {
      setError(errMsg(err));
    }
  }

  // Country drives the dynamic tax/legal IDs (§2.2); registrations + primary
  // contact/address are collected here and written as their own rows on save.
  const reqs = useCountryRegistrations(countryCode);
  const [regs, setRegs] = React.useState<RegValues>(() => ({
    NIU: row?.niu ?? "",
    RCCM: row?.rccm ?? "",
  }));
  const [contact, setContact] = React.useState({ name: "", email: "" });
  const [address, setAddress] = React.useState({
    line1: row?.address ?? "",
    city: row?.city ?? "",
  });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const name = legalName.trim() || tradingName.trim();
    const primary_contact = contact.name.trim()
      ? { name: contact.name.trim(), email: contact.email.trim() || undefined }
      : undefined;
    const primary_address =
      address.line1.trim() || address.city.trim()
        ? {
            line1: address.line1.trim() || undefined,
            city: address.city.trim() || undefined,
            country_code: countryCode || undefined,
          }
        : undefined;
    const body: api.SupplierInput = {
      name,
      legal_name: legalName.trim() || undefined,
      trading_name: tradingName.trim() || undefined,
      supplier_type_id: typeId || undefined,
      email: email || undefined,
      country_code: countryCode || undefined,
      // The list is canonical; the server mirrors [0] onto the legacy scalar.
      payment_methods: methods.length
        ? (methods as api.SupplierInput["payment_methods"])
        : undefined,
      rating: rating === "" ? undefined : Number(rating),
      is_non_resident: nonResident,
      registrations: toRegistrationsPayload(reqs, regs, countryCode),
      ...(isNew ? { primary_contact, primary_address } : {}),
    };
    try {
      let saved: api.Supplier | undefined;
      if (isNew) saved = await api.createSupplier(body);
      else
        // An emptied box is sent as null (an unticked set as []), or the PATCH
        // would keep the old value (see clear-emptied.ts). The methods the
        // form loaded are the "before", legacy scalar included.
        await api.updateSupplier(
          row!.supplier_id,
          withClears(
            { ...body, is_active: active },
            { ...row, payment_methods: loadedMethods },
            [...SUPPLIER_CLEARABLE, ...emptiedRegistrations(regs)],
          ),
        );
      onSaved(saved);
      onClose();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={isNew ? "New Supplier" : "Edit Supplier"}
      description="Vendor master: country, registrations, payment method and WHT."
    >
      <form className="space-y-4" onSubmit={submit}>
        <div className="grid gap-4 sm:grid-cols-2">
          {/* 1 · Identity — country first, it drives the registration IDs. */}
          <Field label={tr("Country")} required className="sm:col-span-2">
            <SmartCountryPicker
              value={countryCode}
              onChange={setCountryCode}
              allowEmpty={false}
            />
          </Field>
          <Field label={tr("Legal Name")} required>
            <Input
              value={legalName}
              onChange={(e) => setLegalName(e.target.value)}
              placeholder="Bolloré Transport SA"
            />
          </Field>
          <Field label="Trading / DBA Name">
            <Input
              value={tradingName}
              onChange={(e) => setTradingName(e.target.value)}
              placeholder="Bolloré"
            />
          </Field>

          {/* 2 · Country-driven tax / legal IDs. */}
          <div className="sm:col-span-2 pt-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Tax &amp; legal registration
          </div>
          <CountryRegistrationFields
            country={countryCode}
            values={regs}
            onChange={setRegs}
          />

          {/* Non-blocking duplicate detection (§5.1) — advisory, dismissible. */}
          <DedupeHint
            kind="supplier"
            legalName={legalName}
            name={tradingName}
            email={contact.email || email}
            excludeId={isNew ? undefined : row?.supplier_id}
            registrations={[
              { kind: "NIU", number: regs.NIU },
              { kind: "RCCM", number: regs.RCCM },
            ].filter((r) => r.number)}
          />

          {/* #28 — a searchable registry picker, not free text. The registry
              is small (a tenant curates it), so a native select stays the
              right control; SearchSelect earns its keep past ~20 rows. */}
          <Field
            label={tr("Category")}
            about={canAddCategory ? tr("From the supplier categories registry: add one inline if it is missing.") : undefined}
          >
            <div className="flex items-center gap-2">
              <Select
                value={typeId}
                onChange={(e) => setTypeId(e.target.value)}
                aria-label={tr("Category")}
              >
                <option value="">—</option>
                {supplierTypes.map((t) => (
                  <option key={t.supplier_type_id} value={t.supplier_type_id}>
                    {t.name}
                  </option>
                ))}
              </Select>
              {canAddCategory && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={addCategory}
                  title={tr("Add a Category")}
                >
                  +
                </Button>
              )}
            </div>
          </Field>
          {/* #29 — every method the vendor accepts, not one. Checkboxes rather
              than a multi-select listbox: four known options, and a control
              where the current state is readable without opening anything. */}
          <Field label={tr("Payment Methods")} about={tr("Tick every method this vendor accepts.")}>
            <div className="flex flex-wrap gap-x-4 gap-y-1.5 pt-1">
              {(["BANK", "CHEQUE", "CASH", "MOBILE_MONEY"] as const).map((m) => (
                <label key={m} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={methods.includes(m)}
                    onChange={(e) =>
                      setMethods((prev) =>
                        e.target.checked
                          ? [...prev, m]
                          : prev.filter((x) => x !== m),
                      )
                    }
                  />
                  {enumLabel(m)}
                </label>
              ))}
            </div>
          </Field>

          {/* 3 · Primary contact + address (new-supplier only). */}
          {isNew && (
            <>
              <div className="sm:col-span-2 pt-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Primary contact &amp; address
              </div>
              <Field label="Contact Name">
                <Input
                  value={contact.name}
                  onChange={(e) =>
                    setContact({ ...contact, name: e.target.value })
                  }
                  placeholder="Jean Fotso"
                />
              </Field>
              <Field label="Contact Email">
                <Input
                  type="email"
                  value={contact.email}
                  onChange={(e) =>
                    setContact({ ...contact, email: e.target.value })
                  }
                  placeholder="ap@supplier.cm"
                />
              </Field>
              <Field label="Address Line">
                <Input
                  value={address.line1}
                  onChange={(e) =>
                    setAddress({ ...address, line1: e.target.value })
                  }
                  placeholder="Zone industrielle, Bonabéri"
                />
              </Field>
              <Field label={tr("City")}>
                <Input
                  value={address.city}
                  onChange={(e) =>
                    setAddress({ ...address, city: e.target.value })
                  }
                  placeholder={tr("Douala")}
                />
              </Field>
            </>
          )}

          {/* 4 · Terms. */}
          <div className="sm:col-span-2 pt-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Terms
          </div>
          <Field label={tr("Email")} about="Used to send purchase orders">
            <Input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="ap@supplier.cm"
            />
          </Field>
          <Field label="Rating (1 to 5)">
            <Input
              type="number"
              min="1"
              max="5"
              className="num"
              value={rating}
              onChange={(e) => setRating(e.target.value)}
            />
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={nonResident}
              onChange={(e) => setNonResident(e.target.checked)}
            />{" "}
            Non-resident (WHT)
          </label>
          {!isNew && (
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={active}
                onChange={(e) => setActive(e.target.checked)}
              />{" "}
              Active
            </label>
          )}
        </div>
        {error && <ErrorState message={error} />}
        <FormButtons
          busy={busy}
          disabled={!legalName.trim() || busy}
          onCancel={onClose}
          saveLabel={isNew ? "Create supplier" : "Save changes"}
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
  const [settings, setSettings] = React.useState(false);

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
        description="Vendor master with a live 360: AVL, KYC, banks, WHT and payables."
        action={
          <div className="flex items-center gap-2">
            <PageSettingsButton label={tr("Supplier Settings")} onClick={() => setSettings(true)} />
            {can("create") && <Button onClick={() => setEditing("new")}>{tr("New Supplier")}</Button>}
          </div>
        }
      />
      <HubTabs />
      {suppliers.error ? (
        <ErrorState message={suppliers.error} />
      ) : (
        <SplitPane
          storageKey="master.suppliers"
          label="Supplier list width"
          defaultSize={260}
          min={200}
          max={480}
          activeKind={tr("Supplier")}
          active={!!selected}
          onClose={close}
          sheetTitle={selected?.name}
          selectionInUrl
        >
          <div className="space-y-2">
            <Input
              type="search"
              aria-label={tr("Search Suppliers")}
              placeholder={tr("Name, reference, NIU or email")}
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            <div className="space-y-1 rounded-lg border p-1 lg:max-h-[70vh] lg:overflow-auto">
              {suppliers.loading ? (
                <LoadingRow label="Loading suppliers…" />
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
                      <span className="truncate font-medium">{s.name}</span>
                      <Pill tone={STATUS_TONE[status] || "mute"}>
                        {enumLabel(status)}
                      </Pill>
                    </IndexRow>
                  );
                })
              )}
            </div>
            <Pagination
              page={suppliers.page}
              pageSize={REGISTER_PAGE_SIZE}
              total={suppliers.total}
              onPageChange={suppliers.setPage}
            />
          </div>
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
          onSaved={(saved) => {
            suppliers.reload();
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
