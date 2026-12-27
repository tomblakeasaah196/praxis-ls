/**
 * Service Type → Details: the form this service asks for.
 *
 * This is the screen the whole SSDC feature is configured from. A manager
 * decides here that Sea Freight Import asks for a Bill of Lading, a vessel and
 * two ports, and that Warehousing asks for a warehouse and a bonded status —
 * and every operations file, costing, quotation and invoice of that service
 * follows, with no deploy.
 *
 * IT MIRRORS THE MILESTONES TAB ON PURPOSE. Versions, one live, edit-by-cloning,
 * publish to supersede. Somebody who has learned how milestone templates work
 * on this same page already knows how this works, and both solve the identical
 * problem: changing a definition that hundreds of open files were created
 * against.
 *
 * WHY A PUBLISHED VERSION IS READ-ONLY. Editing the live form in place breaks
 * three ways at once — files created under the old form become retroactively
 * incomplete, a renamed key orphans every value stored under it, and a locked
 * invoice cites a field that no longer exists. Cloning costs one click.
 */
import * as React from "react";
import { localName, tr, tv, trc } from "@/lib/i18n";
import { useConfirm } from "@/components/ui/use-confirm";
import { ResponsiveList, RecordCard } from "@/components/ui/responsive-list";
import { facetRoleLabel, fieldTypeLabel } from "./service-type-labels";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, Field } from "@/components/ui/modal";
import { Pill } from "@/components/ui/pill";
import { Checkbox } from "@/components/ui/checkbox";
import { InfoHint } from "@/components/ui/info-hint";
import { ErrorState, EmptyState } from "@/components/ui/states";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { errMsg, useResource } from "@/lib/use-resource";
import * as api from "@/lib/operations-api";
import { FieldOptionsDialog } from "./field-options-dialog";
import { useCan } from "@/lib/route-access";
import { optionProblems } from "./field-options";
import { useLiveOnly } from "./service-types-live";

/* ── The equipment toggle ──────────────────────────────────────────────────── */

/**
 * One radio, with its consequence spelled out beside it.
 *
 * The label carries the SHORT name as its accessible text and the explanation
 * rides on `aria-describedby`, so a screen reader announces "Counts by type"
 * and then the trade-off — rather than one run-on string, or (worse) a control
 * whose only text is nested too deep for anything to associate with it.
 */
/**
 * One of the two container-detail choices.
 *
 * `body` is the CONSEQUENCE in one line, because that is the whole decision:
 * estimated charges or exact ones. `about` is the paragraph that used to be
 * printed under the title, which ran to forty words of small uppercase and was
 * read by nobody choosing between two radio buttons.
 *
 * Both stay on `aria-describedby`: a screen-reader user hears the trade-off in
 * full without having to find an icon they cannot see.
 */
function ModeChoice({
  id,
  checked,
  disabled,
  onSelect,
  title,
  body,
  about,
  aboutLabel,
}: {
  id: string;
  checked: boolean;
  disabled?: boolean;
  onSelect: () => void;
  title: string;
  body: string;
  about: string;
  aboutLabel: string;
}) {
  return (
    <div className="flex items-start gap-3 rounded-md border border-border p-3">
      <input
        type="radio"
        id={id}
        name="container-mode"
        className="mt-1"
        checked={checked}
        disabled={disabled}
        aria-describedby={`${id}-body ${id}-about`}
        onChange={onSelect}
      />
      <div className="min-w-0">
        <span className="flex items-center gap-1.5">
          <label
            htmlFor={id}
            className="block cursor-pointer text-sm font-medium text-foreground"
          >
            {title}
          </label>
          <span id={`${id}-about`} className="sr-only">
            {about}
          </span>
          <InfoHint label={aboutLabel} textId={`${id}-about`}>
            {about}
          </InfoHint>
        </span>
        <p id={`${id}-body`} className="hint">
          {body}
        </p>
      </div>
    </div>
  );
}

/**
 * Both switches are explained in full, because neither is guessable from its
 * name and getting one wrong is invisible until somebody opens a file and finds
 * either a container table on a warehousing job or no way to record the boxes
 * on a sea one.
 */
function ContainerCapture({
  serviceTypeId,
  captures,
  mode,
  onSaved,
  canEdit,
}: {
  serviceTypeId: string;
  captures: boolean;
  mode: "GROUPED" | "PER_BOX";
  onSaved: () => void;
  /** PUT /service-types/:id/containers is MOD-79 edit. Without it the card shows the setting and cannot change it. */
  canEdit: boolean;
}) {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function set(body: {
    captures_containers?: boolean;
    container_detail_mode?: "GROUPED" | "PER_BOX";
  }) {
    setBusy(true);
    setError(null);
    try {
      await api.configureServiceTypeContainers(serviceTypeId, body);
      onSaved();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3 rounded-md border border-border p-4">
      {/* Sibling, not child: see dialog.tsx. An ⓘ inside a heading joins its
          accessible name. */}
      <div className="flex items-center gap-1.5">
        <h4 className="text-sm font-medium text-foreground">
          {tr("Equipment on the File")}
        </h4>
        <InfoHint label={tr("About equipment on the file")}>
          {tr("Whether files of this service type record the containers they move.")}
        </InfoHint>
      </div>

      {/*
        The checkbox used to carry whichever of two paragraphs matched its
        state. Both said the same thing twice: the tick already tells you
        whether this is on, so the sentence that began "ON ..." was narrating
        a control the user was looking at. What it alone knew was the
        CONSEQUENCE, and that is what the ⓘ keeps.
      */}
      <span className="flex items-center gap-1.5">
        <Checkbox
          checked={captures}
          disabled={busy || !canEdit}
          onCheckedChange={(c: boolean) =>
            set({ captures_containers: c === true })
          }
          label={tr("This service moves containers")}
        />
        <InfoHint label={tr("About moving containers")}>
          {tr("On: the file carries its boxes, and every costing, quotation and document can read them. Off: no container table appears at all, which is right for air freight, representation mandates and most storage jobs.")}
        </InfoHint>
      </span>

      {captures && (
        <div className="space-y-2 border-t border-border pt-3">
          <p className="text-sm font-medium text-foreground">
            {tr("How much detail per container?")}
          </p>
          {/* Spelled out rather than labelled "Grouped / Per box", because the
              consequence (whether per-container charges are exact or estimated)
              is the actual decision being made, and the label alone does not
              convey it. The one line under each title IS that consequence; the
              worked example and the reasoning sit behind the ⓘ. */}
          <ModeChoice
            id="container-mode-grouped"
            checked={mode === "GROUPED"}
            disabled={busy || !canEdit}
            onSelect={() => set({ container_detail_mode: "GROUPED" })}
            title={tr("Counts by type")}
            body={tr("Fastest to enter. Per-box charges are estimated.")}
            about={tr("Record “3 × 40' HC, 2 × 20' Flat Rack”. Enough for anything charged per container type or per TEU. Charges that depend on each box's own dates, like demurrage and detention, can only be estimated across the group.")}
            aboutLabel={tr("About counts by type")}
          />
          <ModeChoice
            id="container-mode-per-box"
            checked={mode === "PER_BOX"}
            disabled={busy || !canEdit}
            onSelect={() => set({ container_detail_mode: "PER_BOX" })}
            title={tr("Counts by type, plus each container individually")}
            body={tr("More to type. Per-box charges are exact.")}
            about={tr("The same counts, and additionally each box's number, seal and dates. Never required to open a file: the numbers are filled in when the Bill of Lading arrives.")}
            aboutLabel={tr("About per-container detail")}
          />
        </div>
      )}

      {error && <ErrorState message={error} />}
    </div>
  );
}

/* ── The field table ───────────────────────────────────────────────────────── */

const DATA_TYPES: api.FieldDataType[] = [
  "TEXT",
  "TEXTAREA",
  "NUMBER",
  "INTEGER",
  "DATE",
  "DATETIME",
  "BOOLEAN",
  "SELECT",
  "MULTISELECT",
  "GEO_PLACE",
  "RATE_PROVIDER",
];

/** The types whose whole behaviour is their option list. */
const NEEDS_OPTIONS = (t: api.FieldDataType) =>
  t === "SELECT" || t === "MULTISELECT";

const FACET_ROLES: (api.FacetRole | "")[] = [
  "",
  "TRANSPORT_REF",
  "CONVEYANCE",
  "CARRIER",
  "ORIGIN",
  "DESTINATION",
  "ROUTE_VIA",
  // The door legs (0678) and the scheduled commitment (0679). They were in the
  // server's vocabulary and missing from this list, so the three roles the last
  // two migrations added could not be set from the screen that exists to set them.
  "COLLECTION",
  "FINAL_DELIVERY",
  "DEPARTURE_DATE",
  "ARRIVAL_DATE",
  "DELIVERY_DATE",
  "CARGO_DESC",
  "CARGO_WEIGHT",
  "CARGO_VOLUME",
  "CARGO_PACKAGES",
  "CARGO_MARKS",
  "CUSTODY_LOCATION",
  "CUSTODY_STATUS",
  "CUSTODY_IN",
  "CUSTODY_OUT",
  "INCOTERM",
  "CUSTOMS_REF",
  "CUSTOMS_REGIME",
  "SCOPE_SUMMARY",
  "COUNTERPARTY",
  "PERIOD_START",
  "PERIOD_END",
];

/**
 * A label typed in place and saved when the reader leaves the box or presses
 * Enter (ST-04).
 *
 * The input used to be held by the server's value, so every keystroke sent a
 * PATCH that disabled the input under the cursor, and clearing it to retype
 * sent an empty label the server refuses. It holds its own draft now; Escape
 * puts the saved value back, and a required label emptied and left goes back
 * to what it was rather than being sent.
 */
function LabelInput({
  value,
  label,
  required,
  onSave,
}: {
  value: string;
  label: string;
  required?: boolean;
  onSave: (next: string | null) => void;
}) {
  const [draft, setDraft] = React.useState(value);
  React.useEffect(() => setDraft(value), [value]);
  const commit = () => {
    const next = draft.trim();
    if (next === (value || "").trim()) return;
    if (!next && required) {
      setDraft(value);
      return;
    }
    onSave(next || null);
  };
  return (
    <Input
      aria-label={label}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commit();
        } else if (e.key === "Escape") {
          setDraft(value);
        }
      }}
    />
  );
}

type FieldRowProps = {
  field: api.ServiceTypeField;
  editable: boolean;
  /** The Actions column exists only for a role that may edit the form. */
  showActions: boolean;
  onPatch: (patch: Partial<api.ServiceTypeField>) => void;
  onRemove: () => void;
  /** Open the option editor. Available on a live version too, read-only — "what
   *  regimes does this service offer?" is asked far more often than it changes. */
  onEditOptions: () => void;
  busy: boolean;
};

/**
 * The cells of one field, built once and laid out twice: as a table row on a
 * computer and as a card on a phone (ST-19), so the two cannot drift.
 */
function fieldCells({ field, editable, onPatch, onRemove, onEditOptions, busy }: FieldRowProps) {
  const options = field.options_json || [];
  return {
    label: editable ? (
      <div className="space-y-1">
        <LabelInput
          label={tv("English label for {{key}}", { key: field.key })}
          value={field.label_en || ""}
          onSave={(next) => onPatch({ label_en: next })}
        />
        <LabelInput
          label={tv("French label for {{key}}", { key: field.key })}
          value={field.label_fr || ""}
          required
          onSave={(next) => next && onPatch({ label_fr: next })}
        />
      </div>
    ) : (
      <span className="text-sm">{localName(field.label_en, field.label_fr)}</span>
    ),
    type: (
      <span className="text-sm">
        {fieldTypeLabel(field.data_type)}
        {/*
          The option list hangs off the TYPE, because that is what it belongs to and
          where somebody looks for it. The count is on the button so a form with an
          empty dropdown is visible from the table rather than only when a file
          fails to fill it in.
        */}
        {NEEDS_OPTIONS(field.data_type) && (
          <Button
            size="sm"
            variant="ghost"
            className="ml-1 h-auto px-1.5 py-0.5"
            disabled={busy}
            onClick={onEditOptions}
          >
            {options.length === 0
              ? tr("No options yet")
              : options.length === 1
                ? tr("1 option")
                : tv("{{count}} options", { count: options.length })}
          </Button>
        )}
      </span>
    ),
    role: editable ? (
      <Select
        aria-label={tv("Meaning of {{key}}", { key: field.key })}
        value={field.facet_role || ""}
        onChange={(e) =>
          onPatch({
            facet_role: (e.target.value || null) as api.FacetRole | null,
          })
        }
        disabled={busy}
      >
        {FACET_ROLES.map((r) => (
          <option key={r || "none"} value={r}>
            {r ? facetRoleLabel(r) : tr("Not on the shared panel")}
          </option>
        ))}
      </Select>
    ) : (
      <span className="text-sm">{field.facet_role ? facetRoleLabel(field.facet_role) : "—"}</span>
    ),
    // Marks & Numbers is filled by the system on every service (OPS-02): there is
    // nothing to demand of a person, so there is no box to tick.
    required: field.is_readonly ? (
      <span className="inline-flex items-center gap-1 text-sm text-muted-foreground">
        {tr("Filled Automatically")}
        <InfoHint label={tr("About a field filled automatically")}>
          {tr("Filled by the system: the containers on the file, or its packages when it has none. Nobody types it.")}
        </InfoHint>
      </span>
    ) : (
      <Checkbox
        checked={field.is_required}
        disabled={!editable || busy}
        onCheckedChange={(c: boolean) => onPatch({ is_required: c === true })}
        label={<span className="sr-only">{tv("Required: {{key}}", { key: field.key })}</span>}
      />
    ),
    visible: (
      <Checkbox
        checked={field.is_client_visible}
        disabled={!editable || busy}
        onCheckedChange={(c: boolean) =>
          onPatch({ is_client_visible: c === true })
        }
        label={<span className="sr-only">{tv("Client-visible: {{key}}", { key: field.key })}</span>}
      />
    ),
    origin: field.is_system ? (
      <Pill tone="mute">{tr("Shipped")}</Pill>
    ) : (
      <Pill tone="blue">{trc("Yours", "field")}</Pill>
    ),
    action:
      editable && field.is_active ? (
        <Button size="sm" variant="ghost" onClick={onRemove} disabled={busy}>
          {field.is_system ? tr("Retire") : tr("Delete")}
        </Button>
      ) : null,
  };
}

function FieldRow(props: FieldRowProps) {
  const { field, showActions } = props;
  const c = fieldCells(props);
  return (
    <TR className={field.is_active ? undefined : "opacity-50"}>
      <TD className="num text-sm">{field.key}</TD>
      <TD>{c.label}</TD>
      <TD>{c.type}</TD>
      <TD>{c.role}</TD>
      <TD>{c.required}</TD>
      <TD>{c.visible}</TD>
      <TD>{c.origin}</TD>
      {showActions && <TD>{c.action}</TD>}
    </TR>
  );
}

/** The same field as a card, for a phone (ST-19). */
function FieldCard(props: FieldRowProps) {
  const { field } = props;
  const c = fieldCells(props);
  return (
    <RecordCard
      className={field.is_active ? undefined : "opacity-50"}
      title={<span className="num">{field.key}</span>}
      subtitle={props.editable ? undefined : localName(field.label_en, field.label_fr)}
      pills={c.origin}
      actions={props.showActions ? c.action : undefined}
    >
      <div className="mt-2 space-y-2 text-sm">
        {props.editable ? c.label : null}
        <div className="flex flex-wrap items-center gap-2">
          <span className="micro">{tr("Type")}</span>
          {c.type}
        </div>
        <div className="space-y-1">
          <span className="micro">{tr("Means")}</span>
          <div>{c.role}</div>
        </div>
        <div className="flex flex-wrap gap-4">
          <span className="flex items-center gap-1.5">
            {c.required}
            {!field.is_readonly && <span aria-hidden>{tr("Required")}</span>}
          </span>
          <span className="flex items-center gap-1.5">
            {c.visible}
            <span aria-hidden>{tr("Client Sees")}</span>
          </span>
        </div>
      </div>
    </RecordCard>
  );
}

/* ── The tab ───────────────────────────────────────────────────────────────── */

export function ServiceTypeFieldsTab({
  serviceTypeId,
  containers,
  onChanged,
}: {
  serviceTypeId: string;
  containers: {
    captures_containers: boolean;
    container_detail_mode: "GROUPED" | "PER_BOX";
  };
  onChanged?: () => void;
}) {
  const sets = useResource<api.ServiceTypeFieldSet[]>(
    () => api.listFieldSets(serviceTypeId),
    [serviceTypeId],
  );
  const [openId, setOpenId] = React.useState<string | null>(null);
  /** The field whose option list is open, by id — not the field object, so it
   *  cannot go stale against a reload that happens while the dialog is up. */
  const [optionsFor, setOptionsFor] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [confirm, confirmDialog] = useConfirm();

  const live = (sets.data || []).find((s) => s.is_active) || null;
  const selectedId =
    openId ||
    live?.service_type_field_set_id ||
    (sets.data || [])[0]?.service_type_field_set_id ||
    null;

  const detail = useResource<api.ServiceTypeFieldSet | null>(
    () =>
      selectedId
        ? api.getFieldSet(serviceTypeId, selectedId)
        : Promise.resolve(null),
    [serviceTypeId, selectedId],
  );

  const set = detail.data;
  // Every write on this tab is MOD-79 `edit` (service_type.routes.js: field-sets,
  // fields, publish, containers), and on LIVE only: TEST takes the form (OPS-01).
  const mayEdit = useLiveOnly(useCan("MOD-79"))("edit");
  const editable = !!set && !set.is_active && mayEdit;
  const optionsField =
    (set?.fields || []).find((f) => f.service_type_field_id === optionsFor) ||
    null;

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      detail.reload();
      sets.reload();
      onChanged?.();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  /**
   * Take a field off the draft, after saying what that does (ST-14). A shipped
   * field is retired (kept, switched off); a field the company added is deleted
   * from the draft. Neither touches the live version or a file already open.
   */
  async function removeField(f: api.ServiceTypeField, fieldSet: api.ServiceTypeFieldSet) {
    const name = localName(f.label_en, f.label_fr) || f.key;
    const ok = await confirm(
      f.is_system
        ? {
            title: tv("Retire {{name}}?", { name }),
            body: tv("Files created under version {{version}} once it is published will not ask for it. Values already recorded on files are kept, and the live version is not changed.", { version: fieldSet.version }),
            confirmLabel: tr("Retire Field"),
            destructive: true,
          }
        : {
            title: tv("Delete {{name}}?", { name }),
            body: tv("It is removed from draft version {{version}}. The live version and files already open are not changed.", { version: fieldSet.version }),
            confirmLabel: tr("Delete Field"),
            destructive: true,
          },
    );
    if (!ok) return;
    await run(() =>
      api.removeFieldFromSet(
        serviceTypeId,
        fieldSet.service_type_field_set_id,
        f.service_type_field_id,
      ),
    );
  }

  const rowProps = (f: api.ServiceTypeField, fieldSet: api.ServiceTypeFieldSet): FieldRowProps => ({
    field: f,
    editable,
    showActions: mayEdit,
    busy,
    onPatch: (patch) =>
      run(() =>
        api.updateFieldInSet(
          serviceTypeId,
          fieldSet.service_type_field_set_id,
          f.service_type_field_id,
          patch,
        ),
      ),
    onRemove: () => void removeField(f, fieldSet),
    onEditOptions: () => setOptionsFor(f.service_type_field_id),
  });

  if (sets.error) return <ErrorState message={sets.error} />;
  if (sets.loading) return <Skeleton className="h-48 w-full" />;

  return (
    <div className="space-y-5">
      <ContainerCapture
        serviceTypeId={serviceTypeId}
        captures={containers.captures_containers}
        mode={containers.container_detail_mode}
        onSaved={() => onChanged?.()}
        canEdit={mayEdit}
      />

      {!(sets.data || []).length ? (
        <EmptyState
          title={tr("No detail form yet")}
          hint={tr("Until a form is defined, files record only client, entity and carrier.")}
        />
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <Select
          aria-label={tr("Form version")}
          value={selectedId || ""}
          onChange={(e) => setOpenId(e.target.value)}
          className="max-w-xs"
        >
          {(sets.data || []).map((s) => (
            <option
              key={s.service_type_field_set_id}
              value={s.service_type_field_set_id}
            >
              {[
                `v${s.version}`,
                s.is_active ? tr("live") : tr("draft"),
                tv("{{count}} fields", { count: s.field_count ?? 0 }),
                s.dossier_count ? tv("{{count}} files", { count: s.dossier_count }) : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </option>
          ))}
        </Select>

        {mayEdit && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() =>
              run(async () => {
                const created = await api.createFieldSetVersion(
                  serviceTypeId,
                  live ? { from: live.service_type_field_set_id } : {},
                );
                setOpenId(created.service_type_field_set_id);
              })
            }
          >
            {live ? tr("New Version from Live") : tr("Create First Version")}
          </Button>
        )}

        {mayEdit && set && !set.is_active && (
          <Button
            size="sm"
            disabled={busy}
            onClick={() =>
              run(() =>
                api.publishFieldSet(
                  serviceTypeId,
                  set.service_type_field_set_id,
                ),
              )
            }
          >
            {tv("Publish v{{version}}", { version: set.version })}
          </Button>
        )}
      </div>

      {/* The live version's rule, said at the point it bites: a Read-only pill
          beside the version picker, its reason behind the ⓘ (ST-17). The
          Callout printed four sentences on every visit. */}
      {set?.is_active && (
        <span className="flex items-center gap-1.5">
          <Pill tone="mute">{tv("v{{version}} Is Live and Read-Only", { version: set.version })}</Pill>
          <InfoHint label={tr("About the live version")}>
            {tr("Every new file of this service type is created against this version. To change it, create a new version from it, edit that, and publish. Files already open keep the version they were created under.")}
          </InfoHint>
        </span>
      )}

      {error && <ErrorState message={error} />}

      {detail.loading && <Skeleton className="h-40 w-full" />}

      {set && (
        <>
          <ResponsiveList
            items={set.fields || []}
            renderItem={(f) => <FieldCard {...rowProps(f, set)} />}
          >
            <Table>
              <THead>
                <TR>
                  <TH>{tr("Key")}</TH>
                  <TH>{tr("Label")}</TH>
                  <TH>{tr("Type")}</TH>
                  {/* Sibling ⓘ, never inside the heading: its label would join
                      the column's name (ST-17, rule five). */}
                  <TH>
                    <span className="inline-flex items-center gap-1">
                      {tr("Means")}
                      <InfoHint label={tr("About what a field means")}>
                        {tr("How every document reads the field, whatever this service calls it: a Bill of Lading and an air waybill are both the transport document number.")}
                      </InfoHint>
                    </span>
                  </TH>
                  <TH>{tr("Required")}</TH>
                  <TH>
                    <span className="inline-flex items-center gap-1">
                      {tr("Client Sees")}
                      <InfoHint label={tr("About what the client sees")}>
                        {tr("Once it is filled, the field prints on the client's papers: quotation, invoice, credit note, receipts and delivery note. A few print on some of them only. The main ones also show in the client portal. A paper already issued does not change.")}
                      </InfoHint>
                    </span>
                  </TH>
                  <TH>{tr("Origin")}</TH>
                  {mayEdit && <TH>{tr("Actions")}</TH>}
                </TR>
              </THead>
              <TBody>
                {(set.fields || []).map((f) => (
                  <FieldRow key={f.service_type_field_id} {...rowProps(f, set)} />
                ))}
              </TBody>
            </Table>
          </ResponsiveList>

          {editable && (
            <NewFieldForm
              busy={busy}
              onAdd={(body) =>
                run(() =>
                  api.addFieldToSet(
                    serviceTypeId,
                    set.service_type_field_set_id,
                    body,
                  ),
                )
              }
            />
          )}

          {confirmDialog}

          {optionsField && (
            <FieldOptionsDialog
              open
              // The customs regimes are one list for every service, kept in the dictionary.
              editable={editable && optionsField.facet_role !== "CUSTOMS_REGIME"}
              shared={optionsField.facet_role === "CUSTOMS_REGIME"}
              busy={busy}
              fieldKey={optionsField.key}
              fieldLabel={localName(optionsField.label_en, optionsField.label_fr)}
              options={optionsField.options_json || []}
              onClose={() => setOptionsFor(null)}
              onSave={(options_json) => {
                setOptionsFor(null);
                run(() =>
                  api.updateFieldInSet(
                    serviceTypeId,
                    set.service_type_field_set_id,
                    optionsField.service_type_field_id,
                    { options_json },
                  ),
                );
              }}
            />
          )}
        </>
      )}
    </div>
  );
}

/** Adding a field to a DRAFT. The key is immutable once created — it is the
 *  property values are stored under — so it is asked for here and never again. */
function NewFieldForm({
  onAdd,
  busy,
}: {
  onAdd: (
    body: Partial<api.ServiceTypeField> & { key: string; label_fr: string },
  ) => void;
  busy: boolean;
}) {
  const [key, setKey] = React.useState("");
  // Both names, asked for (ST-11). One label used to be sent as BOTH, so a
  // field added in English printed English on every French document.
  const [label, setLabel] = React.useState("");
  const [labelFr, setLabelFr] = React.useState("");
  const [type, setType] = React.useState<api.FieldDataType>("TEXT");
  const [group, setGroup] = React.useState("DETAILS");
  const [role, setRole] = React.useState<api.FacetRole | "">("");
  /**
   * A new dropdown's options, collected BEFORE it is created.
   *
   * This form offered SELECT in its type list and sent no options, and the server
   * refuses a SELECT with an empty list — so adding one always failed with a 422
   * and there was no way to get past it. A dropdown is its option list; asking for
   * the list is not an extra step, it is the step that was missing.
   */
  const [options, setOptions] = React.useState<api.FieldOption[]>([]);
  const [optionsOpen, setOptionsOpen] = React.useState(false);

  const slug = key
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  const optionsNeeded = NEEDS_OPTIONS(type);
  const optionsOk = !optionsNeeded || optionProblems(options).length === 0;
  const ok =
    /^[a-z][a-z0-9_]*$/.test(slug) &&
    slug.length >= 2 &&
    labelFr.trim().length > 0 &&
    optionsOk;

  return (
    <div className="space-y-3 rounded-md border border-border p-4">
      <h4 className="text-sm font-medium text-foreground">{tr("Add a Field")}</h4>
      <div className="grid gap-3 sm:grid-cols-12">
        <Field
          label={tr("Key")}
          required
          className="sm:col-span-3"
          about={tr("Permanent: values are stored under it.")}
        >
          <Input
            value={key}
            onChange={(e) => setKey(e.target.value)}
            placeholder="booking_ref"
          />
        </Field>
        <Field label={tr("Label (EN)")} className="sm:col-span-3">
          <Input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Booking reference" // @french:keep the sample for the English label
          />
        </Field>
        <Field label={tr("Label (FR)")} required className="sm:col-span-3">
          <Input
            value={labelFr}
            onChange={(e) => setLabelFr(e.target.value)}
            placeholder="Référence de réservation" // @french:keep the sample for the French label
          />
        </Field>
        <Field label={tr("Type")} className="sm:col-span-3">
          <Select
            value={type}
            onChange={(e) => setType(e.target.value as api.FieldDataType)}
          >
            {DATA_TYPES.map((t) => (
              <option key={t} value={t}>
                {fieldTypeLabel(t)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={tr("Section")} className="sm:col-span-3">
          <Input
            value={group}
            onChange={(e) => setGroup(e.target.value.toUpperCase())}
          />
        </Field>
        <Field label={tr("Means")} className="sm:col-span-3">
          <Select
            value={role}
            onChange={(e) => setRole(e.target.value as api.FacetRole | "")}
          >
            {FACET_ROLES.map((r) => (
              <option key={r || "none"} value={r}>
                {r ? facetRoleLabel(r) : tr("Not on the shared panel")}
              </option>
            ))}
          </Select>
        </Field>
      </div>

      {optionsNeeded && (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => setOptionsOpen(true)}
          >
            {options.length
              ? options.length === 1
                ? tr("Edit 1 Option")
                : tv("Edit {{count}} Options", { count: options.length })
              : tr("Set the Options")}
          </Button>
          {!optionsOk && (
            <span className="micro text-muted-foreground">
              {tr("A dropdown needs its options before it can be added.")}
            </span>
          )}
        </div>
      )}

      <Button
        size="sm"
        disabled={!ok || busy}
        onClick={() => {
          onAdd({
            key: slug,
            label_fr: labelFr.trim(),
            ...(label.trim() ? { label_en: label.trim() } : {}),
            data_type: type,
            group_code: group || "DETAILS",
            facet_role: (role || null) as api.FacetRole | null,
            ...(optionsNeeded ? { options_json: options } : {}),
          });
          setKey("");
          setLabel("");
          setLabelFr("");
          setRole("");
          setOptions([]);
        }}
      >
        {tr("Add Field")}
      </Button>
      {key && !/^[a-z][a-z0-9_]*$/.test(slug) && (
        <p className="micro text-muted-foreground">
          {tv("A key is snake_case and at least two characters: “{{key}}” becomes “{{slug}}”.", { key, slug: slug || "…" })}
        </p>
      )}

      {optionsOpen && (
        <FieldOptionsDialog
          open
          editable
          fieldKey={slug || "new_field"}
          fieldLabel={label.trim() || labelFr.trim() || tr("new field")}
          options={options}
          onClose={() => setOptionsOpen(false)}
          onSave={(next) => {
            setOptions(next);
            setOptionsOpen(false);
          }}
        />
      )}
    </div>
  );
}
