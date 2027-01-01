/**
 * Opening an operations file, in three steps.
 *
 * WHY A WIZARD AND NOT ONE LONGER FORM. Creating a file is the most important
 * form in the product: every costing, quotation, invoice, journal line and
 * milestone hangs off it, and a service type can define twenty-five fields. One
 * screen carrying all of them, plus containers, plus documents, is a screen
 * people abandon and then re-enter badly. The three steps are the three
 * questions in the order somebody actually knows the answers:
 *
 *   1. WHO & WHAT   entity, client, service type, carrier, title, and who is
 *                   in charge. Never more, whatever the service type defines.
 *   2. THE DETAILS  the service type's own form, exactly as it defines it.
 *   3. CARGO & DOCS the containers, the marks they give, and the paperwork.
 *
 * WHY STEP 1 CREATES SOMETHING. Documents can only attach to a file that exists,
 * so step 1 opens a DRAFT and returns its id. A draft burns no ref, fires no
 * `dossier.created` and appears in no list (migration 0671). Promotion at the end
 * is what makes it a file. Somebody who goes back and corrects step 1 corrects
 * that same draft: no second one is left behind.
 *
 * THE CARRIER IS HOISTED, BY ROLE AND NOT BY NAME. It is required at creation,
 * and it lives in the service type's own form (the field with
 * `facet_role = 'CARRIER'`). So step 1 renders whichever field carries that role
 * and step 2 renders the remainder. One rule, no per-service-type code.
 *
 * THE PERSON IN CHARGE IS SUGGESTED, NEVER INSISTED ON (owner, 24/12/2026): the
 * name of whoever is opening the file is already there, and can be changed or
 * taken off. The suggestion alone is not work to be lost, so closing the window
 * on it asks nothing.
 *
 * A PLACE IS ASKED ONCE, in the service type's own form. The wizard used to have
 * its own "collect" and "deliver" pickers, which added a second pickup and a
 * second delivery leg to every journey: `itinerary.legsFromTemplate` already
 * fills each leg from those answers at promotion.
 *
 * NOTHING HERE IS A DEAD BUTTON. Continue can always be pressed: what is missing
 * is then marked beside its control, and the first one takes the focus.
 *
 * EDITING IS NOT A WIZARD. An existing file opens in `DossierForm`: somebody
 * correcting an ETA should not be walked through three steps.
 */
import * as React from "react";
import { useAuth } from "@/app/auth/auth-context";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Field, Select } from "@/components/ui/modal";
import { Skeleton } from "@/components/ui/skeleton";
import { ClientSelect } from "@/components/record-select";
import { ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/cn";
import { focusFirstInvalid } from "@/lib/focus-first-invalid";
import { currentLocale, tr, tv } from "@/lib/i18n";
import type { Entity } from "@/lib/masterdata-api";
import * as api from "@/lib/operations-api";
import { useCan } from "@/lib/route-access";
import { errMsg, useList, useResource } from "@/lib/use-resource";
import type { Picked } from "@/lib/picked";
import { answerProblems, answersFor, refusedFields } from "./detail-answers";
import { DetailFieldGroups, type DetailDisplays, type DetailValues } from "./detail-fields";
import { DossierDocuments, type AttachedDoc } from "./dossier-documents";
import {
  aboutInCharge, InChargeSelect, NoFormYet, ServiceTypeSelect, type PickedPerson,
} from "./file-form-parts";
import { doorNames, useDoorContacts } from "@/components/operations/use-door-places";
import { useNewCarrier } from "./use-new-carrier";
import { WizardEquipment } from "./wizard-equipment";

const STEPS = ["Who & What", "The Details", "Cargo & Documents"] as const;

/** The field carrying the CARRIER role, if this service type defines one. */
const carrierOf = (form: api.DetailForm | null) =>
  form?.groups.flatMap((g) => g.fields).find((f) => f.facet_role === "CARRIER") ?? null;

export function DossierWizard({ onClose, onCreated }: { onClose: () => void; onCreated: (file: api.Dossier) => void }) {
  // A file is drafted and promoted with POST /operations/drafts and /:id/promote, MOD-29 `create`.
  const can = useCan("MOD-29");
  const toast = useToast();
  const formId = React.useId();
  const bodyRef = React.useRef<HTMLDivElement>(null);
  const entities = useList<Entity>("/entities");
  const services = useList<api.ServiceType>("/service-types");

  const [step, setStep] = React.useState(0);
  const [picked, setPicked] = React.useState("");
  const [client, setClient] = React.useState<Picked>(null);
  const [serviceTypeId, setServiceTypeId] = React.useState("");
  const [title, setTitle] = React.useState("");
  const { user } = useAuth();
  const [person, setPerson] = React.useState<PickedPerson>(user?.user_id ? { id: user.user_id, name: user.display_name || user.email } : null);
  const [values, setValues] = React.useState<DetailValues>({});
  const [displays, setDisplays] = React.useState<DetailDisplays>({});
  /** The draft, once step 1 has been confirmed, and what it was last told. */
  const [draft, setDraft] = React.useState<{ id: string; said: string } | null>(null);
  const [attached, setAttached] = React.useState<AttachedDoc[]>([]);
  /** The containers saved on the draft in step 3, which step 2's marks quote. */
  const [boxes, setBoxes] = React.useState<api.ContainerLine[]>([]);
  const attachRef = React.useRef<(() => Promise<boolean>) | null>(null);
  /** Continue was pressed on this step with something missing: mark it. */
  const [tried, setTried] = React.useState(false);
  const [refused, setRefused] = React.useState<Record<string, string[]>>({});
  const doors = useDoorContacts({ clientId: client?.id, dossierId: draft?.id });
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  // One company to open files for means no question to ask.
  const entityId = picked || (entities.rows?.length === 1 ? entities.rows[0].entity_id : "");
  const form = useResource<api.DetailForm | null>(
    () => (serviceTypeId ? api.getDetailForm(serviceTypeId) : Promise.resolve(null)),
    [serviceTypeId, currentLocale()],
    // A file not created yet follows the latest form (FIL-02): an option added
    // in another tab is offered as soon as the person comes back to this one.
    { fresh: true },
  );
  const asked = form.data ?? null;
  const carrier = carrierOf(asked);

  const setValue = (key: string, v: unknown) => {
    setValues((s) => ({ ...s, [key]: v }));
    setRefused(({ [key]: _answered, ...rest }) => rest);
  };
  const setName = (key: string, name: string) => setDisplays((d) => ({ ...d, [key]: name }));
  const [askCarrier, carrierWindow] = useNewCarrier((key, id, name) => {
    setValue(key, id);
    setName(key, name);
  });
  // A service type can say its carrier is not needed to open a file. Hinterland
  // Transit does: a road-only transit has no shipping line (live QA 08/12/2026).
  // Absent means required, which is every other service type.
  const carrierRequired = asked?.carrier_required !== false;

  const dirty = Boolean(draft || picked || client || serviceTypeId || title.trim() || Object.keys(values).length) && !busy;

  // What each step still needs. Entity, client, service type and carrier were
  // agreed as the least a file can open with; the rest is what the service type
  // marked required.
  const startNeeds = {
    entity: entityId ? null : "Choose an entity.",
    client: client ? null : "Choose a client from the list.",
    service: serviceTypeId ? null : "Choose a service type.",
    carrier: carrier && carrierRequired && !values[carrier.key] ? "Choose a carrier from the list." : null,
  };
  const problems = answerProblems(asked, values);
  if (carrier) delete problems[carrier.key];
  const said = (message: string | null) => (tried && message ? tr(message) : undefined);

  function go(to: number) {
    if (to === 1) form.reload();
    setStep(to);
    setTried(false);
    setError(null);
  }
  // The new step takes the focus, so a keyboard and a screen reader follow it.
  const shown = React.useRef(step);
  React.useEffect(() => {
    if (shown.current === step) return;
    shown.current = step;
    bodyRef.current?.querySelector<HTMLElement>("input, textarea, button")?.focus();
  }, [step]);

  function refuse(err: unknown) {
    // The service's form may have changed since this window read it.
    form.reload();
    const fields = refusedFields(err, asked);
    setRefused(fields);
    const keys = Object.keys(fields);
    if (!keys.length) {
      setError(errMsg(err));
      return;
    }
    // Back to the step that owns the control, with the reason beside it.
    setStep(carrier && keys.every((k) => k === carrier.key) ? 0 : 1);
    setError(tr("The file was not created. What to correct is marked below."));
    focusFirstInvalid(bodyRef.current);
  }

  async function saveStart() {
    const body = {
      entity_id: entityId,
      client_id: client?.id,
      service_type_id: serviceTypeId,
      ...(title.trim() ? { title: title.trim() } : {}),
      // Null, not left out: going back and taking the name off must take it off
      // the draft too.
      owner_ops_id: person?.id ?? null,
      // The carrier belongs to the service type's form, so it travels as a detail
      // like every other field. Nothing picked (an optional carrier) sends
      // nothing: blank is not a choice.
      details: carrier && values[carrier.key] ? { [carrier.key]: values[carrier.key] } : {},
    };
    const now = JSON.stringify(body);
    if (draft?.said === now) {
      go(1);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const row = draft ? await api.saveDossierDraft(draft.id, body) : await api.createDossierDraft(body);
      setDraft({ id: row.dossier_id, said: now });
      go(1);
    } catch (e) {
      refuse(e);
    } finally {
      setBusy(false);
    }
  }

  function next(e: React.FormEvent) {
    e.preventDefault();
    if (busy || form.loading) return;
    const missing = step === 0 ? Object.values(startNeeds).some(Boolean) || !!form.error : Object.keys(problems).length > 0;
    if (missing) {
      setTried(true);
      focusFirstInvalid(bodyRef.current);
    } else if (step === 0) void saveStart();
    else go(2);
  }

  async function back() {
    // A document picked and not attached yet would be lost with the step.
    if (step === 2 && attachRef.current && !(await attachRef.current())) return;
    go(step - 1);
  }

  async function finish(e: React.MouseEvent) {
    // The second half of a double press on Continue lands here.
    if (!draft || e.detail > 1) return;
    setBusy(true);
    setError(null);
    try {
      // A document picked and not attached yet is attached first. When it cannot
      // be, its own message says why and the file waits.
      if (attachRef.current && !(await attachRef.current())) return;
      // Promotion is the whole of it: it gives the reference, checks what the
      // service type requires, starts the milestones and draws the journey from
      // the places captured above.
      const row = await api.promoteDossier(draft.id, { details: answersFor(asked, values) });
      toast.success(tv("Operations file {{ref}} created.", { ref: row.ref }));
      // The file is open by now: a contact that could not be saved is said, and it stands.
      await doors
        .save(row.dossier_id, doorNames(asked?.groups, values))
        .catch(() => toast.error(tr("The driver's details were not saved. Open the file and add them again.")));
      onCreated(row);
      onClose();
    } catch (err) {
      refuse(err);
    } finally {
      setBusy(false);
    }
  }

  if (!can("create")) return null;
  const chosen = services.rows?.find((s) => s.service_type_id === serviceTypeId);
  const unread = entities.error || services.error;

  return (
    <>
      <Dialog
        open
        onClose={onClose}
        dirty={dirty}
        size="lg"
        title={tr("New Operations File")}
        description={tr("Costing, transit, delivery and invoicing all hang off the operations file. Its reference is given when it is created.")}
        footer={
          <>
            <Button type="button" variant="ghost" className="mr-auto" onClick={onClose} disabled={busy}>
              {tr("Cancel")}
            </Button>
            {step > 0 && (
              <Button type="button" variant="outline" onClick={() => void back()} disabled={busy}>
                {tr("Back")}
              </Button>
            )}
            {step < 2 ? (
              <Button key="continue" type="submit" form={formId} loading={busy || (!!serviceTypeId && form.loading)}>
                {tr("Continue")}
              </Button>
            ) : (
              <Button key="create" type="button" loading={busy} onClick={(e) => void finish(e)}>
                {tr("Create File")}
              </Button>
            )}
          </>
        }
      >
        {/* Where they are in it. `aria-current` is what makes this a step
            indicator rather than three decorative words. */}
        <ol className="mb-5 flex flex-wrap gap-x-6 gap-y-1" aria-label={tr("Steps")}>
          {STEPS.map((s, i) => (
            <li
              key={s}
              aria-current={i === step ? "step" : undefined}
              className={cn("text-sm", i === step ? "font-medium text-foreground" : "text-muted-foreground")}
            >
              <span className="num">{i + 1}</span>. {tr(s)}
              {i < step && (
                <span aria-hidden className="ml-1 text-ok">
                  ✓
                </span>
              )}
            </li>
          ))}
        </ol>

        <div ref={bodyRef} className="space-y-4">
          {/* First, so the reason is read before the marks it is about. */}
          {error && <ErrorState message={error} />}
          {unread && <ErrorState message={unread} />}

          {step < 2 && (
            <form id={formId} onSubmit={next} noValidate className="space-y-4">
              {step === 0 ? (
                <>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <Field label={tr("Entity")} required error={said(startNeeds.entity)}>
                      <Select value={entityId} disabled={busy} onChange={(e) => setPicked(e.target.value)}>
                        <option value="">{tr("Choose…")}</option>
                        {(entities.rows || []).map((en) => (
                          <option key={en.entity_id} value={en.entity_id}>
                            {en.legal_name || en.code}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field label={tr("Client")} required error={said(startNeeds.client)}>
                      <ClientSelect value={client} onChange={setClient} disabled={busy} />
                    </Field>
                    <Field
                      label={tr("Service Type")}
                      required
                      className="sm:col-span-2"
                      about={tr("It decides what this file asks for and which milestones it follows.")}
                      error={said(startNeeds.service)}
                    >
                      <ServiceTypeSelect types={services.rows || []} value={serviceTypeId} onChange={setServiceTypeId} disabled={busy} />
                    </Field>
                  </div>

                  {serviceTypeId && form.loading ? <Skeleton className="h-20 w-full" /> : null}
                  {form.error ? <ErrorState message={form.error} /> : null}
                  {/* The hoisted carrier, from the service type's OWN definition, so
                      it is labelled and scoped per mode. */}
                  {carrier ? (
                    <DetailFieldGroups
                      groups={[{ code: "CARRIER", label: "", seq: 0, fields: [{ ...carrier, is_required: carrierRequired, width: "FULL" }] }]}
                      values={values}
                      displays={displays}
                      onChange={setValue}
                      onNamed={setName}
                      onCreateCarrier={askCarrier}
                      errors={{ ...refused, ...(tried && startNeeds.carrier ? { [carrier.key]: [startNeeds.carrier] } : {}) }}
                      disabled={busy}
                    />
                  ) : null}

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <Field label={tr("Title")} about={tr("Optional. A short name people will recognise the file by, beside its reference.")}>
                      <Input
                        autoComplete="off"
                        maxLength={200}
                        disabled={busy}
                        value={title}
                        onChange={(e) => setTitle(e.target.value)}
                        placeholder={tr("Coffee export to Rotterdam")}
                      />
                    </Field>
                    <Field label={tr("Person in Charge")} about={aboutInCharge()}>
                      <InChargeSelect value={person} onChange={setPerson} disabled={busy} />
                    </Field>
                  </div>
                  {asked && !asked.field_set ? <NoFormYet /> : null}
                </>
              ) : (
                <>
                  {form.loading ? <Skeleton className="h-40 w-full" /> : null}
                  {form.error ? <ErrorState message={form.error} /> : null}
                  {asked && !asked.field_set ? <NoFormYet /> : null}
                  {asked?.field_set ? (
                    <DetailFieldGroups
                      groups={asked.groups}
                      values={values}
                      displays={displays}
                      onChange={setValue}
                      onNamed={setName}
                      onCreateCarrier={askCarrier}
                      errors={tried ? { ...refused, ...problems } : refused}
                      disabled={busy}
                      // Already answered in step 1: asking twice is how the two come
                      // to disagree.
                      omitKeys={carrier ? [carrier.key] : undefined}
                      doors={doors}
                      // What Marks & Numbers is read from: the containers added in the
                      // next step, for somebody who comes back, else the package count.
                      equipment={{ enabled: asked.containers?.enabled === true, lines: boxes }}
                    />
                  ) : null}
                </>
              )}
            </form>
          )}

          {step === 2 && draft && (
            <div className="space-y-5">
              {asked?.containers?.enabled ? (
                <WizardEquipment dossierId={draft.id} onLines={setBoxes} />
              ) : (
                <p className="text-sm text-muted-foreground">
                  {chosen ? tr("This service does not track containers.") : null}
                </p>
              )}
              <section className="space-y-2">
                <h3 className="text-sm font-medium text-foreground">{tr("Documents")}</h3>
                <DossierDocuments
                  dossierId={draft.id}
                  clientId={client?.id ?? null}
                  attached={attached}
                  onAttached={(d) => setAttached((a) => [...a, d])}
                  attachRef={attachRef}
                />
              </section>
            </div>
          )}
        </div>
      </Dialog>
      {carrierWindow}
    </>
  );
}
