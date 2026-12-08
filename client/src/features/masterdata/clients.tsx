/**
 * Master data — clients.
 *
 * Split out of `features/masterdata/pages.tsx` (682 lines) in Phase 4, audit F7.
 */

import * as React from "react";
import { tr } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { FormButtons } from "@/components/ui/form-buttons";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { Checkbox } from "@/components/ui/checkbox";
import { Form, FormField, FormError } from "@/components/ui/form";
import { useZodForm } from "@/lib/use-zod-form";
import { useToast } from "@/components/ui/toast";
import { clientMaster } from "@shared";
import { ClientToldFields, type ToldPick } from "@/features/portal/account-manager";
import { PageHeader, DataList, type Column } from "@/components/data-list";
import { SmartCountryPicker } from "@/components/smart-country-picker";
import {
  CountryRegistrationFields,
  useCountryRegistrations,
  toRegistrationsPayload,
  type RegValues,
} from "./country-registration-fields";
import { DedupeHint } from "./dedupe-hint";
import { CLIENT_CLEARABLE, emptiedRegistrations } from "./clear-emptied";
import { withClears } from "@/lib/clear-on-edit";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { Pill } from "@/components/ui/pill";
import { useList } from "@/lib/use-resource";
import { money, num, enumLabel } from "@/lib/format";
import { EntityPicker } from "@/components/entity-picker";
import * as api from "@/lib/masterdata-api";
import { shell } from "./shared";
import { useCan } from "@/lib/route-access";

const STATUS_TONE: Record<string, "ok" | "mute" | "blue" | "orange" | "warn"> = {
  ACTIVE: "ok",
  PENDING_REVIEW: "blue",
  DRAFT: "mute",
  SUSPENDED: "orange",
  DEACTIVATED: "mute",
  ARCHIVED: "mute",
};

/* ══════════════════════════════ Clients ═════════════════════════ */

/**
 * The client master form — on `<Form>` + `clientMaster` from `@praxis/shared`.
 *
 * The counterpart to the journal entry: that one showed where domain rules do
 * NOT belong in a schema, this is the ordinary case where everything does. It is
 * also the highest-traffic write form in the product — every dossier, invoice
 * and receipt starts from a client record.
 *
 * WHAT THE HAND-ROLLED VERSION GOT WRONG. Its gate was `disabled={!name}`, so
 * everything except a missing name reached the server:
 *
 *   - `email` was `<Input type="email">` inside a `noValidate` form, which means
 *     the browser check never ran. "billing@" submitted, and came back a 422
 *     with a message the form had no field to attach it to.
 *   - `payment_terms_days` was `Number(terms)`, so "45.5" became 45.5 and the
 *     API's `z.number().int()` refused it — after the round trip.
 *   - Fourteen `useState` calls and a hand-built payload object, which is where
 *     `credit_limit: credit === "" ? undefined : Number(credit)` lived: the
 *     empty-string handling the schema now owns.
 *
 * All three now fail at the field, before the request, with the message the API
 * would have produced — because it is the API's schema.
 */
export function ClientForm({
  row,
  onClose,
  onSaved,
}: {
  row: (api.Client & Partial<api.PartyExtras>) | null;
  onClose: () => void;
  /** Handed the client the server returned, so a list can open the one just
   *  created (OUT-6) rather than leave the previous client on screen. */
  onSaved: (saved?: api.Client) => void;
}) {
  const isNew = row === null;
  const toast = useToast();

  // `update` rather than `create` when editing: it is the schema that allows a
  // partial name and carries `is_active`, which is exactly the difference.
  const form = useZodForm(isNew ? clientMaster.create : clientMaster.update, {
    defaultValues: {
      name: row?.name ?? "",
      legal_name: row?.legal_name ?? row?.name ?? "",
      trading_name: row?.trading_name ?? "",
      entity_id: row?.entity_id ?? "",
      email: row?.email ?? "",
      phone: row?.phone ?? "",
      country_code: row?.country_code ?? "CM",
      payment_terms_days:
        row?.payment_terms_days != null ? String(row.payment_terms_days) : "",
      credit_limit: row?.credit_limit != null ? String(row.credit_limit) : "",
      is_withholding_agent: row?.is_withholding_agent ?? false,
      ...(isNew ? {} : { is_active: row?.is_active ?? true }),
    },
  });

  // Country drives the dynamic registration IDs (§2.2). Registrations and the
  // primary contact/address are local state, merged into the payload on submit —
  // the service writes them as their own rows.

  /**
   * `name` is the ONE field `clientMaster` hard-requires, and this form has no
   * control for it — it collects the legal and trading names and derives `name`
   * from them on submit (§2.1, below). But `handleSubmit` runs the schema BEFORE
   * it calls `onSubmit`, so that derivation happened too late to matter: the
   * schema rejected the empty `name`, submit never ran, and — `name` having no
   * `<Field>` to render its message — the Save button silently did nothing.
   *
   * Deriving it here as well keeps the value the schema sees in step with the
   * one the payload is built from.
   */
  const legalName = form.watch("legal_name");
  const tradingName = form.watch("trading_name");
  React.useEffect(() => {
    const derived = (legalName || "").trim() || (tradingName || "").trim();
    form.setValue("name", derived, { shouldValidate: true });
  }, [legalName, tradingName, form]);

  const country = String(form.watch("country_code") ?? "");

  const reqs = useCountryRegistrations(country);
  const [regs, setRegs] = React.useState<RegValues>(() => ({
    NIU: row?.niu ?? "",
    RCCM: row?.rccm ?? "",
  }));
  // "No NIU" (OUT-4a): a declared absence, sent as `no_niu`. Only meaningful
  // where the country asks for an NIU at all.
  const [noNiu, setNoNiu] = React.useState<boolean>(() => !!row?.no_niu);
  const [contact, setContact] = React.useState({
    name: "",
    email: "",
    phone: "",
  });
  const [address, setAddress] = React.useState({
    line1: row?.address ?? "",
    city: row?.city ?? "",
  });
  // Who is told about the client, picked at creation (tenant review 29 Sep
  // 2026, D7); edited afterwards on the Client 360's account-manager card.
  const [told, setTold] = React.useState<ToldPick>({ manager: null, also: [] });

  return (
    <Modal
      open
      onClose={onClose}
      title={isNew ? "New Client" : "Edit Client"}
      description="Customer master record: country, registrations, contact and terms."
    >
      <Form
        form={form}
        className="space-y-4"
        onSubmit={async (values) => {
          const v = values as api.ClientInput & {
            legal_name?: string;
            trading_name?: string;
          };
          // Keep the legacy `name` column populated from the legal (or trading)
          // name for every FK/report that reads it (§2.1).
          const name =
            (v.legal_name || "").trim() ||
            (v.trading_name || "").trim() ||
            v.name;
          const primary_contact = contact.name.trim()
            ? {
                name: contact.name.trim(),
                email: contact.email.trim() || undefined,
                phone: contact.phone.trim() || undefined,
              }
            : undefined;
          const primary_address =
            address.line1.trim() || address.city.trim()
              ? {
                  line1: address.line1.trim() || undefined,
                  city: address.city.trim() || undefined,
                  country_code: country || undefined,
                }
              : undefined;
          const asksNiu = reqs.some((r) => r.kind === "NIU");
          const body: api.ClientInput = {
            ...v,
            name,
            registrations: toRegistrationsPayload(
              reqs,
              asksNiu && noNiu ? { ...regs, NIU: "" } : regs,
              country,
            ),
            ...(asksNiu ? { no_niu: noNiu } : {}),
            ...(isNew ? { primary_contact, primary_address } : {}),
            ...(isNew && told.manager?.account_user_id
              ? { relationship_manager_user_id: told.manager.account_user_id }
              : {}),
            ...(isNew && told.also.length
              ? { also_notify_user_ids: told.also.map((p) => p.account_user_id).filter((x): x is string => !!x) }
              : {}),
          };
          const saved = isNew
            ? await api.createClient(body)
            : // An emptied box is sent as null, or the PATCH would keep the
              // old value (see clear-emptied.ts).
              await api.updateClient(
                row!.client_id,
                withClears(body, row, [
                  ...CLIENT_CLEARABLE,
                  ...emptiedRegistrations(regs),
                ]),
              );
          toast.success(isNew ? "Client created" : "Client saved");
          onSaved(saved);
          onClose();
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          {/* 1 · Identity — country first, it drives the registration IDs. */}
          <FormField
            form={form}
            name="country_code"
            label={tr("Country")}
            required
            className="sm:col-span-2"
          >
            {(field) => (
              <SmartCountryPicker
                value={String(field.value ?? "")}
                onChange={field.onChange}
                allowEmpty={false}
              />
            )}
          </FormField>
          <FormField form={form} name="legal_name" label={tr("Legal Name")} required>
            {(field) => (
              <Input
                {...field}
                value={String(field.value ?? "")}
                placeholder="Acme SA"
              />
            )}
          </FormField>
          <FormField form={form} name="trading_name" label="Trading / DBA Name">
            {(field) => (
              <Input
                {...field}
                value={String(field.value ?? "")}
                placeholder="Acme"
              />
            )}
          </FormField>

          {/* 2 · Country-driven tax / legal IDs. */}
          <div className="sm:col-span-2 pt-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Tax &amp; legal registration
          </div>
          <CountryRegistrationFields
            country={country}
            values={regs}
            onChange={setRegs}
            noNiu={noNiu}
            onNoNiuChange={setNoNiu}
          />

          {/* Non-blocking duplicate detection (§5.1) — advisory, dismissible. */}
          <DedupeHint
            kind="client"
            legalName={String(form.watch("legal_name") ?? "")}
            name={String(form.watch("trading_name") ?? "")}
            email={contact.email || String(form.watch("email") ?? "")}
            excludeId={isNew ? undefined : row?.client_id}
            registrations={[
              { kind: "NIU", number: regs.NIU },
              { kind: "RCCM", number: regs.RCCM },
            ].filter((r) => r.number)}
          />

          <FormField
            form={form}
            name="entity_id"
            label={tr("Corporate Entity")}
            about="Which of our entities bills this client. Only active entities are offered for a new link; an existing link to a deactivated entity stays as history."
          >
            {(field) => (
              /*
               * PR-09: this was a `<Select>` over `ENTITY_LIST` (the whole
               * tenant's entities, capped at 200 by `page()`, filtered in the
               * browser) — entity 201 was unreachable, and the form fetched the
               * full list just to open. The picker searches server-side and
               * enforces the ACTIVE-only rule (Decision Q6).
               */
              <EntityPicker
                label={tr("Corporate entity")}
                value={field.value ? String(field.value) : null}
                onChange={(id) => field.onChange(id ?? "")}
                placeholder={tr("— none —")}
              />
            )}
          </FormField>

          {/* 3 · Primary contact + address (new-client only; edit adds more in the 360). */}
          {isNew && (
            <>
              <div className="sm:col-span-2 pt-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Primary contact &amp; address
              </div>
              <label className="space-y-1.5">
                <span className="block text-sm font-medium text-foreground">
                  Contact name
                </span>
                <Input
                  value={contact.name}
                  onChange={(e) =>
                    setContact({ ...contact, name: e.target.value })
                  }
                  placeholder="Awa Njoya"
                />
              </label>
              <label className="space-y-1.5">
                <span className="block text-sm font-medium text-foreground">
                  Contact email
                </span>
                <Input
                  type="email"
                  value={contact.email}
                  onChange={(e) =>
                    setContact({ ...contact, email: e.target.value })
                  }
                  placeholder="billing@client.cm"
                />
              </label>
              <label className="space-y-1.5">
                <span className="block text-sm font-medium text-foreground">
                  Address line
                </span>
                <Input
                  value={address.line1}
                  onChange={(e) =>
                    setAddress({ ...address, line1: e.target.value })
                  }
                  placeholder="Akwa"
                />
              </label>
              <label className="space-y-1.5">
                <span className="block text-sm font-medium text-foreground">
                  City
                </span>
                <Input
                  value={address.city}
                  onChange={(e) =>
                    setAddress({ ...address, city: e.target.value })
                  }
                  placeholder={tr("Douala")}
                />
              </label>
            </>
          )}

          {/* 3b · Who is told about this client (D7) — new-client only. */}
          {isNew && (
            <>
              <div className="sm:col-span-2 pt-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {tr("Who is told about this client")}
              </div>
              <div className="sm:col-span-2">
                <ClientToldFields value={told} onChange={setTold} />
              </div>
            </>
          )}

          {/* 4 · Finance terms. */}
          <div className="sm:col-span-2 pt-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Finance terms
          </div>
          <FormField
            form={form}
            name="payment_terms_days"
            label="Payment Terms (Days)"
          >
            {(field) => (
              <Input
                type="number"
                min="0"
                className="num text-right"
                placeholder="30"
                {...field}
                value={String(field.value ?? "")}
              />
            )}
          </FormField>
          <FormField form={form} name="credit_limit" label="Credit Limit (XAF)">
            {(field) => (
              <Input
                type="number"
                min="0"
                step="0.01"
                className="num text-right"
                {...field}
                value={String(field.value ?? "")}
              />
            )}
          </FormField>
          <FormField
            form={form}
            name="email"
            label="Billing Email"
            hint="Used to send invoices & receipts"
          >
            {(field) => (
              <Input
                type="email"
                placeholder="ap@client.cm"
                {...field}
                value={String(field.value ?? "")}
              />
            )}
          </FormField>
          {/* Review #26 — the COMPANY's phone, not a contact's. Required by
              the seeded tenant policy (13900); the server's enforceRequired
              answers 422 naming this field if it is skipped, so the asterisk
              here is the same rule said earlier. */}
          <FormField
            form={form}
            name="phone"
            label={tr("Phone")}
            required
            hint="The company's own number: contacts carry theirs separately"
          >
            {(field) => (
              <Input
                type="tel"
                placeholder="+237 6 99 00 00 00"
                {...field}
                value={String(field.value ?? "")}
              />
            )}
          </FormField>
          <FormField
            form={form}
            name="is_withholding_agent"
            label="Withholding Agent"
          >
            {(field) => (
              <Checkbox
                checked={!!field.value}
                onCheckedChange={field.onChange}
                label={<span className="sr-only">Withholding agent</span>}
              />
            )}
          </FormField>
          {!isNew && (
            <FormField form={form} name="is_active" label={tr("Active")}>
              {(field) => (
                <Checkbox
                  checked={field.value !== false}
                  onCheckedChange={field.onChange}
                  label={<span className="sr-only">{tr("Active")}</span>}
                />
              )}
            </FormField>
          )}
        </div>
        <FormError form={form} />
        {/*
          `disabled` is now only "already submitting". The old `!name` gate was
          the form's entire opinion about validity; the schema has the rest, and
          it reports at the field rather than by greying out Save with no
          explanation of what is missing.
        */}
        <FormButtons
          busy={form.formState.isSubmitting}
          disabled={form.formState.isSubmitting}
          onCancel={onClose}
          saveLabel={isNew ? "Create client" : "Save changes"}
        />
      </Form>
    </Modal>
  );
}

export function ClientsPage() {
  const can = useCan("MOD-03");
  const { rows, error, loading, reload } = useList<api.Client>("/clients");
  const [editing, setEditing] = React.useState<api.Client | "new" | null>(null);
  const clients = rows || [];
  const totalCredit = clients.reduce(
    (s, c) => s + (Number(c.credit_limit) || 0),
    0,
  );

  const columns: Column<api.Client>[] = [
    {
      key: "name",
      label: "Client",
      render: (r) => (
        <span className="font-medium text-foreground">{r.name}</span>
      ),
    },
    { key: "niu", label: "NIU" },
    {
      key: "address",
      label: "Registered Address",
      render: (r) => {
        const parts = [r.address, r.city].filter(Boolean).join(", ");
        return parts || <span className="text-muted-foreground">—</span>;
      },
    },
    {
      key: "payment_terms_days",
      label: "Terms",
      render: (r) =>
        r.payment_terms_days != null ? `${r.payment_terms_days} d` : "—",
    },
    {
      key: "credit_limit",
      label: "Credit Limit",
      className: "num text-right",
      render: (r) => money(r.credit_limit),
    },
    {
      key: "is_withholding_agent",
      label: "WHT",
      render: (r) =>
        r.is_withholding_agent ? (
          <Pill tone="blue">{tr("Agent")}</Pill>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
    },
    {
      key: "registration_status",
      label: "Status",
      render: (r) => {
        // Prefer the lifecycle ladder (DRAFT/PENDING_REVIEW/ACTIVE/…) over the
        // legacy boolean when available (bug #10). `is_active` alone cannot
        // tell a DRAFT from an ACTIVE record — both read true before the
        // trg_client_sync_active migration lands.
        const status = r.registration_status || (r.is_active ? "ACTIVE" : "DEACTIVATED");
        return (
          <Pill tone={STATUS_TONE[status] || "mute"}>
            {enumLabel(status)}
          </Pill>
        );
      },
    },
  ];

  return (
    <section className={shell}>
      <PageHeader
        title={tr("Clients")}
        description="Customer master: terms, credit and withholding status."
        action={can("create") && <Button onClick={() => setEditing("new")}>{tr("New client")}</Button>}
      />
      <KpiRow>
        <KpiTile label={tr("Clients")} value={num(clients.length)} />
        <KpiTile
          label={tr("Active")}
          value={num(clients.filter((c) => (c.registration_status || (c.is_active ? "ACTIVE" : "DEACTIVATED")) === "ACTIVE").length)}
        />
        <KpiTile
          label="WHT agents"
          value={num(clients.filter((c) => c.is_withholding_agent).length)}
        />
        <KpiTile label="Total credit" value={money(totalCredit)} />
      </KpiRow>
      <DataList
        columns={columns}
        rows={rows}
        error={error}
        loading={loading}
        rowKey={(r) => r.client_id}
        onRowClick={can("edit") ? (r) => setEditing(r) : undefined}
        empty={{
          title: "No clients yet",
          hint: "Add your first customer to start quoting and invoicing.",
        }}
      />
      {editing !== null && (
        <ClientForm
          row={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => reload()}
        />
      )}
    </section>
  );
}

/* ══════════════════════════════ Suppliers ═══════════════════════ */
