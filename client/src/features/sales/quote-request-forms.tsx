/**
 * Quote request — write surfaces.
 *
 * The modal:
 *   - QuoteRequestForm: create / edit. All logistics-scope fields. A won or
 *     lost request cannot be edited — the service rejects it and the form
 *     just won't be openable from the list (the row hides the Edit button).
 *
 * ConvertToOpportunityModal left with the opportunity (Sales lean revamp,
 * PR 2): the request IS the deal, and it is won, not converted.
 *
 * Plus AttachmentsPanel, which only appears once the request has been saved:
 * an attachment is linked to a row, and there is nothing to link it to while
 * the form is still a draft in the browser. The upload posts the file itself,
 * not a vault id — the server stores the bytes and writes the link in one
 * transaction, and deletes the stored object if that transaction rolls back,
 * so a failed upload leaves nothing behind on either side.
 */

import * as React from "react";
import { quoteRequest, emailDomain } from "@shared";
import { tr } from "@/lib/i18n";
import { serverWords } from "@/lib/server-words";
import { ApiError, tenant, tenantWithProgress } from "@/lib/api-client";
import { FilePicker } from "@/components/ui/image-upload";
import { UploadProgress } from "@/components/ui/upload-progress";
import { useUpload } from "@/lib/use-upload";
import { fileToDataUrl } from "@/lib/image-compress";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { CurrencySelect } from "@/components/currency-select";
import { EntityPicker } from "@/components/entity-picker";
import { Modal, Field } from "@/components/ui/modal";
import { Select, type SelectOption } from "@/components/ui/select";
import { SearchSelect } from "@/components/ui/search-select";
import { ConfirmDialog } from "@/components/ui/dialog";
import { ErrorState } from "@/components/ui/states";
import { Pill } from "@/components/ui/pill";
import { VaultPreviewDialog, type VaultPreviewDocument } from "@/components/vault-preview-dialog";
import { errMsg, useResource, type Row } from "@/lib/use-resource";
import { useSeedOnOpen } from "@/lib/use-seed-on-open";
import {
  CHANNELS,
  DURATIONS,
  cardLabel,
  channelLabel,
  clientMatch,
  documentKindLabel,
  durationLabel,
  flowLabel,
  hinterlandLabel,
  quoteServices,
  serviceNameOf,
  type ClientMatch,
  type QuoteServiceOption,
} from "@/lib/quote-request-api";
import { withClears } from "@/lib/clear-on-edit";
import { useCan, useCanUseModule } from "@/lib/route-access";
import { DoorPicker } from "@/components/operations/door-picker";
import { PlacePicker } from "@/components/operations/place-picker";
import type { GeoPlace } from "@/lib/operations-api";
import { endLabel, portKindOf, type PortKind, type RouteEnd } from "./request-port-labels";
import { dateFmt } from "@/lib/format";
import { listDictRefs, type DictRef } from "@/lib/masterdata-api";
import { searchWords, typeLabel } from "@/lib/container-types";
import { containersOf, incotermText, type RequestContainer } from "./request-facts";

/**
 * What an edit may empty: the boxes the form shows, every one a nullable
 * column (`staffUpdate` takes null for each). The Incoterm is NOT NULL and the
 * value and service carry their own null handling, so none of those is here.
 */
const QUOTE_REQUEST_CLEARABLE = [
  "requester_name",
  "requester_company",
  "requester_email",
  "requester_phone",
  "origin_location",
  "destination_location",
  "collection_location",
  "delivery_location",
  "warehouse_location",
  "warehouse_duration",
  "estimated_weight",
  "package_count",
  "volume_cbm",
  "cargo_description",
  "title",
] as const;

/** The order the service picker groups by — the wizard's cards, then "Other services". */
const CARD_ORDER = ["SEA", "AIR", "RAIL", "ROAD", "STORAGE", "CUSTOMS", "OTHER"];

export type QuoteRequestInitial = {
  requester_name?: string | null;
  requester_company?: string | null;
  requester_email?: string | null;
  requester_phone?: string | null;
  cargo_description?: string | null;
  /** The client the request is for — "New quote request" on the Client 360, or a mail conversion's match. */
  client_id?: string | null;
  client_name?: string | null;
  intake_channel?: string | null;
  /** The company row the request sits on (Leads › New Request). */
  lead_id?: string | null;
};

/**
 * The services as the picker's options: grouped by card (Sea, Air, … then
 * Other services), each with its flow underneath — "a picker with a popover"
 * (meeting 6, item 2.1), over the tenant's own service types rather than the
 * ten keys this form used to hard-code.
 */
function serviceOptions(services: QuoteServiceOption[]): SelectOption[] {
  const order = (c: string) => (CARD_ORDER.indexOf(c) === -1 ? 99 : CARD_ORDER.indexOf(c));
  return [...services]
    .sort((a, b) => order(a.card) - order(b.card) || serviceNameOf(a).localeCompare(serviceNameOf(b)))
    .map((sv) => ({
      value: sv.service_type_id,
      label: serviceNameOf(sv),
      text: serviceNameOf(sv),
      hint: flowLabel(sv.flow) || undefined,
      group: cardLabel(sv.card),
    }));
}

/** The pick one end sends: the place's id when it is not the one already linked. */
function placePick(end: RouteEnd, place: GeoPlace | null, editing: Row | null): Record<string, unknown> {
  const linked = editing?.[`${end}_place_id`] || null;
  // A row read without its places cannot say whether the link changed.
  if (editing && !(`${end}_place` in editing)) return {};
  if (place) return place.geo_place_id === linked ? {} : { [`${end}_place`]: { geo_place_id: place.geo_place_id } };
  return linked ? { [`${end}_place`]: null } : {};
}

const PORTS_AND_AIRPORTS: PortKind[] = ["SEAPORT", "AIRPORT"];

/**
 * One end of the route. On a sea or air service it is a port, searched in the
 * library, and may be kept as typed until somebody confirms it (PRT-05). While no
 * service is chosen it searches the ports and the airports together. On any other
 * service it is a town, written in.
 */
function RouteEndField({
  kind,
  noService,
  end,
  text,
  place,
  onChange,
  error,
  clientId,
}: {
  kind: PortKind | null;
  noService: boolean;
  end: RouteEnd;
  text: string;
  place: GeoPlace | null;
  onChange: (text: string, place: GeoPlace | null) => void;
  error?: string;
  /** Whose places a road end offers first. */
  clientId: string;
}) {
  const canCreate = useCanUseModule("MOD-29");
  const label = endLabel(kind, end);
  if (!kind && !noService) {
    return (
      <Field label={label} error={error} data-field={`${end}_place`}>
        <DoorPicker value={text || null} label={label} clientId={clientId} onSelect={({ name }) => onChange(name, null)} onClear={() => onChange("", null)} />
      </Field>
    );
  }
  return (
    <Field label={label} error={error} data-field={`${end}_place`}>
      <PlacePicker
        label={label}
        placeholder={!kind ? tr("Search a port or an airport") : kind === "AIRPORT" ? tr("Search the airport") : tr("Search the port")}
        value={text || null}
        place={place}
        kinds={kind ? [kind] : PORTS_AND_AIRPORTS}
        canCreate={canCreate}
        onSelect={({ name, place: picked }) => onChange(name, picked)}
        onTyped={(typed) => onChange(typed, null)}
      />
    </Field>
  );
}

const fieldError = (errors: Record<string, string[] | undefined>, k: string) =>
  errors[k] && errors[k]!.length ? errors[k]![0] : undefined;

export function QuoteRequestForm({
  open,
  editing,
  initial,
  onClose,
  onSaved,
}: {
  open: boolean;
  editing: Row | null;
  /** Seed for a NEW request (mail conversion, Client 360). Ignored when `editing` is set. */
  initial?: QuoteRequestInitial | null;
  onClose: () => void;
  /** Receives the created request's id on POST, so callers can link back to it. */
  onSaved: (id?: string | null) => void;
}) {
  const services = useResource(() => (open ? quoteServices() : Promise.resolve([] as QuoteServiceOption[])), [open]);
  const [requesterName, setRequesterName] = React.useState("");
  const [requesterCompany, setRequesterCompany] = React.useState("");
  const [requesterEmail, setRequesterEmail] = React.useState("");
  const [requesterPhone, setRequesterPhone] = React.useState("");
  const [intakeChannel, setIntakeChannel] = React.useState("MANUAL");
  const [clientId, setClientId] = React.useState("");
  const [clientName, setClientName] = React.useState("");
  const [serviceTypeId, setServiceTypeId] = React.useState("");
  const [hinterland, setHinterland] = React.useState("");
  const [origin, setOrigin] = React.useState("");
  // The doors either side of the main leg (14220) — where we collect and
  // where we deliver. Blank on a port-to-port request.
  const [collection, setCollection] = React.useState("");
  const [delivery, setDelivery] = React.useState("");
  const [destination, setDestination] = React.useState("");
  // The verified places behind the two ends, when they are ports (PRT-05).
  const [originPlace, setOriginPlace] = React.useState<GeoPlace | null>(null);
  const [destinationPlace, setDestinationPlace] = React.useState<GeoPlace | null>(null);
  const [warehouseLocation, setWarehouseLocation] = React.useState("");
  const [warehouseDuration, setWarehouseDuration] = React.useState("");
  const [weight, setWeight] = React.useState("");
  // 15610 (E2E-18): packages, volume and, for sea freight, the containers.
  const [packages, setPackages] = React.useState("");
  const [volume, setVolume] = React.useState("");
  const [containers, setContainers] = React.useState<RequestContainer[]>([]);
  const [projectCargo, setProjectCargo] = React.useState(false);
  const [cargo, setCargo] = React.useState("");
  // "To be determined", never a silent FOB (meeting 6, item 2.3).
  const [incoterm, setIncoterm] = React.useState("TBD");
  // 14511: the deal the request carries, what it is called and what it is worth.
  const [title, setTitle] = React.useState("");
  const [value, setValue] = React.useState("");
  const [currency, setCurrency] = React.useState("XAF");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [errors, setErrors] = React.useState<Record<string, string[] | undefined>>({});
  const [match, setMatch] = React.useState<ClientMatch | null>(null);
  // Which of our companies the request is for. On a new one, asked only when the
  // server cannot tell: several of them, none the main one, and a lead that names
  // none (E2E-68). On an edit, shown whenever there are several (27/12/2026).
  const [entityId, setEntityId] = React.useState<string | null>(null);
  const [asksEntity, setAsksEntity] = React.useState(false);
  const body = React.useRef<HTMLDivElement>(null);
  const at = (k: string) => ({ "data-field": k, error: fieldError(errors, k) });

  // A refusal is brought to the reader: the first box it names, else its words.
  React.useEffect(() => {
    const field = Object.keys(errors).find((k) => errors[k]?.length);
    if (!field && !error) return;
    const place = body.current?.querySelector<HTMLElement>(field ? `[data-field="${field}"]` : "[data-refusal]");
    place?.scrollIntoView?.({ block: "center" });
    // The box itself, not the ⓘ beside its name.
    const boxes = place ? [...place.querySelectorAll<HTMLElement>("input, select, textarea, button")] : [];
    boxes.find((b) => !place?.firstElementChild?.contains(b))?.focus();
  }, [errors, error]);

  useSeedOnOpen(open, editing?.quote_request_id as string | undefined, () => {
    const seed = (v: unknown, fb: unknown) =>
      v !== null && v !== undefined && v !== "" ? String(v) : fb !== null && fb !== undefined && fb !== "" ? String(fb) : "";
    setRequesterName(seed(editing?.requester_name, initial?.requester_name));
    setRequesterCompany(seed(editing?.requester_company, initial?.requester_company));
    setRequesterEmail(seed(editing?.requester_email, initial?.requester_email));
    setRequesterPhone(seed(editing?.requester_phone, initial?.requester_phone));
    setIntakeChannel(seed(editing?.intake_channel, initial?.intake_channel) || "MANUAL");
    setClientId(seed(editing?.client_id, initial?.client_id));
    setClientName(seed(editing?.client_name, initial?.client_name));
    setServiceTypeId(editing?.service_type_id ? String(editing.service_type_id) : "");
    setHinterland(editing?.hinterland_direction ? String(editing.hinterland_direction) : "");
    setOrigin(editing?.origin_location ? String(editing.origin_location) : "");
    setCollection(editing?.collection_location ? String(editing.collection_location) : "");
    setDelivery(editing?.delivery_location ? String(editing.delivery_location) : "");
    setDestination(editing?.destination_location ? String(editing.destination_location) : "");
    setOriginPlace((editing?.origin_place as GeoPlace | null) || null);
    setDestinationPlace((editing?.destination_place as GeoPlace | null) || null);
    setWarehouseLocation(editing?.warehouse_location ? String(editing.warehouse_location) : "");
    setWarehouseDuration(editing?.warehouse_duration ? String(editing.warehouse_duration) : "");
    setWeight(editing?.estimated_weight != null ? String(editing.estimated_weight) : "");
    setPackages(editing?.package_count != null ? String(editing.package_count) : "");
    setVolume(editing?.volume_cbm != null ? String(editing.volume_cbm) : "");
    setContainers(containersOf(editing?.containers));
    setProjectCargo(Boolean(editing?.project_cargo_flag));
    setCargo(seed(editing?.cargo_description, initial?.cargo_description));
    setIncoterm(editing?.incoterm ? String(editing.incoterm) : "TBD");
    setTitle(editing?.title ? String(editing.title) : "");
    setValue(editing?.estimated_value != null ? String(editing.estimated_value) : "");
    setCurrency(editing?.currency ? String(editing.currency) : "XAF");
    setError(null);
    setErrors({});
    setMatch(null);
    setEntityId(editing?.entity_id ? String(editing.entity_id) : null);
    setAsksEntity(Boolean(editing?.several_companies));
  });

  const list = services.data || [];
  const service = list.find((x) => x.service_type_id === serviceTypeId) || null;
  const portKind = portKindOf(service?.card);
  // Containers are asked on a sea service, or on any request that already has some.
  const asksContainers = service?.card === "SEA" || containers.length > 0;
  const boxTypes = useResource(
    () => (open && asksContainers ? listDictRefs("CONTAINER_TYPE") : Promise.resolve([] as DictRef[])),
    [open, asksContainers],
  );
  // A request converted or closed keeps the client it had (shared rule).
  const relinkable = quoteRequest.canRelink(editing ? String(editing.stage || "") : "NEW");
  // Priced, quoted or open as a file, it carries that company's number and letterhead: it stays.
  const companyHeld = Boolean(editing?.company_held_by);

  /**
   * The client a requester's address belongs to (owner decision Q5): an exact
   * contact first, then the company domain — never Gmail. Offered in one tap,
   * never applied by itself.
   */
  React.useEffect(() => {
    if (!open || clientId || !relinkable) return;
    const email = requesterEmail.trim();
    if (!emailDomain.domainOf(email)) {
      setMatch(null);
      return;
    }
    let live = true;
    const h = window.setTimeout(() => {
      clientMatch(email)
        .then((m) => live && setMatch(m))
        .catch(() => live && setMatch(null));
    }, 350);
    return () => {
      live = false;
      window.clearTimeout(h);
    };
  }, [open, clientId, requesterEmail, relinkable]);

  /** The terms the chosen service offers, "To be determined", and a legacy value kept as it is. */
  const termOptions = React.useMemo(() => {
    const codes = service ? service.incoterms.map((i) => i.code) : [];
    const out = ["TBD", ...codes];
    if (service && service.enquiry_shape !== "ROUTE") out.push("N/A");
    if (incoterm && !out.includes(incoterm)) out.push(incoterm);
    return out;
  }, [service, incoterm]);

  function pickService(id: string) {
    setServiceTypeId(id);
    const next = list.find((x) => x.service_type_id === id);
    if (!next || next.flow !== "HINTERLAND") setHinterland("");
    // A seaport is no answer once the service is an air one: its name stays in
    // the box, to be confirmed as an airport.
    const nextKind = portKindOf(next?.card);
    if (nextKind && originPlace && originPlace.kind !== nextKind) setOriginPlace(null);
    if (nextKind && destinationPlace && destinationPlace.kind !== nextKind) setDestinationPlace(null);
    // A term the new service does not offer goes back to "to be determined".
    if (next && incoterm !== "TBD" && !next.incoterms.some((i) => i.code === incoterm)) setIncoterm(next.enquiry_shape === "ROUTE" ? "TBD" : "N/A");
  }

  async function save() {
    setBusy(true);
    setError(null);
    setErrors({});
    const built: Record<string, unknown> = {
      requester_name: requesterName || undefined,
      requester_company: requesterCompany || undefined,
      requester_email: requesterEmail || undefined,
      requester_phone: requesterPhone || undefined,
      intake_channel: intakeChannel,
      ...(relinkable ? { client_id: clientId || null } : {}),
      service_type_id: serviceTypeId || (editing?.service_type_id ? null : undefined),
      hinterland_direction: service?.flow === "HINTERLAND" ? hinterland || null : null,
      origin_location: origin || undefined,
      destination_location: destination || undefined,
      // Only a place that names what the box reads, and only when it changed.
      ...placePick("origin", originPlace, editing),
      ...placePick("destination", destinationPlace, editing),
      collection_location: collection || undefined,
      delivery_location: delivery || undefined,
      warehouse_location: warehouseLocation || undefined,
      warehouse_duration: warehouseDuration || undefined,
      estimated_weight: weight ? Number(weight) : undefined,
      package_count: packages.trim() ? Number(packages) : undefined,
      volume_cbm: volume.trim() ? Number(volume) : undefined,
      // Only what is complete: a line with no type or no count is not equipment.
      ...(asksContainers || editing ? { containers: containers.filter((c) => c.container_type_ref_id && c.qty > 0) } : {}),
      project_cargo_flag: projectCargo,
      cargo_description: cargo || undefined,
      incoterm,
      title: title.trim() || undefined,
      estimated_value: value.trim() === "" ? (editing?.estimated_value != null ? null : undefined) : Number(value),
      currency: value.trim() === "" ? undefined : currency.trim() || undefined,
      ...(!editing && initial?.lead_id ? { lead_id: initial.lead_id } : {}),
      ...(entityId && entityId !== (editing?.entity_id || null) ? { entity_id: entityId } : {}),
    };
    // On an edit, a box the desk emptied is sent as null, or the PATCH would
    // keep the old value (see clear-emptied.ts).
    const payload = withClears(built, editing, QUOTE_REQUEST_CLEARABLE);
    // The API's own shape (@shared quoteRequest), so a field it refuses is
    // named here rather than learned from a 422 after Save.
    const parsed = (editing ? quoteRequest.staffUpdate : quoteRequest.staffCreate).safeParse(payload);
    if (!parsed.success) {
      setErrors(parsed.error.flatten().fieldErrors as Record<string, string[] | undefined>);
      setBusy(false);
      return;
    }
    try {
      let id: string | null = null;
      if (editing?.quote_request_id) {
        await tenant(`/quote-requests/${editing.quote_request_id}`, { method: "PATCH", body: payload });
        id = String(editing.quote_request_id);
      } else {
        const row = await tenant<{ quote_request_id?: string }>(`/quote-requests`, { method: "POST", body: payload });
        id = row?.quote_request_id || null;
      }
      onSaved(id);
      onClose();
    } catch (e) {
      if (e instanceof ApiError && e.fields && "entity_id" in (e.fields as Record<string, unknown>)) {
        setAsksEntity(true);
        // On an edit the server says why it may not move; on a new one the question itself is the answer.
        setErrors({ entity_id: [editing ? serverWords(e.message) : tr("Choose the Corporate Entity this company deals with.")] });
      } else {
        setError(errMsg(e));
      }
    } finally {
      setBusy(false);
    }
  }

  const suggestion = match?.suggestion || null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? `${tr("Edit")} ${editing.public_ref || tr("request")}` : tr("Capture Quote Request")}
      description={tr("The logistics scope of a request for a quote, the service it asks for, and the client it is for.")}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            {tr("Cancel")}
          </Button>
          <Button onClick={save} loading={busy}>
            {editing ? tr("Save Changes") : tr("Capture Request")}
          </Button>
        </div>
      }
    >
      <div ref={body} className="grid gap-3 sm:grid-cols-2">
        {error ? (
          <div data-refusal className="sm:col-span-2">
            <ErrorState message={error} />
          </div>
        ) : null}
        {asksEntity ? (
          <div className="sm:col-span-2">
            <Field
              label={tr("Corporate Entity")}
              required
              about={
                companyHeld
                  ? tr("This request already has a costing, a quotation or an operations file, so its company no longer changes.")
                  : tr("Your company that deals with this one. Its name and letterhead go on the quotation.")
              }
              {...at("entity_id")}
            >
              {companyHeld ? (
                <Input value={String(editing?.entity_name || "")} readOnly disabled aria-label={tr("Corporate Entity")} />
              ) : (
                <EntityPicker
                  value={entityId}
                  onChange={(id) => {
                    setEntityId(id);
                    setErrors({});
                  }}
                  label={tr("Corporate Entity")}
                  allowEmpty={false}
                />
              )}
            </Field>
          </div>
        ) : null}
        <div className="sm:col-span-2">
          <Field
            label={tr("Client")}
            about={relinkable ? tr("A request tied to a client appears in their portal, and their account manager owns it.") : tr("A converted or closed request keeps the client it had.")}
            {...at("client_id")}
          >
            <div className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <SearchSelect
                  path="/clients"
                  label={tr("Client")}
                  value={clientName}
                  placeholder={tr("Search clients…")}
                  disabled={!relinkable}
                  getKey={(r) => String(r.client_id)}
                  getLabel={(r) => String(r.name || "")}
                  onSelect={(r) => {
                    setClientId(String(r.client_id));
                    setClientName(String(r.name || ""));
                    if (!requesterCompany) setRequesterCompany(String(r.name || ""));
                  }}
                />
              </div>
              {clientId && relinkable ? (
                // @access:open clears the Client field of this form; nothing is written until the form is saved
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setClientId("");
                    setClientName("");
                  }}
                >
                  {tr("Unlink")}
                </Button>
              ) : null}
            </div>
            {!clientId && suggestion ? (
              <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                <span className="text-muted-foreground">
                  {suggestion.matched_on === "DOMAIN" ? tr("Same company domain as") : tr("This address belongs to")}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setClientId(suggestion.client_id);
                    setClientName(suggestion.name);
                    if (!requesterCompany) setRequesterCompany(suggestion.name);
                  }}
                >
                  {`${tr("Link to")} ${suggestion.name}`}
                </Button>
              </div>
            ) : !clientId && match?.public_webmail ? (
              <p className="micro mt-1">{tr("A public webmail address, so no client is suggested from its domain.")}</p>
            ) : null}
          </Field>
        </div>
        <div className="sm:col-span-2">
          <Field label={tr("Title")} {...at("title")}>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={255} />
          </Field>
        </div>
        <Field label={tr("Estimated Value")} {...at("estimated_value")}>
          <Input type="number" inputMode="decimal" min={0} step="0.01" value={value} onChange={(e) => setValue(e.target.value)} />
        </Field>
        <Field label={tr("Currency")} {...at("currency")}>
          <CurrencySelect value={currency} allowEmpty={false} onChange={setCurrency} />
        </Field>
        <Field label={tr("Requester Name")}>
          <Input autoComplete="on" name="contact_name" value={requesterName} onChange={(e) => setRequesterName(e.target.value)} />
        </Field>
        <Field label={tr("Requester Company")}>
          <Input value={requesterCompany} onChange={(e) => setRequesterCompany(e.target.value)} />
        </Field>
        <Field label={tr("Email")} {...at("requester_email")}>
          <Input type="email" value={requesterEmail} onChange={(e) => setRequesterEmail(e.target.value)} />
        </Field>
        <Field label={tr("Phone")}>
          <Input type="tel" value={requesterPhone} onChange={(e) => setRequesterPhone(e.target.value)} />
        </Field>
        <Field label={tr("Intake Channel")} {...at("intake_channel")}>
          <Select value={intakeChannel} onChange={(e) => setIntakeChannel(e.target.value)}>
            {CHANNELS.map((c) => (
              <option key={c} value={c}>
                {channelLabel(c)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={tr("Service")} {...at("service_type_id")}>
          <Select
            value={serviceTypeId}
            onValueChange={pickService}
            placeholder={services.loading ? tr("Loading…") : tr("Choose a service")}
            options={serviceOptions(list)}
            aria-label={tr("Service")}
          />
          {!serviceTypeId && editing?.service_category ? (
            <p className="micro mt-1">{`${tr("Filed as")} “${String(editing.service_category)}”`}</p>
          ) : null}
        </Field>
        {service?.flow === "HINTERLAND" ? (
          <Field label={tr("Hinterland Direction")} {...at("hinterland_direction")}>
            <Select value={hinterland} onChange={(e) => setHinterland(e.target.value)}>
              <option value="">{tr("Not known yet")}</option>
              <option value="INTO">{hinterlandLabel("INTO")}</option>
              <option value="OUT_OF">{hinterlandLabel("OUT_OF")}</option>
            </Select>
          </Field>
        ) : null}
        <Field label={tr("Incoterm")} required {...at("incoterm")} about={service ? undefined : tr("Choose the service first: it decides which terms are offered.")}>
          <Select value={incoterm} onChange={(e) => setIncoterm(e.target.value)}>
            {termOptions.map((c) => (
              <option key={c} value={c}>
                {incotermText(c)}
              </option>
            ))}
          </Select>
        </Field>
        <RouteEndField clientId={clientId} kind={portKind} noService={!serviceTypeId} end="origin" text={origin} place={originPlace} onChange={(t, p) => { setOrigin(t); setOriginPlace(p); }} error={fieldError(errors, "origin_place")} />
        <RouteEndField clientId={clientId} kind={portKind} noService={!serviceTypeId} end="destination" text={destination} place={destinationPlace} onChange={(t, p) => { setDestination(t); setDestinationPlace(p); }} error={fieldError(errors, "destination_place")} />
        <Field label={tr("Place of Collection")} about={tr("Door to door: where we collect before the main leg.")}>
          <DoorPicker value={collection || null} label={tr("Place of Collection")} clientId={clientId} onSelect={({ name }) => setCollection(name)} onClear={() => setCollection("")} />
        </Field>
        <Field label={tr("Place of Delivery")} about={tr("Door to door: where we deliver after the main leg.")}>
          <DoorPicker value={delivery || null} label={tr("Place of Delivery")} clientId={clientId} onSelect={({ name }) => setDelivery(name)} onClear={() => setDelivery("")} />
        </Field>
        <Field label={tr("Warehouse Location")}>
          <Input value={warehouseLocation} onChange={(e) => setWarehouseLocation(e.target.value)} />
        </Field>
        <Field label={tr("Warehouse Duration")}>
          <Select value={warehouseDuration} onChange={(e) => setWarehouseDuration(e.target.value)}>
            <option value="">{tr("Select…")}</option>
            {DURATIONS.map((d) => (
              <option key={d} value={d}>
                {durationLabel(d)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={tr("Estimated Weight (Kg)")} {...at("estimated_weight")}>
          <Input type="number" step="0.01" value={weight} onChange={(e) => setWeight(e.target.value)} />
        </Field>
        <Field label={tr("Package Count")} {...at("package_count")}>
          <Input type="number" inputMode="numeric" min={0} step="1" value={packages} onChange={(e) => setPackages(e.target.value)} />
        </Field>
        {/* @prose:keep m³ is a unit symbol, written lower case in any title */}
        <Field label={tr("Volume (m³)")} {...at("volume_cbm")}>
          <Input type="number" inputMode="decimal" min={0} step="0.001" value={volume} onChange={(e) => setVolume(e.target.value)} />
        </Field>
        {asksContainers ? (
          <div className="sm:col-span-2">
            <ContainersField
              value={containers}
              onChange={setContainers}
              types={boxTypes.data || []}
              loading={boxTypes.loading}
              error={fieldError(errors, "containers")}
            />
          </div>
        ) : null}
        <Field label={tr("Project Cargo")}>
          <Select value={projectCargo ? "yes" : "no"} onChange={(e) => setProjectCargo(e.target.value === "yes")}>
            <option value="no">{tr("No")}</option>
            <option value="yes">{tr("Yes")}</option>
          </Select>
        </Field>
        <div className="sm:col-span-2">
          <Field label={tr("Cargo Description")} about={tr("Up to 5000 characters.")} {...at("cargo_description")}>
            <Textarea rows={3} value={cargo} onChange={(e) => setCargo(e.target.value)} />
          </Field>
        </div>
      </div>

      {editing ? <AttachmentsPanel requestId={String(editing.quote_request_id)} /> : null}
    </Modal>
  );
}

/**
 * The containers a sea request asks for (E2E-18): how many of which type,
 * one line per type ("2 × 40' High Cube"). The types are the company's own
 * container types, the list the file's equipment and the rate cards use, so
 * Suggest Charges prices the box the desk picked.
 */
function ContainersField({
  value,
  onChange,
  types,
  loading,
  error,
}: {
  value: RequestContainer[];
  onChange: (next: RequestContainer[]) => void;
  types: DictRef[];
  loading: boolean;
  error?: string;
}) {
  const active = types.filter((t) => t.is_active !== false);
  const used = new Set(value.map((v) => v.container_type_ref_id));
  const set = (i: number, patch: Partial<RequestContainer>) =>
    onChange(value.map((v, j) => (j === i ? { ...v, ...patch } : v)));
  return (
    <Field
      label={tr("Containers")}
      error={error}
      about={tr("How many containers of each type. Suggest Charges fills the per-container quantities from them.")}
    >
      <div className="space-y-2">
        {value.map((c, i) => (
          <div key={i} className="flex flex-wrap items-center gap-2">
            <Input
              type="number"
              inputMode="numeric"
              min={1}
              step="1"
              className="w-24"
              aria-label={tr("Number of Containers")}
              value={c.qty ? String(c.qty) : ""}
              onChange={(e) => set(i, { qty: Math.max(0, Math.floor(Number(e.target.value) || 0)) })}
            />
            <span aria-hidden className="text-muted-foreground">×</span>
            <Select
              className="min-w-0 flex-1"
              aria-label={tr("Container Type")}
              value={c.container_type_ref_id}
              disabled={loading}
              onChange={(e) => set(i, { container_type_ref_id: e.target.value })}
            >
              <option value="">{loading ? tr("Loading…") : tr("Choose a type")}</option>
              {active
                .filter((t) => t.ref_id === c.container_type_ref_id || !used.has(t.ref_id))
                .map((t) => (
                  <option key={t.ref_id} value={t.ref_id} data-keywords={searchWords(t)}>
                    {typeLabel(t)}
                  </option>
                ))}
            </Select>
            {/* @access:open removes a line from this form; nothing is written until the form is saved */}
            <Button variant="ghost" size="sm" onClick={() => onChange(value.filter((_, j) => j !== i))}>
              {tr("Remove")}
            </Button>
          </div>
        ))}
        {/* @access:open adds a line to this form; nothing is written until the form is saved */}
        <Button
          variant="outline"
          size="sm"
          disabled={value.length >= 20}
          onClick={() => onChange([...value, { container_type_ref_id: "", qty: 1 }])}
        >
          {tr("Add Containers")}
        </Button>
      </div>
    </Field>
  );
}

/** 10 MB, and the types the vault accepts for an enquiry attachment. Kept in
 *  step with service.ATTACHMENT_MAX_BYTES / ATTACHMENT_TYPES — the server is
 *  the enforcer; these exist so a 40 MB file is refused before it is read and
 *  base64-expanded in the browser. */
const ATTACH_MAX_BYTES = 10 * 1024 * 1024;
const ATTACH_ACCEPT = "application/pdf,image/png,image/jpeg,image/webp";

type MailFile = {
  email_attachment_id: string;
  filename: string | null;
  from_address: string | null;
  received_at: string | null;
  filed: boolean;
};

/**
 * Request Documents' second half: what the company sent back by mail, on a
 * thread bound to its lead or this request, filed here in one tap (the same
 * vault document, linked, not copied). Only what is not filed yet is offered.
 */
function MailFiles({ requestId, onFiled }: { requestId: string; onFiled: () => void }) {
  const [files, setFiles] = React.useState<MailFile[] | null>(null);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const load = React.useCallback(async () => {
    try {
      const res = await tenant<MailFile[]>(`/quote-requests/${requestId}/mail-files`);
      setFiles(Array.isArray(res) ? res : []);
    } catch {
      // The list is a shortcut: without it the panel still attaches by upload.
      setFiles([]);
    }
  }, [requestId]);
  React.useEffect(() => {
    void load();
  }, [load]);

  const open = (files || []).filter((f) => !f.filed);
  if (!open.length) return null;

  async function file(f: MailFile) {
    setBusyId(f.email_attachment_id);
    setError(null);
    try {
      await tenant(`/quote-requests/${requestId}/attachments/from-mail`, {
        method: "POST",
        body: quoteRequest.fromMail.parse({ email_attachment_id: f.email_attachment_id }),
      });
      await load();
      onFiled();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="mt-4">
      <p className="micro">{tr("From the Company's Mail")}</p>
      <ul className="mt-1 divide-y">
        {open.map((f) => (
          <li key={f.email_attachment_id} className="flex items-center justify-between gap-2 py-2">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm text-foreground">{f.filename || tr("Document")}</span>
              <span className="micro">{[f.from_address, f.received_at ? dateFmt(f.received_at) : null].filter(Boolean).join(" · ")}</span>
            </span>
            <Button size="sm" variant="outline" loading={busyId === f.email_attachment_id} onClick={() => void file(f)}>
              {tr("File on Request")}
            </Button>
          </li>
        ))}
      </ul>
      {error ? <ErrorState message={error} /> : null}
    </div>
  );
}

export function AttachmentsPanel({ requestId }: { requestId: string }) {
  // POST and DELETE /quote-requests/:id/attachments are MOD-20 `edit`.
  const can = useCan("MOD-20");
  const [rows, setRows] = React.useState<Row[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [pendingRemove, setPendingRemove] = React.useState<Row | null>(null);
  const [preview, setPreview] = React.useState<VaultPreviewDocument | null>(null);

  const load = React.useCallback(async () => {
    try {
      const res: any = await tenant(`/quote-requests/${requestId}/attachments`);
      setRows(Array.isArray(res) ? res : res?.data || []);
    } catch (e) {
      setError(errMsg(e));
    }
  }, [requestId]);

  React.useEffect(() => {
    void load();
  }, [load]);

  /**
   * Through the upload engine. `kind` is read at send time rather than captured
   * at pick time: the engine re-reads `send` on each attempt, so a retry after
   * another attachment landed still classifies this one correctly.
   */
  const upload = useUpload({
    profile: "document",
    maxBytes: ATTACH_MAX_BYTES,
    send: async (file, ctx) =>
      tenantWithProgress(
        `/quote-requests/${requestId}/attachments`,
        {
          file: await fileToDataUrl(file),
          filename: file.name,
          kind: (rows || []).some((r) => String(r.kind) === "PRIMARY")
            ? "ADDITIONAL"
            : "PRIMARY",
        },
        ctx.onProgress,
      ),
    onAllComplete: () => {
      void load();
    },
  });

  const item = upload.items[0] ?? null;
  const uploading =
    item?.state === "uploading" || item?.state === "compressing";

  React.useEffect(() => {
    // The server's own message is what the operator needs — "this file says it
    // is a PDF but its contents are image/png" is actionable; "Something went
    // wrong" is not.
    if (item?.state === "error" && item.error) setError(item.error);
  }, [item?.state, item?.error]);

  async function remove(row: Row) {
    setBusy(true);
    setError(null);
    try {
      await tenant(`/quote-requests/${requestId}/attachments/${row.id}`, { method: "DELETE" });
      await load();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
      setPendingRemove(null);
    }
  }

  return (
    <div className="mt-5 border-t pt-4">
      <div className="flex items-center justify-between">
        <p className="micro">{tr("Attachments")}</p>
        {can("edit") && (
        <div className="flex items-center gap-2">
          <FilePicker
            variant="inline"
            accept={ATTACH_ACCEPT}
            disabled={busy || uploading}
            trigger={
              <span className="inline-flex h-9 items-center rounded-lg border px-3 text-sm no-underline">
                {uploading ? tr("Uploading…") : tr("Attach a Document")}
              </span>
            }
            onPick={(files) => {
              setError(null);
              void upload.pick(files);
            }}
          />
        </div>
        )}
      </div>

      {item && item.state !== "idle" && (
        <div className="mt-2 flex items-start gap-3">
          {item.previewUrl && (
            <img
              src={item.previewUrl}
              alt=""
              className="h-12 w-12 rounded border object-cover"
            />
          )}
          <UploadProgress
            className="flex-1"
            state={item.state}
            percent={item.percent}
            error={item.error}
          />
        </div>
      )}
      {error && <ErrorState message={error} />}

      {rows === null ? (
        <p className="mt-2 text-sm text-muted-foreground">{tr("Loading…")}</p>
      ) : rows.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">
          {tr("Nothing attached yet. A PDF or an image, up to 10 MB.")}
        </p>
      ) : (
        <ul className="mt-2 divide-y">
          {rows.map((r) => (
            <li key={String(r.id)} className="flex items-center justify-between gap-2 py-2">
              <button
                type="button"
                className="min-w-0 flex-1 truncate text-left text-sm hover:text-primary-ink hover:underline"
                onClick={() =>
                  r.vault_id
                    ? setPreview({
                        doc_id: String(r.vault_id),
                        title: String(r.original_name || tr("Document")),
                        filename: r.original_name ? String(r.original_name) : null,
                      })
                    : undefined
                }
                disabled={!r.vault_id}
              >
                {String(r.original_name || tr("Document"))}
                {r.document_kind ? <Pill tone="mute" className="ml-2">{documentKindLabel(String(r.document_kind))}</Pill> : null}
                {String(r.kind) === "PRIMARY" ? <span className="micro ml-2">{tr("primary")}</span> : null}
              </button>
              {can("edit") && (
                <Button variant="ghost" onClick={() => setPendingRemove(r)}>
                  {tr("Detach")}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}

      {can("edit") ? <MailFiles requestId={requestId} onFiled={() => void load()} /> : null}

      <ConfirmDialog
        open={!!pendingRemove}
        title={tr("Detach this document?")}
        body={`${String(pendingRemove?.original_name || tr("The document"))}: ${tr("it stays in the vault as a record of what the client sent. Detaching only removes it from this request.")}`}
        confirmLabel={tr("Detach Document")}
        busy={busy}
        onClose={() => setPendingRemove(null)}
        onConfirm={() => pendingRemove && void remove(pendingRemove)}
      />
      <VaultPreviewDialog document={preview} onClose={() => setPreview(null)} />
    </div>
  );
}
