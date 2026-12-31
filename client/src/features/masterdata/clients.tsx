/**
 * New Client and Edit Client.
 *
 * The register itself is `client-360.tsx`. The list page that lived here was
 * imported only by tests and is gone (parties audit X-04, 14/12/2026).
 *
 * WHAT THE PARTIES AUDIT CHANGED (14/12/2026):
 *
 *  - F-01: an empty form says so at Legal Name, NIU, RCCM and Phone, not "Client
 *    name is required. That isn't a field on this screen". `name` is derived
 *    from the legal name, so its rule is said there (`errorAliases`), and the
 *    company's own required fields are checked at each box before submit.
 *  - F-03: no Active tick. It bypassed Activate and, in LIVE, the approval.
 *    Status changes belong to the 360's Activate and Deactivate.
 *  - F-04: Edit sends only what changed, and a change that waits on the
 *    Clients approval chain says "Sent for approval", not "Client saved".
 *  - D6: Category, Industry, Website and Currency.
 *  - F-07, F-09, F-10: the reader's language for the registration labels, the
 *    company's currency on Credit Limit, Title Case labels, Contact Phone, and
 *    guidance behind the ⓘ.
 */

import * as React from "react";
import { tr, tv, trc } from "@/lib/i18n";
import { FormButtons } from "@/components/ui/form-buttons";
import { Input } from "@/components/ui/input";
import { Modal, Field, Select } from "@/components/ui/modal";
import { Checkbox } from "@/components/ui/checkbox";
import { Form, FormField, FormError } from "@/components/ui/form";
import { useZodForm } from "@/lib/use-zod-form";
import { useToast } from "@/components/ui/toast";
import { clientMaster } from "@shared";
import { ClientToldFields, type ToldPick } from "@/features/portal/account-manager";
import { SmartCountryPicker } from "@/components/smart-country-picker";
import { CurrencySelect } from "@/components/currency-select";
import {
  CountryRegistrationFields,
  useCountryRegistrations,
  toRegistrationsPayload,
  type RegValues,
} from "./country-registration-fields";
import { DedupeHint } from "./dedupe-hint";
import { CLIENT_CLEARABLE, emptiedRegistrations } from "./clear-emptied";
import { languageName } from "@/lib/site-languages";
import { editPatch } from "@/lib/clear-on-edit";
import { useResource } from "@/lib/use-resource";
import { useRevealInvalid } from "@/lib/use-reveal-invalid";
import { useBaseCurrency } from "@/lib/use-base-currency";
import { EntityPicker } from "@/components/entity-picker";
import * as api from "@/lib/masterdata-api";
import { clientCategoryName } from "@/lib/names";
import { useRequiredFields, requiredMessage, missingRequired } from "./required-fields";
import { contactErrors } from "./contact-errors";
import { sentForApproval } from "./pending-changes";
import { FormSection } from "./form-section";

/**
 * The client master form, on `<Form>` + `clientMaster` from `@praxis/shared`,
 * so a malformed email or a fractional payment term fails at its field with
 * the API's own message, before the request.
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
  onSaved: (saved?: api.Client) => void | Promise<void>;
}) {
  const isNew = row === null;
  const toast = useToast();
  const baseCurrency = useBaseCurrency();
  const required = useRequiredFields("CLIENT");
  const req = (key: string) => isNew && required.has(key);
  const categories = useResource(() => api.listClientTypes(), []);

  // What the form starts from. On Edit it is also the "before" the PATCH is
  // compared with, so only what changed is sent (F-04).
  const initial = React.useMemo(
    () => ({
      name: row?.name ?? "",
      legal_name: row?.legal_name ?? row?.name ?? "",
      trading_name: row?.trading_name ?? "",
      client_type_id: row?.client_type_id ?? "",
      industry: row?.industry ?? "",
      website: row?.website ?? "",
      entity_id: row?.entity_id ?? "",
      email: row?.email ?? "",
      phone: row?.phone ?? "",
      country_code: row?.country_code ?? "CM",
      default_currency: row?.default_currency ?? "",
      payment_terms_days:
        row?.payment_terms_days != null ? String(row.payment_terms_days) : "",
      credit_limit: row?.credit_limit != null ? String(row.credit_limit) : "",
      is_withholding_agent: row?.is_withholding_agent ?? false,
      preferred_language: (row?.preferred_language ?? "") as "" | "en" | "fr",
    }),
    [row],
  );
  // `update` when editing: the schema that allows a partial name.
  const form = useZodForm(isNew ? clientMaster.create : clientMaster.update, {
    defaultValues: initial,
  });
  const { formRef, reveal } = useRevealInvalid<HTMLFormElement>();

  /**
   * `name` is the ONE field `clientMaster` hard-requires, and the form derives
   * it from the legal (or trading) name. Deriving it as they are typed keeps
   * the value the schema checks in step with the one the payload sends.
   */
  const legalName = form.watch("legal_name");
  const tradingName = form.watch("trading_name");
  React.useEffect(() => {
    const derived = (legalName || "").trim() || (tradingName || "").trim();
    form.setValue("name", derived, { shouldValidate: form.formState.isSubmitted });
  }, [legalName, tradingName, form]);

  const country = String(form.watch("country_code") ?? "");
  const reqs = useCountryRegistrations(country);
  const asksNiu = reqs.some((r) => r.kind === "NIU");
  const initialRegs = React.useMemo<RegValues>(
    () => ({ NIU: row?.niu ?? "", RCCM: row?.rccm ?? "" }),
    [row],
  );
  const [regs, setRegs] = React.useState<RegValues>(initialRegs);
  // "No NIU" (OUT-4a): a declared absence, sent as `no_niu`.
  const [noNiu, setNoNiu] = React.useState<boolean>(() => !!row?.no_niu);
  const [contact, setContact] = React.useState({ name: "", email: "", phone: "" });
  const [address, setAddress] = React.useState({
    line1: row?.address ?? "",
    city: row?.city ?? "",
  });
  // Who is told about the client (tenant review 29 Sep 2026, D7), picked at
  // creation; edited afterwards on the Client 360's account-manager card.
  const [told, setTold] = React.useState<ToldPick>({ manager: null, also: [] });
  /** Messages for the boxes that are not schema fields (F-01). */
  const [local, setLocal] = React.useState<Record<string, string>>({});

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
          country_code: country || undefined,
        }
      : undefined;
  const registrations = () =>
    toRegistrationsPayload(reqs, asksNiu && noNiu ? { ...regs, NIU: "" } : regs, country);

  /**
   * The company's required fields (Settings · Required Fields), and a contact
   * the server would refuse, said at each box. New only: the server asks them
   * only when a client is created.
   * Returns false when something is missing.
   */
  function checkRequired(): boolean {
    if (!isNew) return true;
    const v = form.getValues() as Record<string, unknown>;
    const missing = missingRequired("CLIENT", required, {
      ...v,
      no_niu: asksNiu && noNiu,
      registrations: registrations(),
      primary_contact: primaryContact(),
      primary_address: primaryAddress(),
      relationship_manager_user_id: told.manager?.account_user_id || undefined,
    });
    const next: Record<string, string> = {};
    for (const key of missing) {
      if (key === "name") continue; // said at Legal Name through the alias
      if (key in v) {
        form.setError(key as "phone", { type: "required", message: requiredMessage(key) });
      } else {
        next[key] = requiredMessage(key);
      }
    }
    const { name: noName, email, phone } = contactErrors(contact);
    if (noName) next["contacts.billing"] = noName;
    if (email) next.contact_email = email;
    if (phone) next.contact_phone = phone;
    setLocal(next);
    return missing.length === 0 && !noName && !email && !phone;
  }

  const requiredKinds = ["NIU", "RCCM"].filter((k) => req(k.toLowerCase()));

  return (
    <Modal
      open
      onClose={onClose}
      title={isNew ? tr("New Client") : tr("Edit Client")}
      description={tr("Customer master record: country, registrations, contact and terms.")}
    >
      <Form
        form={form}
        formRef={formRef}
        className="space-y-4"
        errorAliases={{ name: { to: "legal_name", message: requiredMessage("legal_name") } }}
        onInvalid={() => {
          checkRequired();
          reveal();
        }}
        onSubmit={async (values) => {
          if (!checkRequired()) return reveal();
          const v = values as api.ClientInput & { legal_name?: string; trading_name?: string };
          // The legacy `name` column follows the legal (or trading) name, for
          // every FK and report that reads it (§2.1).
          const name = (v.legal_name || "").trim() || (v.trading_name || "").trim() || v.name;
          const body: Record<string, unknown> = {
            ...v,
            name,
            ...(asksNiu ? { no_niu: noNiu } : {}),
          };
          let saved: api.Client;
          if (isNew) {
            saved = await api.createClient({
              ...(body as api.ClientInput),
              registrations: registrations(),
              primary_contact: primaryContact(),
              primary_address: primaryAddress(),
              ...(told.manager?.account_user_id
                ? { relationship_manager_user_id: told.manager.account_user_id }
                : {}),
              ...(told.also.length
                ? {
                    also_notify_user_ids: told.also
                      .map((p) => p.account_user_id)
                      .filter((x): x is string => !!x),
                  }
                : {}),
            });
          } else {
            // Only what changed (F-04); an emptied box is sent as null. What
            // changed is read on the RAW values, as typed, against what the
            // form opened with: the parsed ones differ in shape ("" is parsed
            // to 0 for an amount), and would send an untouched credit limit.
            const raw = form.getValues() as Record<string, unknown>;
            const changed = editPatch(
              { ...raw, name, ...(asksNiu ? { no_niu: noNiu } : {}) },
              // The box opens on the display name when no legal name is stored, so the
              // "before" is what is STORED: otherwise the name it shows is never sent,
              // and "Legal name not set" cannot be cleared from this form (filming
              // 15/12/2026).
              { ...initial, legal_name: row?.legal_name ?? "", no_niu: !!row?.no_niu },
              CLIENT_CLEARABLE,
            );
            const patch: Record<string, unknown> = Object.fromEntries(
              Object.entries(changed).map(([k, v]) => [k, v === null ? null : body[k]]),
            );
            const regsChanged = ["NIU", "RCCM"].some(
              (k) => (regs[k] ?? "").trim() !== (initialRegs[k] ?? "").trim(),
            );
            if (regsChanged) {
              patch.registrations = registrations();
              for (const key of emptiedRegistrations(regs)) {
                if ((initialRegs[key.toUpperCase()] ?? "").trim()) patch[key] = null;
              }
            }
            if (Object.keys(patch).length === 0) {
              onClose();
              return;
            }
            saved = await api.updateClient(row!.client_id, patch as Partial<api.ClientInput>);
          }
          // The page shows the new name first, then the message says it is
          // saved (PPL-08).
          await onSaved(saved);
          toast.success(isNew ? tr("Client created") : sentForApproval(saved) ? tr("Sent for approval") : tr("Client saved"));
          onClose();
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          {/* Identity: country first, it decides the registration IDs. */}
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
              // @french:keep a sample name
              <Input {...field} value={String(field.value ?? "")} placeholder="Acme SA" />
            )}
          </FormField>
          <FormField form={form} name="trading_name" label={tr("Trading Name")} required={req("trading_name")}>
            {(field) => (
              // @french:keep a sample name
              <Input {...field} value={String(field.value ?? "")} placeholder="Acme" />
            )}
          </FormField>
          <FormField form={form} name="client_type_id" label={tr("Category")} required={req("client_type_id")}>
            {(field) => (
              <Select {...field} value={String(field.value ?? "")}>
                <option value="">{trc("None", "feminine")}</option>
                {(categories.data || [])
                  .filter((c) => c.is_active !== false || c.client_type_id === field.value)
                  .map((c) => (
                    <option key={c.client_type_id} value={c.client_type_id}>
                      {clientCategoryName(c.name)}
                    </option>
                  ))}
              </Select>
            )}
          </FormField>
          <FormField form={form} name="industry" label={tr("Industry")} required={req("industry")}>
            {(field) => (
              <Input {...field} value={String(field.value ?? "")} placeholder={tr("Logistics")} />
            )}
          </FormField>
          <FormField form={form} name="website" label={tr("Website")} required={req("website")}>
            {(field) => (
              <Input
                {...field}
                type="url"
                value={String(field.value ?? "")}
                placeholder="https://acme.cm"
              />
            )}
          </FormField>
          <FormField
            form={form}
            name="preferred_language"
            label={tr("Language")}
            about={tr("Papers, signing links and emails to this client are in this language. A contact can have another one. Nothing chosen means English.")}
          >
            {(field) => (
              <Select {...field} value={String(field.value ?? "")}>
                <option value="">{tr("Not Chosen (English)")}</option>
                {(["en", "fr"] as const).map((l) => (
                  <option key={l} value={l}>
                    {languageName(l)}
                  </option>
                ))}
              </Select>
            )}
          </FormField>

          {/* Country-driven tax and legal IDs. */}
          <FormSection>{tr("Tax and Legal Registration")}</FormSection>
          <CountryRegistrationFields
            country={country}
            values={regs}
            onChange={(next) => {
              setRegs(next);
              setLocal((l) => ({ ...l, niu: "", rccm: "" }));
            }}
            noNiu={noNiu}
            onNoNiuChange={setNoNiu}
            errors={{ NIU: local.niu, RCCM: local.rccm }}
            requiredKinds={isNew ? requiredKinds : undefined}
          />

          {/* Non-blocking duplicate detection (§5.1): advisory, dismissible. */}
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
            about={tr("Which of our entities bills this client. Only active entities are offered for a new link; an existing link to a deactivated entity stays as history.")}
          >
            {(field) => (
              // PR-09: a server-searched picker, ACTIVE entities only (Q6).
              <EntityPicker
                label={tr("Corporate Entity")}
                value={field.value ? String(field.value) : null}
                onChange={(id) => field.onChange(id ?? "")}
                placeholder={trc("None", "feminine")}
              />
            )}
          </FormField>

          {/* Primary contact and address: New only; the 360 adds more. */}
          {isNew && (
            <>
              <FormSection>{tr("Primary Contact and Address")}</FormSection>
              <Field
                label={tr("Contact Name")}
                htmlFor="client-contact-name"
                required={req("contacts.billing")}
                error={local["contacts.billing"]}
              >
                <Input
                  autoComplete="on"
                  name="contact_name"
                  id="client-contact-name"
                  value={contact.name}
                  onChange={(e) => setContact({ ...contact, name: e.target.value })}
                  placeholder="Awa Njoya" // @french:keep a sample name
                />
              </Field>
              <Field label={tr("Contact Email")} htmlFor="client-contact-email" error={local.contact_email}>
                <Input
                  id="client-contact-email"
                  type="email"
                  value={contact.email}
                  onChange={(e) => setContact({ ...contact, email: e.target.value })}
                  placeholder={tr("billing@client.cm")}
                />
              </Field>
              <Field label={tr("Contact Phone")} htmlFor="client-contact-phone" error={local.contact_phone}>
                <Input
                  id="client-contact-phone"
                  type="tel"
                  value={contact.phone}
                  onChange={(e) => setContact({ ...contact, phone: e.target.value })}
                  placeholder="+237 6 99 00 00 00"
                />
              </Field>
              <Field
                label={tr("Address Line")}
                htmlFor="client-address-line"
                required={req("addresses.registered")}
                error={local["addresses.registered"]}
              >
                <Input
                  id="client-address-line"
                  value={address.line1}
                  onChange={(e) => setAddress({ ...address, line1: e.target.value })}
                  placeholder="Akwa" // @french:keep a sample place
                />
              </Field>
              <Field label={tr("City")} htmlFor="client-address-city">
                <Input
                  id="client-address-city"
                  value={address.city}
                  onChange={(e) => setAddress({ ...address, city: e.target.value })}
                  placeholder={tr("Douala")}
                />
              </Field>
            </>
          )}

          {/* Who is told about this client (D7): New only. */}
          {isNew && (
            <>
              <FormSection>{tr("Who Is Told About This Client")}</FormSection>
              <div className="sm:col-span-2">
                <ClientToldFields value={told} onChange={setTold} />
                {local.relationship_manager_user_id && (
                  <p role="alert" className="mt-1 micro text-bad">
                    {local.relationship_manager_user_id}
                  </p>
                )}
              </div>
            </>
          )}

          {/* Finance terms. */}
          <FormSection>{tr("Finance Terms")}</FormSection>
          <FormField
            form={form}
            name="payment_terms_days"
            label={tr("Payment Terms (Days)")}
            required={req("payment_terms_days")}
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
          <FormField
            form={form}
            name="credit_limit"
            label={tv("Credit Limit ({{currency}})", { currency: baseCurrency })}
            required={req("credit_limit")}
          >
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
            name="default_currency"
            label={tr("Currency")}
            required={req("default_currency")}
            about={tr("The currency this client is invoiced in when a document does not say.")}
          >
            {(field) => (
              <CurrencySelect
                value={String(field.value ?? "")}
                onChange={field.onChange}
                placeholder={trc("None", "feminine")}
                aria-label={tr("Currency")}
              />
            )}
          </FormField>
          <FormField
            form={form}
            name="email"
            label={tr("Billing Email")}
            about={tr("Where invoices and receipts are sent.")}
          >
            {(field) => (
              <Input
                type="email"
                placeholder={tr("ap@client.cm")}
                {...field}
                value={String(field.value ?? "")}
              />
            )}
          </FormField>
          {/* Review #26: the COMPANY's phone, not a contact's. */}
          <FormField
            form={form}
            name="phone"
            label={tr("Phone")}
            required={req("phone")}
            about={tr("The company's own number. Contacts carry theirs separately.")}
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
          <FormField form={form} name="is_withholding_agent" label={tr("Withholding Agent")}>
            {(field) => (
              <Checkbox
                checked={!!field.value}
                onCheckedChange={field.onChange}
                label={<span className="sr-only">{tr("Withholding Agent")}</span>}
              />
            )}
          </FormField>
        </div>
        <FormError form={form} />
        <FormButtons
          busy={form.formState.isSubmitting}
          disabled={form.formState.isSubmitting}
          onCancel={onClose}
          saveLabel={isNew ? tr("Create Client") : tr("Save Changes")}
        />
      </Form>
    </Modal>
  );
}
