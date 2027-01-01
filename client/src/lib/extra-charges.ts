/**
 * MOD-28, extra charges on a sea import: what the API answers, and the calls.
 *
 * The counting is the server's. A screen shows the answer and asks again when a
 * date, a discount or a container changes; it never adds anything up itself.
 */
import type { extraCharge } from "@shared";
import { plainAmount } from "@/lib/amount";
import { tenant } from "@/lib/api-client";
import { tr, trc, tv } from "@/lib/i18n";

export type Charge = extraCharge.Charge;
export type LineBody = extraCharge.LineBody;
export type PortBody = extraCharge.PortBody;
export type Tries = extraCharge.Tries;
export type Question = extraCharge.Question;
export type FilePlan = extraCharge.FilePlan;

/** Why a figure is an estimate. */
export type Doubt = "LINE_RATES" | "PORT_RATES" | "ARRIVAL_DATE" | "EXIT_DATE" | "STAGE_EXIT_DATE" | "DESTINATION" | "NO_DESTINATION" | "CONTAINER_SIZE";
/** What a file still needs before anything can be worked out. */
export type Missing = "CONTAINERS" | "PORT" | "ARRIVAL_DATE";

export type ChargeRow = {
  code: Charge;
  amount: number;
  /** Days billed; null for a charge made once. */
  days: number | null;
  /** The fewest days a container pays, when they do not all pay the same; `days` is then the most. */
  least_days?: number;
  /** The first paid day; null while nothing says when. */
  starts_on: string | null;
  is_estimate: boolean;
  /** Who gets what part of the storage. */
  shares?: { name: string; amount: number }[];
};

export type EstimatedBox = {
  key: string;
  /** The container number, when the file has it. */
  label: string | null;
  type_label: { en: string; fr: string } | null;
  qty: number;
  arrived_on: string;
  left_on: string | null;
  returned_on: string | null;
  free_until: string;
  per_day: number;
  total: number;
};

export type CardFacts = {
  name: string | null;
  own: boolean;
  is_estimate: boolean;
  effective_from: string;
  source_name: string | null;
  source_url: string | null;
};

export type Zone = { zone_code: string; name: string; name_fr: string };

export type Estimate = {
  currency: string;
  zone: string;
  zones: Zone[];
  leave_on: string;
  charges: ChargeRow[];
  boxes: EstimatedBox[];
  total: number;
  vat_rate: number;
  vat: number;
  total_with_vat: number;
  free_until: string | null;
  per_day: number;
  boxes_in_port: number;
  box_count: number;
  /** An estimated discount on what the shipping line bills, and what is left to pay with it. */
  discount: { percent: number; on: number; amount: number; total: number; vat: number; total_with_vat: number } | null;
  is_estimate: boolean;
  estimate: Doubt[];
  today: { on: string; total: number; vat: number; total_with_vat: number; per_day: number };
  line: CardFacts;
  port: CardFacts;
  free_time: {
    agreed_port: number | null;
    agreed_empty: number | null;
    standard: { kind: extraCharge.Kind; port: number; empty: number }[];
  };
};

export type FileEstimate = {
  file: {
    dossier_id: string;
    ref: string;
    rate_provider_id: string | null;
    shipping_line: string | null;
    port_place_id: string | null;
    port_name: string | null;
    port_country: string | null;
    place_delivery: string | null;
    arrived_on: string | null;
    /** The Free Time agreed for this file; null is the line's own. */
    free_port_days: number | null;
    free_empty_days: number | null;
    containers: { container_type_ref_id: string; qty: number }[];
  };
  /** What somebody saved on the file. Null is the file's own words, or the line's own days. */
  plan: Required<FilePlan>;
  /** False once the file is completed or cancelled. */
  editable: boolean;
  /** The estimated gate-out is behind us and containers are still in the port. */
  gate_out_passed: boolean;
  missing: Missing[];
  result: Estimate | null;
};

export type SavedSimulation = {
  extra_charge_simulation_id: string;
  dossier_id: string | null;
  dossier_ref: string | null;
  shipping_line: string | null;
  gate_out: string | null;
  total_ht: number | string;
  total_amount: number | string;
  currency: string;
  created_at: string;
  /** Null on a row saved before the present calculation: only its totals were kept. */
  asked: Question | null;
  result: Estimate | null;
};

type RateRow<B> = {
  name: string;
  country: string;
  /** OWN: its own figures, confirmed. ESTIMATE: borrowed, or not confirmed. */
  status: "OWN" | "ESTIMATE";
  own: boolean;
  borrowed_from: string | null;
  effective_from?: string;
  source_name?: string | null;
  source_url?: string | null;
  saved_at: string | null;
  saved_by: string | null;
  /** Entered already, and used from its date. */
  next: { effective_from: string; source_name: string | null; source_url: string | null; body: B } | null;
  /** Null when the country has no figures at all to start from. */
  body: B | null;
};
export type LineRates = RateRow<LineBody> & { rate_provider_id: string };
export type PortRates = RateRow<PortBody> & { port_place_id: string };
export type Rates = {
  zones: (Zone & { port_country: string })[];
  lines: LineRates[];
  ports: PortRates[];
};

/** What the file's costing would become, before anything is written. */
export type CostingPreview = {
  /** A draft is created or changed, or an approved costing takes a new version. WAIT: somebody is deciding it. */
  how: "CREATE" | "EDIT" | "VERSION" | "WAIT";
  costing: { costing_id: string; doc_number: string | null; status: string } | null;
  /** A version is waiting for approval already: this one takes its place. */
  replaces: boolean;
  currency: string;
  leave_on: string;
  changes: { charge: Charge; label: string; label_fr: string | null; was: number; now: number }[];
  /** The whole costing before VAT, its other lines included. */
  was: number;
  now: number;
};

const ROOT = "/extra-charge-simulations";

export const previewExtraCharges = (body: Question) => tenant<Estimate>(`${ROOT}/preview`, { method: "POST", body });
export const fileExtraCharges = (dossierId: string, body: Tries & FilePlan = {}) =>
  tenant<FileEstimate>(`${ROOT}/file/${dossierId}`, { method: "POST", body });
export const saveFileExtraCharges = (dossierId: string, body: FilePlan) =>
  tenant<FileEstimate>(`${ROOT}/file/${dossierId}`, { method: "PUT", body });
export const costingPreview = (dossierId: string) => tenant<CostingPreview>(`${ROOT}/file/${dossierId}/costing`);
export const updateFileCosting = (dossierId: string, reason: string | null) =>
  tenant<{ how: CostingPreview["how"]; costing_id: string }>(`${ROOT}/file/${dossierId}/costing`, { method: "POST", body: { reason } });
export const quoteFileExtraCharges = (dossierId: string, body: { quotation_id: string | null }) =>
  tenant<{ quotation_id: string }>(`${ROOT}/file/${dossierId}/quotation`, { method: "POST", body });
export const quoteExtraCharges = (body: { quotation_id: string | null; client_id: string | null; question: Question }) =>
  tenant<{ quotation_id: string }>(`${ROOT}/quotation`, { method: "POST", body });
export const getSimulation = (id: string) => tenant<SavedSimulation>(`${ROOT}/${id}`);
export const createSimulation = (body: Question) => tenant<SavedSimulation>(ROOT, { method: "POST", body });
export const updateSimulation = (id: string, body: Question) => tenant<SavedSimulation>(`${ROOT}/${id}`, { method: "PATCH", body });
export const extraChargeRates = () => tenant<Rates>(`${ROOT}/rates`);
export const saveLineRates = (body: extraCharge.Origin & { rate_provider_id: string; country: string; body: LineBody }) =>
  tenant<Rates>(`${ROOT}/rates/line`, { method: "PUT", body });
export const savePortRates = (body: extraCharge.Origin & { port_place_id: string; body: PortBody }) =>
  tenant<Rates>(`${ROOT}/rates/port`, { method: "PUT", body });

/** The charges, in the words of the trade. Translated where they are drawn. */
const CHARGE_LABEL: Record<Charge, string> = {
  DEMURRAGE: "Demurrage",
  STORAGE: "Storage",
  YARD: "Yard Occupancy",
  PLUGGING: "Reefer Plugging",
  DETENTION: "Detention",
};
/** "Storage" is also a word for disk space here, so this one says which it means. */
export const chargeLabel = (code: Charge) => (code === "STORAGE" ? trc("Storage", "port") : tr(CHARGE_LABEL[code]));

/* ── What a person types to try something ─────────────────────────────────── */

/** The boxes as they are typed. */
export type TryDraft = { leave_on: string; return_days: string; discount_percent: string };
/** What a card calls each kind of container. */
export const KIND_LABEL: Record<extraCharge.Kind, string> = { DRY: "Dry", SPECIAL: "Special", REEFER: "Reefer" };

type UsualDays = Estimate["free_time"]["standard"];

/** The shipping line's own days, for a box nobody typed in: "11", or "11 / 2" where two kinds differ. */
export const usualDays = (standard: UsualDays | undefined, side: "port" | "empty") =>
  [...new Set((standard ?? []).map((s) => s[side]))].join(" / ");

/** What is behind the ⓘ of the free days, with each kind's own where they differ. */
export function aboutFreeDays(standard: UsualDays | undefined): string {
  const said = [tr("Only when the shipping line agreed something else. Left empty, its usual days are used.")];
  if (standard && standard.some((s) => s.port !== standard[0].port || s.empty !== standard[0].empty)) {
    said.push(...standard.map((s) => tv("{{kind}}: {{port}} days in port, {{empty}} for the empty.", { kind: tr(KIND_LABEL[s.kind]), port: s.port, empty: s.empty })));
    said.push(tr("What you type counts for every container."));
  }
  return said.join(" ");
}

export const NOTHING_TRIED: TryDraft = { leave_on: "", return_days: "", discount_percent: "" };

/** What is typed in a number box, or null while it is empty or not a number. */
export function numberIn(text: string): number | null {
  const clean = text.replace(/[\s\u00a0\u202f]/g, "").replace(",", ".");
  if (!clean || !/^\d+(\.\d+)?$/.test(clean)) return null;
  return Number(clean);
}

/** A price: "7,092", "7 092" and "7.092" are all seven thousand and ninety-two. */
export function priceIn(text: string): number | null {
  if (/[^\d.,\s\u00a0\u202f]/.test(text)) return null;
  const plain = plainAmount(text);
  return plain === "" || !Number.isFinite(Number(plain)) ? null : Number(plain);
}

const MOST = { days: 365, percent: 100 };
/**
 * What is wrong with what is typed in a box of days or of a percentage, or
 * undefined. An empty box is not wrong. It is said on the box, and nothing is
 * counted with it: a number changed in silence would be a figure nobody asked for.
 */
export function boxProblem(text: string, of: keyof typeof MOST): string | undefined {
  if (!text.trim()) return undefined;
  const n = numberIn(text);
  if (n !== null && n <= MOST[of] && (of === "percent" || Number.isInteger(n))) return undefined;
  return of === "days" ? tr("Enter a number of days, from 0 to 365.") : tr("Enter a percentage, from 0 to 100.");
}
/** What one of those boxes holds. Null while it is empty, or says what is wrong with it. */
const held = (text: string, of: keyof typeof MOST) => (boxProblem(text, of) ? null : numberIn(text));
export const daysIn = (text: string) => held(text, "days");
export const percentIn = (text: string) => held(text, "percent");
/** Nothing is counted or saved while one of its boxes is wrong. */
export const triesWrong = (d: TryDraft) => Boolean(boxProblem(d.return_days, "days") || boxProblem(d.discount_percent, "percent"));

export const triesOf = (d: TryDraft): Tries => ({
  leave_on: d.leave_on || null,
  return_days: daysIn(d.return_days),
  discount_percent: percentIn(d.discount_percent),
});
