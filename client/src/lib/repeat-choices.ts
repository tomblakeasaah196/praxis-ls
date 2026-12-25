/**
 * The repeat choices Praxis AI's action card offers, the same five the task
 * and calendar screens do, as the RRULE each one stores.
 *
 * WHY NOT `features/workspace/repeat.ts`. The card is drawn by the copilot,
 * which is part of every screen's frame, so a feature file it imports becomes
 * part of every screen's code for the Help Center: importing that file made 26
 * pictures stale that nothing on screen had changed (check:guide, 10/12/2026).
 * This file covers only the card's need: the five plain rules, and a custom
 * rule the model wrote read back as words. `repeat-choices.test.ts` pins each
 * rule to `buildRule`, so the two cannot drift.
 */
import { dateFmt } from "@/lib/format";
import { tr, tv, tn } from "@/lib/i18n";

export type RepeatChoice = "none" | "daily" | "weekly" | "monthly" | "yearly";

export const REPEAT_CHOICES: { value: RepeatChoice; label: string }[] = [
  { value: "none", label: "Does Not Repeat" },
  { value: "daily", label: "Daily" },
  { value: "weekly", label: "Weekly" },
  { value: "monthly", label: "Monthly" },
  { value: "yearly", label: "Yearly" },
];

const DAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
const DAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];
const FREQ: Record<Exclude<RepeatChoice, "none">, string> = {
  daily: "DAILY",
  weekly: "WEEKLY",
  monthly: "MONTHLY",
  yearly: "YEARLY",
};

function anchorDate(anchorIso: string | null): Date {
  const d = anchorIso ? new Date(anchorIso) : new Date();
  return Number.isNaN(d.getTime()) ? new Date() : d;
}

/** The rule a choice stores, against the record's start: "" for Does Not Repeat. */
export function choiceRule(
  choice: RepeatChoice,
  anchorIso: string | null,
): string {
  if (choice === "none") return "";
  const d = anchorDate(anchorIso);
  const parts = [`FREQ=${FREQ[choice]}`];
  if (choice === "weekly") parts.push(`BYDAY=${DAYS[d.getDay()]}`);
  if (choice === "monthly") parts.push(`BYMONTHDAY=${d.getDate()}`);
  return parts.join(";");
}

function partsOf(rule: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const chunk of rule
    .toUpperCase()
    .replace(/^RRULE:/, "")
    .split(";")) {
    const [k, v] = chunk.split("=");
    if (k && v) out[k] = v;
  }
  return out;
}

/**
 * Which choice a stored rule is, or "custom" for one the five do not cover
 * (every second week, until a date): kept as the model wrote it, never replaced.
 */
export function choiceOf(
  rule: string | null | undefined,
): RepeatChoice | "custom" {
  if (!rule) return "none";
  const p = partsOf(rule);
  if (p.INTERVAL && p.INTERVAL !== "1") return "custom";
  if (p.UNTIL || p.COUNT) return "custom";
  const hit = (Object.keys(FREQ) as Exclude<RepeatChoice, "none">[]).find(
    (k) => FREQ[k] === p.FREQ,
  );
  return hit ?? "custom";
}

/** A custom rule as a person reads it: "Every 2 weeks on Monday, until 14/09/2027". */
export function ruleWords(rule: string): string {
  const p = partsOf(rule);
  const every = {
    DAILY: ["Every day", "Every {{n}} days"],
    WEEKLY: ["Every week", "Every {{n}} weeks"],
    MONTHLY: ["Every month", "Every {{n}} months"],
    YEARLY: ["Every year", "Every {{n}} years"],
  }[p.FREQ];
  if (!every) return tr("Custom");
  let s = tn(Number(p.INTERVAL || "1"), every[0], every[1]);
  const day = DAYS.indexOf(p.BYDAY || "");
  if (day >= 0) s += ` ${tv("on {{day}}", { day: tr(DAY_NAMES[day]) })}`;
  if (p.BYMONTHDAY) s += ` ${p.BYMONTHDAY === "1" ? tr("on day 1") : tv("on day {{n}}", { n: p.BYMONTHDAY })}`;
  if (/^\d{8}/.test(p.UNTIL || "")) {
    const u = p.UNTIL;
    s += `, ${tv("until {{date}}", { date: dateFmt(`${u.slice(0, 4)}-${u.slice(4, 6)}-${u.slice(6, 8)}`) })}`;
  }
  if (p.COUNT) s += `, ${tn(Number(p.COUNT), "{{n}} time", "{{n}} times")}`;
  return s;
}
