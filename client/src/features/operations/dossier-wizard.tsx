/**
 * Opening an operations file, in three steps.
 *
 * WHY A WIZARD AND NOT ONE LONGER FORM. Creating a file is the most important
 * form in the product — every costing, quotation, invoice, journal line and
 * milestone hangs off it — and a service type can define twenty-five fields. One
 * screen carrying all of them, plus cargo, plus equipment, plus documents, is a
 * screen people abandon and then re-enter badly. The three steps are the three
 * questions in the order somebody actually knows the answers:
 *
 *   1. WHO & WHAT   entity, client, service type, carrier. Five controls, never
 *                   more, whatever the service type defines.
 *   2. THE DETAILS  the service type's own form, exactly as it defines it.
 *   3. CARGO & DOCS the equipment, the marks it generates, and the paperwork.
 *
 * WHY STEP 1 CREATES SOMETHING. Documents can only attach to a file that exists,
 * so step 1 opens a DRAFT and returns its id. A draft burns no ref, fires no
 * `dossier.created` and appears in no list — see migration 0671. Promotion at
 * the end is what makes it a file.
 *
 * THE CARRIER IS HOISTED, BY ROLE AND NOT BY NAME. It is required at creation,
 * and it lives in the service type's own form (the field with
 * `facet_role = 'CARRIER'`). So step 1 renders whichever field carries that
 * role and step 2 renders the remainder. One rule, no per-service-type code,
 * and the same mechanism can hoist ORIGIN/DESTINATION later if that is wanted.
 *
 * EDITING IS NOT A WIZARD. An existing file opens in `DossierForm` as before —
 * somebody correcting an ETA should not be walked through three steps.
 */
import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import { readerName } from "@/lib/dict-label";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Field, Select } from "@/components/ui/modal";
import { Input } from "@/components/ui/input";
import { Callout } from "@/components/ui/callout";
import { ErrorState } from "@/components/ui/states";
import { Skeleton } from "@/components/ui/skeleton";
import { useList, useResource, errMsg } from "@/lib/use-resource";
import { useCanUseModule, useCan } from "@/lib/route-access";
import type { Entity, Client } from "@/lib/masterdata-api";
import * as api from "@/lib/operations-api";
import {
  DetailFieldGroups,
  missingRequired,
  type DetailValues,
  type DetailDisplays,
} from "./detail-fields";
import { CarrierQuickAdd } from "./carrier-quick-add";
import { WizardEquipment } from "./wizard-equipment";
import { DossierDocuments, type AttachedDoc } from "./dossier-documents";

const STEPS = ["Who & What", "The Details", "Cargo & Documents"] as const;

/** The field carrying the CARRIER role, if this service type defines one. */
function carrierFieldOf(form: api.DetailForm | null) {
  if (!form) return null;
  for (const g of form.groups)
    for (const f of g.fields) if (f.facet_role === "CARRIER") return f;
  return null;
}

export function DossierWizard({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: () => void;
}) {
  // A file is drafted and promoted with POST /operations/drafts and /:id/promote, MOD-29 `create`.
  const can = useCan("MOD-29");
  const { rows: entities } = useList<Entity>("/entities");
  const { rows: clients } = useList<Client>("/clients");
  const { rows: serviceTypes } = useList<api.ServiceType>("/service-types");
  const canAddCarrier = useCanUseModule("MOD-10");

  const [step, setStep] = React.useState(0);
  const [entityId, setEntityId] = React.useState("");
  const [clientId, setClientId] = React.useState("");
  const [serviceTypeId, setServiceTypeId] = React.useState("");
  const [title, setTitle] = React.useState("");
  /*
   * THERE IS NO SEPARATE DOOR-TO-DOOR SECTION HERE, and its removal is the point.
   *
   * The wizard used to carry its own "collect from the shipper" and "deliver to the
   * consignee" pickers, which appended PICKUP and FINAL_DELIVERY legs after
   * promotion. Every freight service type's template already declared both legs
   * (0673), so the toggles produced a SECOND one each — two delivery legs, two
   * identical lines on the map — and the delivery address existed twice over,
   * once in the leg and once in the `place_delivery` field on this very form.
   *
   * A place is asked once now, in the service type's own form, where it renders as
   * the same verified PlacePicker every other location field uses (0678 gave the
   * profiles that were missing one a Place of collection / Place of delivery
   * field). `itinerary.legsFromTemplate` walks the template at promotion and fills
   * each leg from those fields, so the journey the tower draws and the values on
   * the file cannot disagree.
   */
  const [values, setValues] = React.useState<DetailValues>({});
  const [displays, setDisplays] = React.useState<DetailDisplays>({});
  const [addCarrier, setAddCarrier] = React.useState<{
    key: string;
    term: string;
    kinds: string[];
  } | null>(null);

  /** The draft, once step 1 has been confirmed. Null until then. */
  const [draftId, setDraftId] = React.useState<string | null>(null);
  const [attached, setAttached] = React.useState<AttachedDoc[]>([]);

  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<Record<
    string,
    string[]
  > | null>(null);

  const form = useResource<api.DetailForm | null>(
    () =>
      serviceTypeId ? api.getDetailForm(serviceTypeId) : Promise.resolve(null),
    [serviceTypeId],
  );
  const chosen = (serviceTypes || []).find(
    (s) => s.service_type_id === serviceTypeId,
  );
  const carrierField = carrierFieldOf(form.data ?? null);
  // A service type can say its carrier is not needed to open a file. Hinterland
  // Transit does: a road-only transit has no shipping line (live QA 08/12/2026).
  // Absent means required, which is every other service type.
  const carrierRequired = form.data?.carrier_required !== false;
  const capturesContainers = form.data?.containers?.enabled === true;

  const setValue = (key: string, v: unknown) => {
    setValues((s) => ({ ...s, [key]: v }));
    setFieldErrors((e) => (e && e[key] ? { ...e, [key]: [] } : e));
  };

  // Required at create, by agreement: entity, client, service type, carrier.
  // The carrier is only demanded when the service type HAS one (a warehousing
  // file has no carrier and must not be blocked waiting for one) and does not
  // say it is optional at opening.
  const step1Missing = [
    !entityId && tr("an entity"),
    !clientId && tr("a client"),
    !serviceTypeId && tr("a service type"),
    carrierField &&
      carrierRequired &&
      !values[carrierField.key] &&
      carrierField.label.toLowerCase(),
  ].filter(Boolean) as string[];

  // Step 2 blocks only on what the service type marked required, minus the
  // carrier, which step 1 already demanded.
  const detailsMissing = missingRequired(form.data ?? null, values).filter(
    (f) => f.key !== carrierField?.key,
  );

  async function startDraft() {
    setBusy(true);
    setError(null);
    try {
      const row = await api.createDossierDraft({
        entity_id: entityId,
        client_id: clientId || undefined,
        service_type_id: serviceTypeId || undefined,
        title: title || undefined,
        // The carrier was answered in step 1 and belongs to the service type's
        // form, so it travels as a detail like every other field.
        // Nothing picked (an optional carrier) sends nothing: blank is not a choice.
        details:
          carrierField && values[carrierField.key]
            ? { [carrierField.key]: values[carrierField.key] }
            : {},
      } as api.DossierInput);
      setDraftId(row.dossier_id);
      setStep(1);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function finish() {
    if (!draftId) return;
    setBusy(true);
    setError(null);
    setFieldErrors(null);
    try {
      /*
       * Promotion is the whole of it. It seeds the itinerary from the service
       * type's template, filling each leg from the places captured above — so the
       * pickup, main carriage, customs and final-delivery legs all exist, in
       * order, before this dialog closes. There is nothing for the wizard to
       * append afterwards, which is why it no longer tries.
       */
      await api.promoteDossier(draftId, { details: values });
      onCreated();
      onClose();
    } catch (e) {
      // `.fields` is the canonical shape (API F-2); `.details` is the deprecated
      // alias, still read so an older server's reply is not dropped on the floor.
      const err = e as {
        fields?: Record<string, string[]>;
        details?: Record<string, string[]>;
      };
      const detail = err?.fields ?? err?.details;
      if (detail && typeof detail === "object") {
        setFieldErrors(detail);
        // Send them back to the step that owns the offending control.
        setStep(1);
      }
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  if (!can("create")) return null;

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={tr("New Operations File")}
      description={tr("Everything about a shipment hangs off its operations file: costing, transit and invoicing.")}
    >
      {/* Progress, and where they are in it. `aria-current` is what makes this
          a step indicator rather than three decorative words. */}
      <ol className="mb-5 flex flex-wrap gap-x-6 gap-y-1" aria-label={tr("Steps")}>
        {STEPS.map((s, i) => (
          <li
            key={s}
            aria-current={i === step ? "step" : undefined}
            className={
              i === step
                ? "text-sm font-medium text-foreground"
                : i < step
                  ? "text-sm text-muted-foreground"
                  : "text-sm text-muted-foreground/60"
            }
          >
            <span className="num">{i + 1}</span>. {tr(s)}
            {i < step && <span className="ml-1 text-ok">✓</span>}
          </li>
        ))}
      </ol>

      {/* ── Step 1 — who & what ──────────────────────────────────────────── */}
      {step === 0 && (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={tr("Entity")} required>
              <Select
                value={entityId}
                onChange={(e) => setEntityId(e.target.value)}
              >
                <option value="">{tr("Choose…")}</option>
                {(entities || []).map((en) => (
                  <option key={en.entity_id} value={en.entity_id}>
                    {en.legal_name || en.code}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={tr("Client")} required>
              <Select
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
              >
                <option value="">{tr("Choose…")}</option>
                {(clients || []).map((c) => (
                  <option key={c.client_id} value={c.client_id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field
              label={tr("Service Type")}
              required
              className="sm:col-span-2"
              hint={tr("Decides which details this file captures, and its milestone chain.")}
            >
              <Select
                value={serviceTypeId}
                onChange={(e) => setServiceTypeId(e.target.value)}
              >
                <option value="">{tr("Choose…")}</option>
                {(serviceTypes || []).map((s) => (
                  <option key={s.service_type_id} value={s.service_type_id}>
                    {readerName(s.name_en, s.name_fr)}
                    {s.has_active_template === false
                      ? ` ${tr("(no milestone template)")}`
                      : ""}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          {serviceTypeId && form.loading && (
            <Skeleton className="h-20 w-full" />
          )}
          {/* The hoisted carrier — rendered from the service type's OWN
              definition, so it is labelled and scoped per mode. */}
          {carrierField && (
            <DetailFieldGroups
              groups={[
                {
                  code: "CARRIER",
                  label: tr("Carrier"),
                  seq: 0,
                  fields: [{ ...carrierField, is_required: carrierRequired }],
                },
              ]}
              values={values}
              displays={displays}
              onChange={setValue}
              onCreateCarrier={
                canAddCarrier
                  ? (key, term, kinds) => setAddCarrier({ key, term, kinds })
                  : undefined
              }
              errors={fieldErrors}
              disabled={busy}
            />
          )}
          {form.data && !form.data.field_set && (
            <Callout tone="warn" title={tr("No detail form yet")}>
              {tv("{{service}} has no shipment detail form. Add one under Service Types, Details. Until then this file records only the fields above.", {
                service: readerName(chosen?.name_en, chosen?.name_fr, tr("This service type")),
              })}
            </Callout>
          )}

          <Field
            label={tr("Title")}
            hint={tr("Optional: a short name people will recognise the file by.")}
          >
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={tr("Coffee export to Rotterdam")}
            />
          </Field>

          {step1Missing.length > 0 && (
            <p className="micro text-muted-foreground">
              {tv("Still needed: {{list}}.", { list: step1Missing.join(", ") })}
            </p>
          )}
        </div>
      )}

      {/* ── Step 2 — the service type's own form ─────────────────────────── */}
      {step === 1 && (
        <div className="space-y-4">
          {form.loading && <Skeleton className="h-40 w-full" />}
          {form.error && <ErrorState message={form.error} />}
          {form.data?.field_set && (
            <DetailFieldGroups
              groups={form.data.groups}
              values={values}
              displays={displays}
              onChange={setValue}
              onCreateCarrier={
                canAddCarrier
                  ? (key, term, kinds) => setAddCarrier({ key, term, kinds })
                  : undefined
              }
              errors={fieldErrors}
              disabled={busy}
              // Already answered in step 1 — asking twice is how the two come to
              // disagree.
              omitKeys={carrierField ? [carrierField.key] : undefined}
              // Marks & numbers is locked to the container list on equipment
              // files; the container step is where it changes.
              capturesContainers={capturesContainers}
            />
          )}
          {detailsMissing.length > 0 && (
            <p className="micro text-muted-foreground">
              {tv("Still needed: {{list}}.", { list: detailsMissing.map((f) => f.label).join(", ") })}
            </p>
          )}
        </div>
      )}

      {/* ── Step 3 — cargo, equipment, documents ─────────────────────────── */}
      {step === 2 && draftId && (
        <div className="space-y-5">
          {capturesContainers ? (
            <WizardEquipment
              dossierId={draftId}
              mode={form.data?.containers?.mode || "GROUPED"}
            />
          ) : (
            <p className="micro text-muted-foreground">
              {tr("This service type does not track containers, so there is no equipment to record.")}
            </p>
          )}

          <section className="space-y-2">
            <h3 className="text-sm font-medium text-foreground">{tr("Documents")}</h3>
            <DossierDocuments
              dossierId={draftId}
              clientId={clientId || null}
              attached={attached}
              onAttached={(d) => setAttached((a) => [...a, d])}
            />
          </section>
        </div>
      )}

      {error && <ErrorState message={error} />}

      <div className="mt-5 flex items-center justify-between gap-2">
        <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>
          {tr("Cancel")}
        </Button>
        <div className="flex gap-2">
          {step > 0 && (
            <Button
              type="button"
              variant="outline"
              onClick={() => setStep((s) => s - 1)}
              disabled={busy}
            >
              {tr("Back")}
            </Button>
          )}
          {step === 0 && (
            <Button
              type="button"
              loading={busy}
              disabled={step1Missing.length > 0 || busy}
              onClick={startDraft}
            >
              {tr("Continue")}
            </Button>
          )}
          {step === 1 && (
            <Button
              type="button"
              disabled={detailsMissing.length > 0 || busy}
              onClick={() => setStep(2)}
            >
              {tr("Continue")}
            </Button>
          )}
          {step === 2 && (
            <Button
              type="button"
              loading={busy}
              disabled={busy}
              onClick={finish}
            >
              {tr("Create File")}
            </Button>
          )}
        </div>
      </div>

      {addCarrier && (
        <CarrierQuickAdd
          open
          initialName={addCarrier.term}
          kinds={addCarrier.kinds}
          onClose={() => setAddCarrier(null)}
          onCreated={(row) => {
            setValue(addCarrier.key, row.rate_provider_id);
            setDisplays((d) => ({ ...d, [addCarrier.key]: row.name }));
          }}
        />
      )}

    </Dialog>
  );
}
