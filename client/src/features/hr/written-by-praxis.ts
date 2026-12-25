/**
 * What Praxis writes about somebody and stores in English, said in the reader's
 * language: the query a late or missed day raises
 * (src/modules/hr/attendance/attendance.query.js) and the warning it prepares
 * after three weekly ones (src/modules/hr/hr_sanction/hr_sanction.prepared.js).
 *
 * The person it is about has to answer these, so they must be able to read
 * them. They carry no facts beside them to say again (a weekly query does:
 * query-body.tsx), so each sentence is recognised instead. One that HR wrote or
 * changed is not, and is shown as it is.
 */
import { tn, tr, tv } from "@/lib/i18n";
import { dateFmt, money, num } from "@/lib/format";

/** "23/11/2026", as the app writes a date. */
const day = (dmy: string) => dateFmt(dmy.split("/").reverse().join("-"));
/** The rules every company starts with (migration 0697); one a company named stays as it named it. */
const SHIPPED_RULES = new Set(["Lateness deduction", "Unexcused absence"]);
const ruleName = (name: string) => (SHIPPED_RULES.has(name) ? tr(name) : name);
const minutes = (n: string) => tn(Number(n), "{{n}} minute", "{{n}} minutes");

/** One sentence of Praxis's, and how it is said. */
type Rule = [pattern: RegExp, say: (m: string[]) => string];

const RULES: Rule[] = [
  [
    /^You were recorded absent on ([\d/]{10}), with no approved leave\.$/,
    (m) => tv("You were recorded absent on {{date}}, with no approved leave.", { date: day(m[1]) }),
  ],
  [
    /^You clocked in (\d+) minute\(s\) after your (\S+) start on ([\d/]{10})\.$/,
    (m) =>
      m[2] === "expected"
        ? tv("You clocked in {{late}} after your start time on {{date}}.", { late: minutes(m[1]), date: day(m[3]) })
        : tv("You clocked in {{late}} after your {{time}} start on {{date}}.", { late: minutes(m[1]), time: m[2], date: day(m[3]) }),
  ],
  [
    /^Under "(.+)" this carries a deduction of ([\d.]+), which stands until this query is resolved\.$/,
    (m) =>
      tv('Under "{{rule}}" this carries a deduction of {{amount}}, which stands until this query is resolved.', {
        rule: ruleName(m[1]),
        amount: money(m[2]),
      }),
  ],
  [
    /^Under "(.+)" this would carry a deduction of ([\d.]+) unless it is explained or waived\.$/,
    (m) =>
      tv('Under "{{rule}}" this would carry a deduction of {{amount}} unless it is explained or waived.', {
        rule: ruleName(m[1]),
        amount: money(m[2]),
      }),
  ],
  [/^No deduction applies at this point\.$/, () => tr("No deduction applies at this point.")],
  [/^Please explain\.$/, () => tr("Please explain.")],

  [/^Formal warning for repeated lateness\.$/, () => tr("Formal warning for repeated lateness.")],
  [
    /^You were asked (\d+) times in (\d+) months to explain why you arrived late\.$/,
    (m) => tv("You were asked {{n}} times in {{months}} months to explain why you arrived late.", { n: num(m[1]), months: num(m[2]) }),
  ],
  [
    /^Week of ([\d/]{10}) to ([\d/]{10}): (\d+) late days?, (\d+) minutes in all\.$/,
    (m) =>
      tn(
        Number(m[3]),
        "Week of {{from}} to {{to}}: {{n}} late day, {{minutes}} in all.",
        "Week of {{from}} to {{to}}: {{n}} late days, {{minutes}} in all.",
        { from: day(m[1]), to: day(m[2]), minutes: minutes(m[4]) },
      ),
  ],
  [
    /^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday) ([\d/]{10}): (?:due (\S+), )?(?:clocked in (\S+), )?(\d+) minutes? late\.$/,
    (m) => {
      const vars = { day: `${tr(m[1])} ${day(m[2])}`, late: minutes(m[5]) };
      if (m[3] && m[4]) return tv("{{day}}: due {{due}}, clocked in {{seen}}, {{late}} late.", { ...vars, due: m[3], seen: m[4] });
      if (m[4]) return tv("{{day}}: clocked in {{seen}}, {{late}} late.", { ...vars, seen: m[4] });
      return tv("{{day}}: {{late}} late.", vars);
    },
  ],
  [/^Your answer: (.+)$/, (m) => tv("Your answer: {{answer}}", { answer: m[1] })],
  [/^No answer was given\.$/, () => tr("No answer was given.")],
  [/^You are expected to arrive on time from now on\.$/, () => tr("You are expected to arrive on time from now on.")],
  [/^If this continues, a further sanction may follow\.$/, () => tr("If this continues, a further sanction may follow.")],
];

const sentence = (text: string): string | null => {
  for (const [pattern, say] of RULES) {
    const m = pattern.exec(text);
    if (m) return say(m);
  }
  return null;
};

/** A line: known whole, or sentence by sentence; one unknown sentence and the line is somebody's own. */
function line(text: string): string {
  const whole = sentence(text);
  if (whole !== null) return whole;
  const said = text.split(/(?<=\.) (?=[A-Z])/).map(sentence);
  return said.every((s) => s !== null) ? said.join(" ") : text;
}

/** The text of an automatic query or of a prepared warning, in the reader's language. */
export const writtenByPraxis = (text?: string | null): string => (text || "").split("\n").map(line).join("\n");

/** "Lateness deduction, 03/12/2026": what an automatic query of one day is called. */
export function dayQuerySubject(subject: string): string {
  const m = /^(.+), ([\d/]{10})$/.exec(subject);
  return m && SHIPPED_RULES.has(m[1]) ? `${tr(m[1])}, ${day(m[2])}` : subject;
}
