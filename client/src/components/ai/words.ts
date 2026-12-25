/**
 * What the assistant's own machinery is called, in the reader's language.
 *
 * The server names things by their keys: an action is `create_task`, a read is
 * "open work orders", a field on the card is "Bl Mawb". In English those are
 * near enough to words. In French they are nothing, so each has its French in
 * `ai-words.fr.json`: what Praxis can DO (actions, an infinitive), what it can
 * READ (reads, a noun), the card's FIELDS (by field, or by action and field
 * where one word means two things) and its CHOICES (by field, or action and
 * field). A jest test reads the live catalogue and fails when one is missing
 * (tests/unit/ai-action-french.test.js), so a new action comes with its French.
 *
 * Kept out of i18n-dict.ts, which every screen loads, like the emoji names: only
 * this panel draws them.
 */
import FR from "./ai-words.fr.json";
import i18n, { currentLocale, navT, screenLang, tr, trc, trWords, tv } from "@/lib/i18n";
import { screenByRoute, screenName } from "@/app/screen-registry";
import { enumLabel } from "@/lib/format";
import type { AiFieldMeta } from "@/lib/ai-api";

const ACTIONS = FR.actions as Record<string, string>;
const READS = FR.reads as Record<string, string>;
const FIELDS = FR.fields as Record<string, string>;
const CHOICES = FR.choices as Record<string, Record<string, string>>;

const inFrench = () => screenLang() === "fr";
const upperFirst = (s: string) => s.charAt(0).toLocaleUpperCase(currentLocale()) + s.slice(1);

/** What an action does, to follow "Praxis wants to": `create_task` is "create task", or « créer une tâche ». */
export function actionWords(key: string): string {
  return (inFrench() && ACTIONS[key]) || key.replace(/_/g, " ");
}

/** "Create task: done", on the line a confirmed card leaves behind. */
export const actionDone = (key: string): string =>
  inFrench() ? `${upperFirst(actionWords(key))} : c'est fait` : `${actionWords(key)}: done`;

/** What a read reads: "open work orders", or « ordres de travail ». */
function readWords(phrase: string): string {
  return READS[phrase.toLowerCase()] ?? tr(phrase);
}

/** A field's French: the action's own, then the field's, then the word the screens use for it. */
function fieldWords(action: string, path: string, label: string): string {
  const field = path.split(".").pop() ?? path;
  return FIELDS[`${action}.${path}`] ?? FIELDS[field] ?? tr(label);
}

/** A field the card does not draw, named under it when its value is wrong. */
export const fieldName = (action: string, key: string): string =>
  inFrench() ? fieldWords(action, key, upperFirst(key.replace(/_id$/, "").replace(/_/g, " "))) : key.replace(/_/g, " ");

function choiceWords(action: string, path: string, label: string): string {
  const field = path.split(".").pop() ?? path;
  return CHOICES[`${action}.${path}`]?.[label] ?? CHOICES[field]?.[label] ?? trWords(label);
}

/** The card's fields with their names and choices in the reader's language. A record's name stays as typed. */
export function fieldsInWords(
  action: string,
  meta: Record<string, AiFieldMeta>,
  under = "",
): Record<string, AiFieldMeta> {
  if (!inFrench()) return meta;
  return Object.fromEntries(
    Object.entries(meta).map(([key, m]) => {
      const path = under + key;
      return [
        key,
        {
          ...m,
          label: fieldWords(action, path, m.label),
          // The eleven Incoterms are "FOB (Free On Board)" in every language.
          options: key === "incoterm" ? m.options : m.options?.map((o) => ({ ...o, label: choiceWords(action, path, o.label) })),
          item_fields: m.item_fields && fieldsInWords(action, m.item_fields, `${path}.`),
        },
      ];
    }),
  );
}

/** "status: IN_PROGRESS, from: 2026-12-01" as « statut : En cours, du : 01/12/2026 ». */
function filterWords(filters: string): string {
  return filters
    .split(/, (?=[a-z][a-z0-9 ]*: )/)
    .map((f) => {
      const at = f.indexOf(": ");
      if (at === -1) return f;
      const key = f.slice(0, at);
      const value = f.slice(at + 2);
      const label = FIELDS[key.replace(/ /g, "_")] ?? tr(upperFirst(key));
      const day = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
      const said = day
        ? `${day[3]}/${day[2]}/${day[1]}`
        : value === "true"
          ? tr("Yes").toLowerCase()
          : value === "false"
            ? tr("No").toLowerCase()
            : enumLabel(value);
      return `${label.charAt(0).toLowerCase()}${label.slice(1)} : ${said}`;
    })
    .join(", ");
}

/**
 * One step of an answer's trace. The steps are stored with the answer in English
 * (`buildTrace`, answer-sources.js), so an old conversation reads in French too.
 */
export function stepWords(step: string): string {
  if (!inFrench()) return step;
  const recalled = /^Searched the knowledge base: (\d+) passages? recalled$/.exec(step);
  if (recalled) return tv("Knowledge base searched: {{n}} found", { n: recalled[1] });
  const proposed = /^Proposed (.+) for your confirmation$/.exec(step);
  if (proposed) return tv("Proposed: {{do}}, waiting for your confirmation", { do: actionWords(proposed[1].replace(/ /g, "_")) });
  const read = /^Read (.+?)(?: \((.+)\))?: (?:(computed)|(nothing matched)|failed, (.+)|(\d+) records?)$/.exec(step);
  if (!read) return tr(step);
  const [, what, filters, computed, nothing, failed, n] = read;
  const head = `${readWords(what)}${filters ? ` (${filterWords(filters)})` : ""}`;
  if (computed) return tv("Read: {{what}}, worked out", { what: head });
  if (nothing) return tv("Read: {{what}}, nothing found", { what: head });
  if (failed) return tv("Read: {{what}}, not possible", { what: head });
  return tv(n === "1" ? "Read: {{what}}, 1 result" : "Read: {{what}}, {{n}} results", { what: head, n });
}

/** The line under a question while the answer is prepared ("Reading clients"). */
export function statusWords(text: string): string {
  if (!inFrench()) return text;
  const reading = /^Reading (.+)$/.exec(text);
  return reading ? tv("Reading: {{what}}", { what: readWords(reading[1]) }) : tr(text);
}

/** A source under an answer: the screen it is on, by its own name, or a record's name as it is. */
export function sourceWords(source: { label: string; href: string; kind?: string }): string {
  if (!inFrench() || source.kind === "external") return source.label;
  const screen = screenByRoute(source.href.split(/[?#]/)[0]);
  if (!screen || !source.label.startsWith(screen.title)) return source.label;
  const rest = source.label.slice(screen.title.length);
  if (rest === "") return screenName(screen);
  const count = /^ · (none|\d+)$/.exec(rest);
  return count ? `${screenName(screen)} · ${count[1] === "none" ? 0 : count[1]}` : source.label;
}

/** A column that holds a code, by its name: the server writes these out as words ("In progress"). */
const CODE_COLUMN = /(^|_)(status|state|stage|type|kind|method|priority|mode|category)$/;

/** The heading of a table's column: `client_name` arrives as "Client name". */
export function columnWords(col: { key: string; label: string }): string {
  if (!inFrench()) return col.label;
  return FIELDS[col.key] ?? READS[col.label.toLowerCase()] ?? trWords(col.label, "column");
}

/** One value of a table that is a code written out. Anything a person typed is left alone. */
export const codeWords = (column: string, value: string): string =>
  inFrench() && CODE_COLUMN.test(column) ? trWords(value) : value;

/** A chart's category as the server wrote it: "Mar 2026", "Q1 2026", "In progress", "Other". */
export function pointWords(x: string, axis?: string | null): string {
  if (!inFrench()) return x;
  if (x === "(none)") return tr("(none)");
  if (x === "Other" || x === "Yes" || x === "No") return trc(x, "chart");
  const month = /^[A-Z][a-z]{2} \d{4}$/.test(x) ? new Date(`1 ${x}`) : null;
  if (month && !Number.isNaN(month.getTime())) return month.toLocaleDateString("fr-FR", { month: "short", year: "numeric" });
  const quarter = /^Q([1-4]) (\d{4})$/.exec(x);
  if (quarter) return `T${quarter[1]} ${quarter[2]}`;
  return codeWords((axis ?? "").toLowerCase().replace(/ /g, "_"), x);
}

/**
 * A title the server fell back on because the assistant gave none: the name of
 * the read ("Cash requests"), or a button's "Open Invoices". One the assistant
 * wrote is already in the language of the question.
 */
export function titleWords(title: string): string {
  if (!inFrench()) return title;
  const read = READS[title.toLowerCase()];
  return read ? upperFirst(read) : title;
}

export function linkWords(link: { label: string; route: string }): string {
  const screen = inFrench() ? screenByRoute(link.route) : undefined;
  if (!screen) return link.label;
  if (link.label === `Open ${screen.title}`) return tv("Open {{screen}}", { screen: screenName(screen) });
  return link.label === screen.title ? screenName(screen) : link.label;
}

/** A Space by its name on the menu; the one that covers everything has its own. */
export const scopeWords = (scope: { key: string; label: string }): string =>
  scope.key === "all" ? tr(scope.label) : navT(i18n.t.bind(i18n), scope.label);
