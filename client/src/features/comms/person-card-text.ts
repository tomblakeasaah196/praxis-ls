/**
 * The words on the person card that are worked out from dates (person-card.tsx).
 * Pure, so the tests pin them without drawing the card.
 */
import { tr, tv } from "@/lib/i18n";
import { dateDmy } from "@/lib/format";
import type { PersonCard } from "@/lib/smartcomm-api";

/**
 * How long somebody has been here, from their start date: "3 years 2 months",
 * "5 months", "Joined this month". Calendar months, not 30-day blocks, so a
 * person hired on 31/01 has one month on 28/02 and not zero. Pure, for the tests.
 */
export function tenureText(hiredOn: string | null | undefined, today: Date = new Date()): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(hiredOn || ""));
  if (!m) return "";
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  let months = (today.getFullYear() - y) * 12 + (today.getMonth() + 1 - mo);
  if (today.getDate() < d) months -= 1;
  if (months < 0) return tr("Starts soon");
  if (months === 0) return tr("Joined this month");
  const years = Math.floor(months / 12);
  const rest = months % 12;
  const yText = years === 1 ? tr("1 year") : tv("{{n}} years", { n: years });
  const mText = rest === 1 ? tr("1 month") : tv("{{n}} months", { n: rest });
  if (!years) return mText;
  if (!rest) return yText;
  return tv("{{years}} {{months}}", { years: yText, months: mText });
}

/** "On leave until 20/12/2026", or "On leave from 15/12/2026 to 20/12/2026". Pure. */
export function awayText(away: PersonCard["away"] | undefined): string {
  if (!away) return "";
  const until = dateDmy(away.ends_on);
  if (away.current) {
    return away.kind === "mission"
      ? tv("On mission until {{date}}", { date: until })
      : tv("On leave until {{date}}", { date: until });
  }
  const from = dateDmy(away.starts_on);
  return away.kind === "mission"
    ? tv("On mission from {{from}} to {{to}}", { from, to: until })
    : tv("On leave from {{from}} to {{to}}", { from, to: until });
}

