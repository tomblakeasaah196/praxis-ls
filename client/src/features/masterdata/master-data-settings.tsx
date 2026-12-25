/**
 * Master Data settings (spec §5.3, §6) — the gear behind the Clients and
 * Suppliers headers. Per-tenant configuration of:
 *   - which fields the New form REQUIRES and which are required to ACTIVATE
 *     (party_field_config). Required is offered only for a field the form has
 *     (owner decision D6); the Visible column is gone, nothing read it (ST-02),
 *   - the CLIENT and SUPPLIER category registries, and
 *   - the KYC document-type registry,
 * with the inline "+ Add" pattern for categories and document types (§6.1).
 *
 * A panel rather than a separate route, so it opens over the list a manager is
 * already on; the same component serves the "Settings → Master Data" entry.
 */
import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import { Modal, Select } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { SectionTabs } from "@/components/ui/section-tabs";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Pill } from "@/components/ui/pill";
import { EmptyState, ErrorState, LoadingRow } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { useResource, errMsg } from "@/lib/use-resource";
import * as api from "@/lib/masterdata-api";
import { clientCategoryName, documentTypeName, supplierCategoryName } from "@/lib/names";
import { useCan, useCanUseModule } from "@/lib/route-access";
import { useConfirm } from "@/components/ui/use-confirm";
import { partyConfig } from "@shared";
import { ClientPortalSettings } from "@/features/portal/client-portal-settings";

type Side = "CLIENT" | "SUPPLIER";
const SECTIONS = ["Required Fields", "Categories", "Document Types", "Client Portal"] as const;
/** The register each side is configured under (ST-01): its own grant, never the other's. */
const SIDE_MODULE: Record<Side, string> = { CLIENT: "MOD-03", SUPPLIER: "MOD-04" };
const SIDE_LABEL: Record<Side, string> = { CLIENT: "Clients", SUPPLIER: "Suppliers" };
const GROUP_LABEL: Record<string, string> = {
  IDENTITY: "Identity",
  CONTACT: "Contact",
  ADDRESS: "Address",
  BANK: "Bank",
  ACCOUNTING: "Accounting",
  COMPLIANCE: "Compliance",
  OTHER: "Other",
};
const APPLIES_LABEL: Record<string, string> = { BOTH: "Both", CLIENT: "Clients", SUPPLIER: "Suppliers" };
type Section = (typeof SECTIONS)[number];

/* ── Field-requirement config ──────────────────────────────────────────────── */

function FieldConfigEditor({ side }: { side: Side }) {
  const toast = useToast();
  const cfg = useResource(() => api.getMasterConfig(side), [side]);
  // PUT /master-config/:side follows the side being configured: the client master
  // (MOD-03) or the supplier master (MOD-04), action `edit` (master_config.routes.js).
  const canEdit = useCan(side === "SUPPLIER" ? "MOD-04" : "MOD-03")("edit");
  const [rows, setRows] = React.useState<api.FieldConfigRow[]>([]);
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => {
    if (cfg.data) setRows(cfg.data.fields);
  }, [cfg.data]);

  const set = (key: string, patch: Partial<api.FieldConfigRow>) =>
    setRows((rs) =>
      rs.map((r) => (r.field_key === key ? { ...r, ...patch } : r)),
    );

  async function save() {
    setBusy(true);
    try {
      await api.putMasterConfig(side, rows);
      toast.success(tr("Field configuration saved"));
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  if (cfg.loading) return <LoadingRow label={tr("Loading configuration…")} />;
  if (cfg.error) return <ErrorState message={cfg.error} />;

  const groups = cfg.data?.groups ?? [];
  return (
    <div className="space-y-4">
      {groups.map((g) => {
        const inGroup = rows.filter((r) => (r.field_group || "OTHER") === g);
        if (inGroup.length === 0) return null;
        return (
          <div key={g} className="overflow-x-auto rounded-lg border">
            <div className="border-b bg-muted/50 px-3 py-1.5 text-xs font-semibold text-muted-foreground">
              {tr(GROUP_LABEL[g] || g)}
            </div>
            <table className="w-full text-sm">
              <tbody className="divide-y divide-border">
                {inGroup.map((r) => (
                  <tr key={r.field_key}>
                    <td className="px-3 py-1.5 text-foreground">
                      {tr(partyConfig.labelFor(r.field_key, r.label_override))}
                    </td>
                    <td className="w-24 px-3 py-1.5">
                      {/* D6: Required (to create) only for a field the New
                          form has a box for; the rest are added on the 360
                          and can still be required to activate. */}
                      {partyConfig.isFormField(side, r.field_key) ? (
                        <Checkbox
                          checked={r.is_required}
                          disabled={r.field_key === "name" || !canEdit}
                          onCheckedChange={(v) =>
                            set(r.field_key, { is_required: !!v })
                          }
                          label={<span className="text-xs">{tr("Required")}</span>}
                        />
                      ) : null}
                    </td>
                    <td className="w-32 px-3 py-1.5">
                      {/* 14030 — the ACTIVATION half of the policy. It is
                          deliberately a third column rather than a replacement
                          for `Required`: "we want this on file" and "the party
                          cannot go live without it" are different questions,
                          and answering both with `Required` is what had a Bank
                          RIB gating every fresh client. */}
                      <Checkbox
                        checked={r.required_for_activation}
                        disabled={!canEdit}
                        onCheckedChange={(v) =>
                          set(r.field_key, { required_for_activation: !!v })
                        }
                        label={
                          <span className="text-xs">{tr("Required to Activate")}</span>
                        }
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      })}
      {canEdit && (
        <div className="flex justify-end">
          <Button loading={busy} onClick={save}>
            {tr("Save Configuration")}
          </Button>
        </div>
      )}
    </div>
  );
}

/* ── Registry manager (categories + document types) ────────────────────────── */

type RegItem = {
  id: string;
  code: string;
  name: string;
  is_system?: boolean;
  is_active?: boolean;
  extra?: React.ReactNode;
  /** 14030 — document-type rows only (categories never gate activation). */
  required_for_activation?: boolean;
};

function RegistryManager({
  title,
  module,
  nameOf,
  load,
  create,
  deactivate,
  addFields,
  update,
  activation,
}: {
  title: string;
  /** The module the registry's routes are guarded with: add is `create`, the rest are `edit`. */
  module: string;
  /** Says a name Praxis ships in the reader's language (lib/names.ts). */
  nameOf: (name: string) => string;
  load: () => Promise<RegItem[]>;
  create: (body: Record<string, string>) => Promise<unknown>;
  deactivate: (id: string, active: boolean) => Promise<unknown>;
  addFields?: { key: string; label: string; options?: string[] }[];
  /** Inline row edit (document types only): flips the activation requirement. */
  update?: (
    id: string,
    body: { required_for_activation?: boolean },
  ) => Promise<unknown>;
  /** Show the "Required to activate" column (document types only). */
  activation?: boolean;
}) {
  const toast = useToast();
  const [confirm, confirmDialog] = useConfirm();
  const can = useCan(module);
  const mayCreate = can("create");
  const mayEdit = can("edit");
  const list = useResource(load, []);
  const items = (list.data || []).map((it) => ({ ...it, name: nameOf(it.name) }));
  const [adding, setAdding] = React.useState(false);
  const [form, setForm] = React.useState<Record<string, string>>({});
  const [busy, setBusy] = React.useState(false);

  async function submit() {
    if (!form.code || !form.name) {
      toast.error(tr("Code and name are required."));
      return;
    }
    setBusy(true);
    try {
      await create(form);
      toast.success(tv("{{name}} added", { name: form.name }));
      setForm({});
      setAdding(false);
      list.reload();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  }
  async function toggle(it: RegItem) {
    const active = it.is_active ?? true;
    // ST-02: switching one off hides it from every picker, so it is asked first.
    if (
      active &&
      !(await confirm({
        title: tv("Deactivate {{name}}?", { name: it.name }),
        body: tr("It is no longer offered for new records. Records that already use it keep it."),
        confirmLabel: tr("Deactivate"),
        destructive: true,
      }))
    )
      return;
    try {
      await deactivate(it.id, !active);
      toast.success(active ? tv("{{name}} deactivated", { name: it.name }) : tv("{{name}} activated", { name: it.name }));
      list.reload();
    } catch (e) {
      toast.error(errMsg(e));
    }
  }

  async function toggleActivation(it: RegItem) {
    if (!update) return;
    try {
      await update(it.id, { required_for_activation: !it.required_for_activation });
      toast.success(
        !it.required_for_activation
          ? tv("{{name}} is now required to activate", { name: it.name })
          : tv("{{name}} no longer blocks activation", { name: it.name }),
      );
      list.reload();
    } catch (e) {
      toast.error(errMsg(e));
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h4 className="text-sm font-semibold text-foreground">{title}</h4>
        {mayCreate && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => setAdding((a) => !a)}
          >
            {tr("Add New")}
          </Button>
        )}
      </div>
      {mayCreate && adding && (
        <div className="rounded-lg border bg-card p-3">
          <div className="grid gap-2 sm:grid-cols-2">
            <Input
              placeholder={tr("CODE")}
              value={form.code || ""}
              onChange={(e) =>
                setForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))
              }
            />
            <Input
              placeholder={tr("Display name")}
              value={form.name || ""}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
            />
            {(addFields || []).map((af) =>
              af.options ? (
                <Select
                  key={af.key}
                  value={form[af.key] || ""}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, [af.key]: e.target.value }))
                  }
                >
                  <option value="">{af.label}…</option>
                  {af.options.map((o) => (
                    <option key={o} value={o}>
                      {tr(APPLIES_LABEL[o] || o)}
                    </option>
                  ))}
                </Select>
              ) : (
                <Input
                  key={af.key}
                  placeholder={af.label}
                  value={form[af.key] || ""}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, [af.key]: e.target.value }))
                  }
                />
              ),
            )}
          </div>
          <div className="mt-2 flex justify-end gap-2">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setAdding(false);
                setForm({});
              }}
            >
              {tr("Cancel")}
            </Button>
            <Button size="sm" loading={busy} onClick={submit}>
              {tr("Add")}
            </Button>
          </div>
        </div>
      )}
      {list.loading ? (
        <LoadingRow label={tr("Loading…")} />
      ) : list.error ? (
        <ErrorState message={list.error} />
      ) : items.length === 0 ? (
        <EmptyState
          title={tr("Nothing yet")}
          hint={mayCreate ? tr("Add your first item.") : undefined}
        />
      ) : (
        /* overflow-x-auto, not overflow-hidden: the last column (Deactivate)
           used to be clipped unreachable on narrow modals. min-w keeps the
           columns readable and lets narrow windows scroll instead of squash. */
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full min-w-[560px] text-sm">
            <tbody className="divide-y divide-border">
              {items.map((it) => (
                <tr key={it.id}>
                  <td className="px-3 py-1.5 font-medium text-foreground">
                    {it.code}
                  </td>
                  <td className="px-3 py-1.5 text-muted-foreground">
                    {it.name}
                  </td>
                  <td className="px-3 py-1.5">
                    {it.extra}
                    {it.is_system && <Pill tone="mute">{tr("System")}</Pill>}
                  </td>
                  {activation && (
                    <td className="w-40 px-3 py-1.5">
                      <Checkbox
                        checked={it.required_for_activation === true}
                        disabled={!mayEdit}
                        onCheckedChange={() => toggleActivation(it)}
                        label={
                          <span className="text-xs">
                            {tr("Required to Activate")}
                          </span>
                        }
                      />
                    </td>
                  )}
                  {mayEdit && (
                    <td className="whitespace-nowrap px-3 py-1.5 text-right">
                      <button
                        type="button"
                        onClick={() => void toggle(it)}
                        className="text-sm text-primary-ink underline"
                      >
                        {(it.is_active ?? true) ? tr("Deactivate") : tr("Activate")}
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {confirmDialog}
    </div>
  );
}

/* ── The settings panel ────────────────────────────────────────────────────── */

export function MasterDataSettings({
  open,
  onClose,
  initialSide = "CLIENT",
}: {
  open: boolean;
  onClose: () => void;
  initialSide?: Side;
}) {
  // ST-01: each side is offered by its own grant, so a Clients-only role is
  // never shown a Suppliers side that answers 403.
  const canClients = useCanUseModule("MOD-03");
  const canSuppliers = useCanUseModule("MOD-04");
  const sides = (["CLIENT", "SUPPLIER"] as Side[]).filter((x) => (x === "CLIENT" ? canClients : canSuppliers));
  const [picked, setSide] = React.useState<Side>(initialSide);
  const side: Side = sides.includes(picked) ? picked : sides[0] ?? initialSide;
  const [section, setSection] = React.useState<Section>("Required Fields");
  // The client portal's settings for every client (who a new invite sees, the
  // onboarding checklist) — Clients side only, and only for the people who
  // run the client portal (MOD-29).
  const canClientPortal = useCanUseModule("MOD-29");
  const sections = SECTIONS.filter((x) => x !== "Client Portal" || (side === "CLIENT" && canClientPortal));
  const shown: Section = sections.includes(section) ? section : "Required Fields";
  if (!open) return null;

  return (
    <Modal
      open
      onClose={onClose}
      title={tr("Master Data Settings")}
      description={tr("Settings for every client or supplier: required fields, categories, KYC document types and the client portal.")}
      // `xl` so the registry tables get real width on desktop; on narrow
      // windows the tables fall back to horizontal scroll (see wrappers below).
      size="xl"
    >
      {sides.length > 1 && (
        <div className="mb-4 flex items-center gap-2">
          {sides.map((s) => (
            <Button
              key={s}
              size="sm"
              icon={null}
              variant={side === s ? "default" : "outline"}
              aria-pressed={side === s}
              onClick={() => setSide(s)}
            >
              {tr(SIDE_LABEL[s])}
            </Button>
          ))}
        </div>
      )}
      <SectionTabs
        label={tr("Master Data Sections")}
        value={shown}
        onChange={setSection}
        className="mb-4"
        tabs={sections.map((s) => ({ value: s, label: tr(s) }))}
      />

      <div className="max-h-[60vh] overflow-auto pr-1">
        {shown === "Required Fields" && <FieldConfigEditor side={side} />}
        {shown === "Categories" &&
          (side === "CLIENT" ? (
            <RegistryManager
              title={tr("Client Categories")}
              module="MOD-03"
              nameOf={clientCategoryName}
              load={async () =>
                (await api.listClientTypes()).map((t) => ({
                  id: t.client_type_id,
                  code: t.code,
                  name: t.name,
                  is_system: t.is_system,
                  is_active: t.is_active,
                }))
              }
              create={(b) =>
                api.createClientType({ code: b.code, name: b.name })
              }
              deactivate={(id, active) =>
                api.updateClientType(id, { is_active: active })
              }
            />
          ) : (
            <RegistryManager
              title={tr("Supplier Categories")}
              module="MOD-04"
              nameOf={supplierCategoryName}
              load={async () =>
                (await api.listSupplierTypes()).map((t) => ({
                  id: t.supplier_type_id,
                  code: t.code,
                  name: t.name,
                  is_system: t.is_system,
                  is_active: t.is_active,
                }))
              }
              create={(b) =>
                api.createSupplierType({ code: b.code, name: b.name })
              }
              deactivate={(id, active) =>
                api.updateSupplierType(id, { is_active: active })
              }
            />
          ))}
        {shown === "Client Portal" && <ClientPortalSettings />}
        {shown === "Document Types" && (
          <RegistryManager
            key={side}
            title={tr("KYC Document Types")}
            // ST-01: the side's own grant. A type for both sides is listed on each.
            module={SIDE_MODULE[side]}
            nameOf={documentTypeName}
            activation
            load={async () =>
              (await api.listDocumentTypes())
                .filter((t) => t.applies_to === "BOTH" || t.applies_to === side)
                .map((t) => ({
                id: t.document_type_id,
                code: t.code,
                name: t.name,
                is_system: t.is_system,
                is_active: t.is_active,
                required_for_activation: t.required_for_activation,
                extra: <Pill tone="mute">{tr(APPLIES_LABEL[t.applies_to] || t.applies_to)}</Pill>,
              }))
            }
            create={(b) =>
              api.createDocumentType({
                code: b.code,
                name: b.name,
                applies_to: b.applies_to || side,
              })
            }
            update={(id, body) => api.updateDocumentType(id, body)}
            deactivate={(id, active) =>
              api.updateDocumentType(id, { is_active: active })
            }
            addFields={[
              {
                key: "applies_to",
                label: tr("Applies To"),
                options: [side, "BOTH"],
              },
            ]}
          />
        )}
      </div>
    </Modal>
  );
}
