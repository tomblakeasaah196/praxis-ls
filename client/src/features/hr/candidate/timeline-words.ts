/**
 * The candidate's timeline, in the reader's language (Empower QA HIR-41).
 *
 * Each line is stored as a finished English sentence, so a French reader met
 * English on the one list that tells the whole story. The sentences are few and
 * known, so they are recognised here and said again; names, roles and notes
 * inside them stay as they were written. Anything not recognised is shown as
 * stored, which is what every line used to be.
 */
import { tr, tv } from "@/lib/i18n";
import { STAGE_LABEL, VERDICT_LABEL } from "./stages";

const STAGE_KEYS: Record<string, string> = {
  Applied: STAGE_LABEL.APPLIED,
  Shortlisted: STAGE_LABEL.SHORTLISTED,
  Interviewed: STAGE_LABEL.INTERVIEWED,
  Hired: STAGE_LABEL.HIRED,
  Rejected: STAGE_LABEL.REJECTED,
  "Talent pool": STAGE_LABEL.TALENT_POOL,
};
const stage = (word: string) => tr(STAGE_KEYS[word] || word);

type Line = [RegExp, (m: string[]) => string];

const LINES: Line[] = [
  [/^Moved from (.+?) to (Applied|Shortlisted|Interviewed|Hired|Rejected|Talent pool)(?:: ([\s\S]+))?$/, (m) =>
    m[3]
      ? tv("Moved from {{from}} to {{to}}: {{reason}}", { from: stage(m[1]), to: stage(m[2]), reason: m[3] })
      : tv("Moved from {{from}} to {{to}}", { from: stage(m[1]), to: stage(m[2]) })],
  [/^Applied for ([\s\S]+?)(?: \((careers|careers_open)\))?$/, (m) =>
    m[2] ? tv("Applied for {{role}} on the careers page", { role: m[1] }) : tv("Applied for {{role}}", { role: m[1] })],
  [/^Sent an open application$/, () => tr("Sent an open application")],
  [/^Put forward for ([\s\S]+) from the talent pool$/, (m) => tv("Put forward for {{role}} from the talent pool", { role: m[1] })],
  [/^Added to ([\s\S]+) by hand$/, (m) => tv("Added to {{role}} by hand", { role: m[1] })],
  [/^Note: ([\s\S]+)$/, (m) => tv("Note: {{typed}}", { typed: m[1] })],
  [/^Mentioned ([\s\S]+)$/, (m) => tv("Mentioned {{names}}", { names: m[1] })],
  [/^Follow-up set: ([\s\S]+)$/, (m) => tv("Follow-up set: {{text}}", { text: m[1] })],
  [/^Contact details changed$/, () => tr("Contact details changed")],
  [/^Interview scheduled with ([\s\S]+)$/, (m) => tv("Interview scheduled with {{names}}", { names: m[1] })],
  [/^Interview scheduled$/, () => tr("Interview scheduled")],
  [/^Interview rescheduled$/, () => tr("Interview rescheduled")],
  [/^Interview details changed$/, () => tr("Interview details changed")],
  [/^Interview held$/, () => tr("Interview held")],
  [/^Interview cancelled$/, () => tr("Interview cancelled")],
  [/^Interview reinstated$/, () => tr("Interview reinstated")],
  [/^Interview feedback(?:: (HIRE|NO_HIRE|UNSURE))?(?: \(([\d.]+)\/5\))?$/, (m) =>
    [
      m[1] ? tv("Interview feedback: {{verdict}}", { verdict: tr(VERDICT_LABEL[m[1] as keyof typeof VERDICT_LABEL]) }) : tr("Interview feedback"),
      m[2] ? `(${m[2]}/5)` : "",
    ]
      .filter(Boolean)
      .join(" ")],
  [/^Document added: ([\s\S]+)$/, (m) => tv("Document added: {{name}}", { name: m[1] })],
  [/^Document removed: ([\s\S]+)$/, (m) => tv("Document removed: {{name}}", { name: m[1] })],
  [/^Documents requested: ([\s\S]+)$/, (m) => tv("Documents requested: {{names}}", { names: m[1] })],
  [/^Document request cancelled$/, () => tr("Document request cancelled")],
  [/^All requested documents received$/, () => tr("All requested documents received")],
  [/^Automatic email sent: application received$/, () => tr("Automatic email sent: application received")],
  [/^Scored by AI: (\d+)% match$/, (m) => tv("Scored by AI: {{n}}% match", { n: m[1] })],
  [/^(.+?) sent ([\s\S]+)$/, (m) => tv("{{name}} sent {{document}}", { name: m[1], document: m[2] })],
];

export function timelineText(summary: string): string {
  for (const [re, say] of LINES) {
    const m = re.exec(summary);
    if (m) return say(m as unknown as string[]);
  }
  return summary;
}
