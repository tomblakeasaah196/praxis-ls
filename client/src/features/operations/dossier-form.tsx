/**
 * Edit an operations file. Opening one is `DossierWizard`.
 *
 * WHAT IT ASKS IS THE SERVICE TYPE'S OWN FORM (SSDC, migration 0660). There used
 * to be ONE fixed set of controls for all twelve service types, so a WAREHOUSING
 * file was asked for a port it does not have and a Bill of Lading it will never
 * be issued, while there was nowhere at all to record the warehouse. The top half
 * holds what is true of every file; everything below is rendered from the form
 * the file was OPENED with, so a form changed since does not ask it new questions
 * the save would not accept.
 *
 * THE CARRIER IS ONE OF THOSE ANSWERS, and nothing else here writes it. A second
 * control for the same column is how the two came to disagree.
 */
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ClientSelect } from "@/components/record-select";
import { Field, Select } from "@/components/ui/modal";
import { doorNames, useDoorContacts } from "@/components/operations/use-door-places";
import { useToast } from "@/components/ui/toast";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { focusFirstInvalid } from "@/lib/focus-first-invalid";
import { currentLocale, localName, tr } from "@/lib/i18n";
import type { Entity } from "@/lib/masterdata-api";
import * as api from "@/lib/operations-api";
import { errMsg, useList, useResource } from "@/lib/use-resource";
import { pickedOf } from "@/lib/picked";
import { answerProblems, answersFor, refusedFields } from "./detail-answers";
import {
  DetailFieldGroups, displaysFromDetails, valuesFromDetails, type DetailDisplays, type DetailValues,
} from "./detail-fields";
import { dossierBody } from "./dossier-form-model";
import {
  aboutInCharge, InChargeSelect, NoFormYet, ServiceTypeSelect, type PickedPerson,
} from "./file-form-parts";
import { useNewCarrier } from "./use-new-carrier";

type Props = { row: api.Dossier; onClose: () => void; onSaved: () => void };

/** Opens once the file's own answers are read: a form drawn before them would
 *  show a filled file as an empty one. Read for THIS opening (FIL-03): a copy
 *  kept from an earlier one holds the values from before the last save, and the
 *  window takes its values once. */
export function DossierForm(props: Props) {
  const [openedAt] = React.useState(() => performance.now());
  const held = useResource(() => api.getShipmentDetails(props.row.dossier_id), [props.row.dossier_id, currentLocale(), openedAt], { fresh: true });
  if (held.data && !held.error) return <EditWindow {...props} held={held.data} />;
  return (
    <Dialog open onClose={props.onClose} size="lg" title={tr("Edit Operations File")}>
      {held.error ? <ErrorState message={held.error} /> : <Skeleton className="h-64 w-full" />}
    </Dialog>
  );
}

function EditWindow({ row, held, onClose, onSaved }: Props & { held: api.ShipmentDetails }) {
  const formId = React.useId();
  const bodyRef = React.useRef<HTMLFormElement>(null);
  const entities = useList<Entity>("/entities");
  const services = useList<api.ServiceType>("/service-types");

  const [entityId, setEntityId] = React.useState(row.entity_id ?? "");
  const [client, setClient] = React.useState(() => pickedOf(row.client_id, row.client_name));
  const [serviceTypeId, setServiceTypeId] = React.useState(row.service_type_id ?? "");
  const [title, setTitle] = React.useState(row.title ?? "");
  const [person, setPerson] = React.useState<PickedPerson>(row.owner_ops_id ? { id: row.owner_ops_id, name: row.in_charge_name || "" } : null);
  const [values, setValues] = React.useState<DetailValues>(() => valuesFromDetails(held.groups));
  // The carrier field stores an id; this is the name the projection resolved for
  // it, so the picker opens reading "Maersk" and not the id.
  const [displays, setDisplays] = React.useState<DetailDisplays>(() => displaysFromDetails(held.groups));
  const [tried, setTried] = React.useState(false);
  const [refused, setRefused] = React.useState<Record<string, string[]>>({});
  const doors = useDoorContacts({ clientId: client?.id, dossierId: row.dossier_id });
  const toast = useToast();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  /** Moving to another service asks the new one's questions, as they stand today. */
  const switched = !!row.service_type_id && serviceTypeId !== row.service_type_id;
  const form = useResource<api.DetailForm | null>(
    () => (serviceTypeId ? api.getDetailForm(serviceTypeId, switched ? undefined : row.dossier_id) : Promise.resolve(null)),
    [serviceTypeId, row.dossier_id, currentLocale()],
    { fresh: true },
  );
  const asked = form.data ?? null;

  const setValue = (key: string, v: unknown) => {
    setValues((s) => ({ ...s, [key]: v }));
    setRefused(({ [key]: _answered, ...rest }) => rest);
  };
  const setName = (key: string, name: string) => setDisplays((d) => ({ ...d, [key]: name }));
  const [askCarrier, carrierWindow] = useNewCarrier((key, id, name) => {
    setValue(key, id);
    setName(key, name);
  });

  const state = { entityId, clientId: client?.id ?? "", serviceTypeId, title, inChargeId: person?.id ?? "", values };
  const [openedState] = React.useState(state);
  const now = JSON.stringify(state);
  const [opened] = React.useState(now);
  const dirty = (now !== opened || doors.dirty) && !busy;

  const problems = answerProblems(asked, values);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || form.loading) return;
    if (!entityId || form.error || Object.keys(problems).length) {
      setTried(true);
      focusFirstInvalid(bodyRef.current);
      return;
    }
    const body = dossierBody(
      { ...state, values: answersFor(asked, values) },
      { ...openedState, values: answersFor(asked, openedState.values) },
    );
    if (!Object.keys(body).length && !doors.dirty) return onClose();
    setBusy(true);
    setError(null);
    try {
      if (Object.keys(body).length) await api.updateDossier(row.dossier_id, body);
      // The file is saved by now: a contact that could not be is said, and it stands.
      await doors
        .save(row.dossier_id, doorNames(asked?.groups, values))
        .catch(() => toast.error(tr("The driver's details were not saved. Open the file and add them again.")));
      onSaved();
      onClose();
    } catch (err) {
      const fields = refusedFields(err, asked);
      setRefused(fields);
      if (Object.keys(fields).length) {
        setError(tr("The file was not saved. What to correct is marked below."));
        focusFirstInvalid(bodyRef.current);
      } else setError(errMsg(err));
      setBusy(false);
    }
  }

  return (
    <>
      <Dialog
        open
        onClose={onClose}
        dirty={dirty}
        size="lg"
        title={tr("Edit Operations File")}
        description={tr("Costing, transit, delivery and invoicing all read what is written here.")}
        footer={
          <>
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              {tr("Cancel")}
            </Button>
            <Button type="submit" form={formId} loading={busy || (!!serviceTypeId && form.loading)}>
              {tr("Save Changes")}
            </Button>
          </>
        }
      >
        <form id={formId} ref={bodyRef} className="space-y-5" onSubmit={submit} noValidate>
          {/* First, so the reason is read before the marks it is about. */}
          {error && <ErrorState message={error} />}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label={tr("Entity")} required error={tried && !entityId ? tr("Choose an entity.") : undefined}>
              <Select value={entityId} disabled={busy} onChange={(e) => setEntityId(e.target.value)}>
                {row.entity_id ? null : <option value="">{tr("Choose…")}</option>}
                {(entities.rows || []).map((en) => (
                  <option key={en.entity_id} value={en.entity_id}>
                    {en.legal_name || en.code}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={tr("Client")}>
              <ClientSelect value={client} onChange={setClient} clearable disabled={busy} />
            </Field>
            <Field
              label={tr("Service Type")}
              about={tr("It decides what this file asks for and which milestones it follows. It is fixed once work on the milestones has started.")}
            >
              <ServiceTypeSelect
                types={services.rows || []}
                value={serviceTypeId}
                onChange={setServiceTypeId}
                held={row.service_type_id ? { id: row.service_type_id, name: localName(row.service_name_en, row.service_name_fr) || row.service_key || "" } : null}
                disabled={busy}
              />
            </Field>
            <Field label={tr("Title")} about={tr("Optional. A short name people will recognise the file by, beside its reference.")}>
              <Input autoComplete="off" maxLength={200} disabled={busy} value={title} onChange={(e) => setTitle(e.target.value)} />
            </Field>
            <Field label={tr("Person in Charge")} about={aboutInCharge()}>
              <InChargeSelect value={person} onChange={setPerson} disabled={busy} />
            </Field>
          </div>

          {switched ? (
            <Callout tone="warn" title={tr("You are changing the service of this file")}>
              {tr("The answers both services ask for are kept. The others are removed when you save, and the file takes the milestones of the new service.")}
            </Callout>
          ) : null}

          {serviceTypeId && form.loading ? <Skeleton className="h-32 w-full" /> : null}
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
              // What Marks & Numbers is read from. The containers belong to the
              // file, so they still count after its service type is changed.
              doors={doors}
              equipment={{ enabled: asked.containers?.enabled === true, lines: held.containers?.lines }}
            />
          ) : null}
        </form>
      </Dialog>
      {carrierWindow}
    </>
  );
}
