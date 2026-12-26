/**
 * Extra charges on a sea import (MOD-28): what the API answers, and the calls.
 *
 * The counting is the server's. A screen shows the answer and asks again when a
 * date, a discount or a container changes; it never adds anything up itself.
 */
import type { extraCharge } from "@shared";
import { plainAmount } from "@/lib/amount";
import { tenant } from "@/lib/api-client";

export type Charge = extraCharge.Charge;
export type LineBody = extraCharge.LineBody;
export type PortBody = extraCharge.PortBody;
export type Tries = extraCharge.Tries;
export type Question = extraCharge.Question;
export type FilePlan = extraCharge.FilePlan;

/** Why a figure is an estimate. */
export type Doubt = "LINE_RATES" | "PORT_RATES" | "ARRIVAL_DATE" | "EXIT_DATE" | "DESTINATION" | "CONTAINER_SIZE";
/** What a file still needs before anything can be worked out. */
export type Missing = "CONTAINERS" | "PORT" | "ARRIVAL_DATE";

export type ChargeRow = {
  code: Charge;
  amount: number;
  /** Days billed; null for a charge made once. */
  days: number | null;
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
  discount: { percent: number; on: number; amount: number; total: number } | null;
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

const ROOT = "/extra-charge-simulations";

export const previewExtraCharges = (body: Question) => tenant<Estimate>(`${ROOT}/preview`, { method: "POST", body });
export const fileExtraCharges = (dossierId: string, body: Tries & FilePlan = {}) =>
  tenant<FileEstimate>(`${ROOT}/file/${dossierId}`, { method: "POST", body });
export const saveFileExtraCharges = (dossierId: string, body: FilePlan) =>
  tenant<FileEstimate>(`${ROOT}/file/${dossierId}`, { method: "PUT", body });
export const createSimulation = (body: Question) => tenant<SavedSimulation>(ROOT, { method: "POST", body });
export const updateSimulation = (id: string, body: Question) => tenant<SavedSimulation>(`${ROOT}/${id}`, { method: "PATCH", body });
export const extraChargeRates = () => tenant<Rates>(`${ROOT}/rates`);
export const saveLineRates = (body: extraCharge.Origin & { rate_provider_id: string; country: string; body: LineBody }) =>
  tenant<Rates>(`${ROOT}/rates/line`, { method: "PUT", body });
export const savePortRates = (body: extraCharge.Origin & { port_place_id: string; body: PortBody }) =>
  tenant<Rates>(`${ROOT}/rates/port`, { method: "PUT", body });

/* ── What a person types to try something ─────────────────────────────────── */

/** The boxes as they are typed. */
export type TryDraft = { leave_on: string; return_days: string; discount_percent: string };
export const NOTHING_TRIED: TryDraft = { leave_on: "", return_days: "", discount_percent: "" };

/** What is typed in a number box, or null while it is empty or not a number. */
export function numberIn(text: string, max: number): number | null {
  const clean = text.replace(/[\s\u00a0\u202f]/g, "").replace(",", ".");
  if (!clean || !/^\d+(\.\d+)?$/.test(clean)) return null;
  return Math.min(Number(clean), max);
}

/** A price: "7,092", "7 092" and "7.092" are all seven thousand and ninety-two. */
export function priceIn(text: string): number | null {
  if (/[^\d.,\s\u00a0\u202f]/.test(text)) return null;
  const plain = plainAmount(text);
  return plain === "" || !Number.isFinite(Number(plain)) ? null : Number(plain);
}

/** The same for a number of days: whole, and a year at most. */
export function daysIn(text: string): number | null {
  const n = numberIn(text, 365);
  return n === null ? null : Math.floor(n);
}

export const triesOf = (d: TryDraft): Tries => ({
  leave_on: d.leave_on || null,
  return_days: daysIn(d.return_days),
  discount_percent: numberIn(d.discount_percent, 100),
});
