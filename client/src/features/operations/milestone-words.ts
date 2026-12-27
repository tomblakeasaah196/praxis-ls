/** What the milestone screens say about a stage, in the reader's language. */
import { localName, tr, trc, tv } from "@/lib/i18n";
import { dateFmt, num, todayISO } from "@/lib/format";
import { stageLabel } from "@/lib/stage-name";
import * as api from "@/lib/operations-api";
import { docTypeLabel } from "@/features/vault/signature-vocab";

/** `label_fr` is an alias of `label`, the chain's French name (milestone.repo
 *  listByDossier). A stage with one name only is read by that name. */
export const stageName = (m: Partial<Pick<api.MilestoneInstance, "label" | "label_fr" | "label_en" | "code">>) =>
  stageLabel(m.label_fr ?? m.label, m.label_en) || m.code || "";

/** Whole days between two dates: how a person reads a slip. */
export function dayGap(from?: string | null, to?: string | null): number {
  if (!from || !to) return 0;
  const at = (iso: string) => new Date(String(iso).slice(0, 10)).getTime();
  return Math.round((at(to) - at(from)) / 86400000);
}

/** "2027-01-03" and 10 days: "2027-01-13". */
export const plusDays = (iso: string, days: number) =>
  new Date(new Date(iso.slice(0, 10)).getTime() + days * 86400000).toISOString().slice(0, 10);

/** How many days a stage is past its day. */
export const lateDays = (m: Pick<api.MilestoneInstance, "planned_due">) => Math.max(0, dayGap(m.planned_due, todayISO()));

/**
 * The one date of a stage, and the word that says what kind it is: the day it was
 * done, the day the client was promised, or the day the app works out. Nobody is
 * shown an estimate as if it were a promise.
 */
export function whenLine(m: api.MilestoneInstance, { closed = false } = {}): { text: string; late: boolean } {
  const say = (text: string, late = false) => ({ text, late });
  if (m.status === "DONE") return say(m.completed_at ? tv("Done {{date}}", { date: dateFmt(m.completed_at) }) : tr("Done"));
  if (closed) return say(tr("Not Done"));
  if (m.status === "BLOCKED") return say(tr("Blocked"), true);
  if (m.health === "DELAYED" || m.health === "BREACH_FORECAST") {
    const n = lateDays(m);
    return say(n < 1 ? tr("Late") : n === 1 ? tr("Late by 1 day") : tv("Late by {{n}} days", { n: num(n) }), true);
  }
  // The shipping line's own deadline, not an estimate of ours.
  if (m.way_back?.last_free_day) return say(tv("Last free day {{date}}", { date: dateFmt(m.way_back.last_free_day) }));
  const day = m.forecast_due || m.planned_due;
  // Goods still in the warehouse have no release order, so nobody can date what follows.
  if (!day) return say(m.cadence ? api.cadenceLabel(m.cadence) : tr("No date yet"));
  return say(m.is_promised ? tv("Promised {{date}}", { date: dateFmt(day) }) : tv("Estimated {{date}}", { date: dateFmt(day) }));
}

/** What the days of an empty container count from, or that nobody has typed any. */
export function wayBackLine({ way_back: way }: api.MilestoneInstance): string | null {
  if (!way) return null;
  if (way.days === null)
    return way.abroad
      ? tr("No deadline until the days agreed with the shipping line are added")
      : tr("Expected right after the delivery. Add the days when the shipping line gave some.");
  const vars = { n: num(way.days), date: dateFmt(way.left_on) };
  if (!way.left_on)
    return way.days === 1 ? tr("1 day free from the day it leaves the port") : tv("{{n}} days free from the day it leaves the port", vars);
  return way.days === 1 ? tv("1 day free since it left the port on {{date}}", vars) : tv("{{n}} days free since it left the port on {{date}}", vars);
}

/** Where a stage can go in its own part of the work: the stage it would follow, null
 *  for first, undefined when it is at that end already. */
export function neighbours(chain: api.MilestoneInstance[], m: api.MilestoneInstance): { up?: string | null; down?: string | null } {
  const at = chain.indexOf(m);
  const mine = (r?: api.MilestoneInstance) => !!r && (r.chain_segment || "MAIN") === (m.chain_segment || "MAIN");
  return {
    ...(mine(chain[at - 1]) ? { up: chain[at - 2]?.milestone_instance_id ?? null } : {}),
    ...(mine(chain[at + 1]) ? { down: chain[at + 1].milestone_instance_id } : {}),
  };
}

/** The date now expected, or the day it was done, and how far that is from the promise. */
export function forecastLine(date: string | null | undefined, days: number, done = false): string {
  const vars = { date: dateFmt(date), n: num(Math.abs(days)) };
  if (done && days > 0)
    return days === 1 ? tv("Done {{date}}, 1 day late", vars) : tv("Done {{date}}, {{n}} days late", vars);
  if (done)
    return days === -1 ? tv("Done {{date}}, 1 day early", vars) : tv("Done {{date}}, {{n}} days early", vars);
  if (days > 0)
    return days === 1 ? tv("Forecast {{date}}, 1 day later", vars) : tv("Forecast {{date}}, {{n}} days later", vars);
  return days === -1 ? tv("Forecast {{date}}, 1 day earlier", vars) : tv("Forecast {{date}}, {{n}} days earlier", vars);
}

/** Working hours in a day, as the engine counts them (milestone.calendar.js). */
const HOURS_A_DAY = 9.5;

/** The engine counts lateness in WORKING hours; past a day's worth, days read better. */
export function workingTime(hours?: number | null): string {
  const h = Number(hours) || 0;
  if (h < HOURS_A_DAY) return tv("{{n}}h", { n: num(Math.round(h)) });
  const days = Math.round((h / HOURS_A_DAY) * 10) / 10;
  return days === 1 ? tr("1 day") : tv("{{n}} days", { n: num(days) });
}

/** Short names a document is known by, which are never written "Mawb". */
const SHORT_NAMES = new Set("APEC AWB BAE BESC BL CMR CNPS ECTN EUR1 GRN HAWB HBL ID IM4 LTA MAWB MBL MSDS NIU POD RCCM SGS T1 TVA VAT VGM".split(" "));

/** The document that proves a stage happened, in words, for one the company's own list does not name. */
export const proofName = (code?: string | null) =>
  tr(docTypeLabel(code).replace(/[^ ]+/g, (word) => (SHORT_NAMES.has(word.toUpperCase()) ? word.toUpperCase() : word)));

/** One document by its file's name, or by what the company calls its kind. */
export const documentName = (d: api.StageDocument) => d.name || localName(d.type_name_en, d.type_name_fr);

/** The forward step as a verb, so the button says what it will do. */
export const advanceLabel = (status?: string | null) =>
  api.nextMilestoneStatus(status) === "DONE" ? tr("Complete") : trc("Start", "verb");

/**
 * The shares a stage added beside `after` lives with: how many of the others have
 * one, and the even one it is offered. Work that repeats has none to give.
 */
type Sharing = Pick<api.MilestoneInstance, "weight" | "chain_segment">;
export function shareBeside(chain: Sharing[], after: Sharing) {
  const part = (m: Sharing) => m.chain_segment || "MAIN";
  const others = chain.filter((m) => part(m) === part(after) && Number(m.weight) > 0).length;
  return { others, even: others ? Math.round(100 / (others + 1)) : 0 };
}

/** A stage added by hand needs a code the chain can tell apart from its others.
 *  It is made from the name, so nobody has to invent one. */
export function stageCode(name: string, taken: (string | undefined)[]): string {
  const base =
    name
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 58) || "STAGE";
  let code = base;
  for (let n = 2; taken.includes(code); n += 1) code = `${base}_${n}`;
  return code;
}

/** Which part of the work a stage belongs to. */
export const partOf = (s: { chain_segment?: string | null }) => s.chain_segment || "MAIN";

/**
 * What the engine does with a marked stage (`is_anchor`, milestone.schedule.js). In
 * a later part of the work it starts that part, which has no date until then. In the
 * first part it moves no date: the dashboard counts the days to the delivery from it.
 */
export function startsItsPart(stages: { chain_segment?: string | null }[], stage: { chain_segment?: string | null }): boolean {
  const first = stages.find((s) => partOf(s) !== "STEADY");
  return !!first && partOf(stage) !== "STEADY" && partOf(stage) !== partOf(first);
}

/**
 * About how many days a stage's share comes to, or null when there is nothing honest
 * to show: no usual duration, or work that repeats. An agreement (several parts,
 * counted in months) keeps the days its parts were given: its months are how long it
 * runs.
 */
export function daysOf(service: api.ServiceType, stages: api.MilestoneStage[], stage: api.MilestoneStage): number | null {
  if (partOf(stage) === "STEADY") return null;
  const part = stages.filter((s) => partOf(s) === partOf(stage));
  const months = service.duration_basis === "MONTHS";
  if (months && part.length === stages.length) return null;
  const whole = months ? Math.max(0, ...part.map((s) => s.default_offset_days || 0)) : Number(service.default_duration_days || 0);
  return Math.round(((whole * (Number(stage.weight) || 0)) / 100) * 10) / 10 || null;
}
