/**
 * Words for the codes the Service Types screens show (audit ST-13).
 *
 * The screens printed the stored value: a territory lowercased from its enum
 * ("end to end international"), a file status as `OPEN`, a field type as
 * `GEO_PLACE`, a field's meaning as `TRANSPORT_REF`. Each map below is the one
 * place that turns a code into what a person reads, and `tr()` translates the
 * result. An unknown code falls back to `enumLabel` rather than to nothing, so a
 * value added on the server still reads as words.
 *
 * Maps named `…_LABEL` carry chrome (rule six): Title Case in English, and the
 * French in i18n-dict stays sentence case.
 */
import { tr, trc } from "@/lib/i18n";
import { enumLabel } from "@/lib/format";

const TERRITORY_LABEL: Record<string, string> = {
  INTERNATIONAL_IMPORT: "International Import",
  INTERNATIONAL_EXPORT: "International Export",
  DOMESTIC_INLAND: "Domestic Inland",
  CROSS_BORDER: "Cross-Border",
  TRANSIT_HINTERLAND: "Hinterland Transit",
  PORT_AIRPORT_ZONE: "Port and Airport Zone",
  END_TO_END_INTERNATIONAL: "End-to-End International",
  OTHER: "Other",
};

const FILE_STATUS_LABEL: Record<string, string> = {
  DRAFT: "Draft",
  OPEN: "Open",
  IN_PROGRESS: "In Progress",
  COMPLETED: "Completed",
  CANCELLED: "Cancelled",
};

const DICTIONARY_CATEGORY_LABEL: Record<string, string> = {
  service: "Service",
  disbursement: "Disbursement",
  overhead: "Overhead",
  asset: "Asset",
  other: "Other",
};

const FIELD_TYPE_LABEL: Record<string, string> = {
  TEXT: "Text",
  TEXTAREA: "Long Text",
  NUMBER: "Number",
  INTEGER: "Whole Number",
  DATE: "Date",
  DATETIME: "Date and Time",
  BOOLEAN: "Yes or No",
  SELECT: "Dropdown",
  MULTISELECT: "Multiple Choice",
  GEO_PLACE: "Place",
  RATE_PROVIDER: "Carrier",
};

const FACET_ROLE_LABEL: Record<string, string> = {
  TRANSPORT_REF: "Transport Document Number",
  CONVEYANCE: "Vessel or Flight",
  CARRIER: "Carrier",
  ORIGIN: "Origin",
  DESTINATION: "Destination",
  ROUTE_VIA: "Via",
  COLLECTION: "Collection Point",
  FINAL_DELIVERY: "Final Delivery Point",
  DEPARTURE_DATE: "Departure Date",
  ARRIVAL_DATE: "Arrival Date",
  DELIVERY_DATE: "Delivery Date",
  CARGO_DESC: "Cargo Description",
  CARGO_WEIGHT: "Cargo Weight",
  CARGO_VOLUME: "Cargo Volume",
  CARGO_PACKAGES: "Number of Packages",
  CARGO_MARKS: "Marks and Numbers",
  CUSTODY_LOCATION: "Storage Location",
  CUSTODY_STATUS: "Storage Status",
  CUSTODY_IN: "Date In",
  CUSTODY_OUT: "Date Out",
  INCOTERM: "Incoterm",
  CUSTOMS_REF: "Customs Reference",
  CUSTOMS_REGIME: "Customs Regime",
  SCOPE_SUMMARY: "Scope of Work",
  COUNTERPARTY: "Counterparty",
  PERIOD_START: "Period Start",
  PERIOD_END: "Period End",
};

/** The four segments a chain stage can sit in (milestone.validator CHAIN_SEGMENTS). */
export const CHAIN_SEGMENTS = ["MAIN", "INBOUND", "STEADY", "OUTBOUND"] as const;
const SEGMENT_LABEL: Record<string, string> = {
  MAIN: "Main",
  INBOUND: "Inbound",
  STEADY: "Steady (Cadence)",
  OUTBOUND: "Outbound",
};

/** What can complete a stage by itself (`fileClosing.STAGE_EVENTS`). */
const STAGE_EVENT_LABEL: Record<string, string> = {
  "transit_order.lodged": "The Customs Declaration Is Recorded",
  "delivery_note.issued": "A Delivery Note Is Issued",
  "delivery_note.delivered": "All the Goods Are Delivered",
  "invoice.issued": "The Final Invoice Is Issued",
  "dossier.completed": "The File Is Completed",
};

const pick = (map: Record<string, string>, v?: string | null): string => {
  if (!v) return "—";
  const hit = map[v];
  return hit ? tr(hit) : enumLabel(v);
};

export const territoryLabel = (v?: string | null) => pick(TERRITORY_LABEL, v);
/** "Open" here says where the file is, not what a button does. */
export const fileStatusLabel = (v?: string | null) => (v === "OPEN" ? trc("Open", "state") : pick(FILE_STATUS_LABEL, v));
export const dictionaryCategoryLabel = (v?: string | null) => pick(DICTIONARY_CATEGORY_LABEL, v);
export const fieldTypeLabel = (v?: string | null) => pick(FIELD_TYPE_LABEL, v);
export const facetRoleLabel = (v?: string | null) => pick(FACET_ROLE_LABEL, v);
export const segmentLabel = (v?: string | null) => pick(SEGMENT_LABEL, v);
export const stageEventLabel = (v?: string | null) => pick(STAGE_EVENT_LABEL, v);
