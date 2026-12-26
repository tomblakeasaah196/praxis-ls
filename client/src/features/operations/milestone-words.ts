/** What the milestone screens say about a stage, in the reader's language. */
import { tr, trc, tv } from "@/lib/i18n";
import { dateFmt, num } from "@/lib/format";
import { stageLabel } from "@/lib/stage-name";
import * as api from "@/lib/operations-api";
import { docTypeLabel } from "@/features/vault/signature-vocab";

/** `label_fr` is an alias of `label`, the chain's French name (milestone.repo
 *  listByDossier). A stage with one name only is read by that name. */
export const stageName = (m: Pick<api.MilestoneInstance, "label" | "label_fr" | "label_en" | "code">) =>
  stageLabel(m.label_fr ?? m.label, m.label_en) || m.code || "";

/** Whole days between two dates: how a person reads a slip. */
export function dayGap(from?: string | null, to?: string | null): number {
  if (!from || !to) return 0;
  const at = (iso: string) => new Date(String(iso).slice(0, 10)).getTime();
  return Math.round((at(to) - at(from)) / 86400000);
}

/** When a stage is due: its day, else how often its work comes back, else that
 *  nobody can date it yet (goods still in the warehouse have no release order). */
export function dueLine(m: Pick<api.MilestoneInstance, "planned_due" | "due_date" | "completed_at" | "cadence">): string {
  const day = m.planned_due || m.due_date || m.completed_at;
  if (day) return dateFmt(day);
  return m.cadence ? api.cadenceLabel(m.cadence) : tr("No date yet");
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

/** The document that proves a stage happened, in words. */
export const proofName = (code?: string | null) => tr(docTypeLabel(code));

export const healthLabel = (m: Pick<api.MilestoneInstance, "health" | "status">) =>
  tr(api.MILESTONE_HEALTH_LABEL[String(m.health || m.status)] || m.status);

/** The forward step as a verb, so the button says what it will do. */
export const advanceLabel = (status?: string | null) =>
  api.nextMilestoneStatus(status) === "DONE" ? tr("Complete") : trc("Start", "verb");

/**
 * The shares a stage added beside `after` lives with: how many of the others have
 * one, and the even one it is offered. Work that repeats has none to give.
 */
export function shareBeside(chain: api.MilestoneInstance[], after: api.MilestoneInstance) {
  const part = (m: api.MilestoneInstance) => m.chain_segment || "MAIN";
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
