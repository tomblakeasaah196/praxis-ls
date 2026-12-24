/**
 * What the Containers window holds while it is open, and what it sends.
 *
 * Pure, so the rules can be tested without a screen. The shape and its messages
 * are the server's own (`fileContainers` in @shared): what this window marks is
 * exactly what the save would refuse.
 */
import { containerNumber, fileContainers } from "@shared";
import type * as api from "@/lib/operations-api";

/**
 * One box. The number and the seal are what a delivery note is signed against;
 * the rest is what makes a charge per box and per day exact. A booking rarely
 * knows any of it, and a file that only knows how many boxes there are is
 * complete.
 */
export type BoxDraft = {
  /** This row on the screen. */
  key: string;
  /** The stored box it is: null for one added here. */
  id: string | null;
  container_no: string;
  seal_no: string;
  gross_weight_kg: string;
  tare_kg: string;
  temperature_c: string;
  imdg_class: string;
  out_of_port_on: string;
  discharged_on: string;
  returned_on: string;
  notes: string;
  /** The delivery note that already hands it over: it stays on the file. */
  note: api.ContainerUnit["delivery_note"];
  /** Is the detail under the number open? Never sent. */
  open: boolean;
};

export type LineDraft = {
  key: string;
  id: string | null;
  container_type_ref_id: string;
  load_mode_ref_id: string;
  qty: string;
  units: BoxDraft[];
  /** How many of it left on a delivery note without a number. */
  handedOver: number;
};

let nextKey = 0;
const newKey = () => `c${(nextKey += 1)}`;
const text = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const day = (v: string | null | undefined) => (v || "").slice(0, 10);

export const blankBox = (container_no = ""): BoxDraft => ({
  key: newKey(), id: null, container_no, seal_no: "", gross_weight_kg: "", tare_kg: "", temperature_c: "", imdg_class: "",
  out_of_port_on: "", discharged_on: "", returned_on: "", notes: "", note: null, open: false,
});

export const blankLine = (): LineDraft => ({
  key: newKey(), id: null, container_type_ref_id: "", load_mode_ref_id: "", qty: "1", units: [], handedOver: 0,
});

/** The file's containers as the window opens them: one empty line when it has none. */
export function draftOf(lines: api.ContainerLine[]): LineDraft[] {
  if (!lines.length) return [blankLine()];
  return lines.map((l) => ({
    key: newKey(),
    id: l.dossier_container_line_id ?? null,
    container_type_ref_id: l.container_type_ref_id,
    load_mode_ref_id: l.load_mode_ref_id || "",
    qty: String(l.qty),
    handedOver: Number(l.handed_over) || 0,
    units: (l.units || []).map((u) => ({
      key: newKey(),
      id: u.dossier_container_unit_id ?? null,
      container_no: text(u.container_no),
      seal_no: text(u.seal_no),
      gross_weight_kg: text(u.gross_weight_kg),
      tare_kg: text(u.tare_kg),
      temperature_c: text(u.temperature_c),
      imdg_class: text(u.imdg_class),
      out_of_port_on: day(u.out_of_port_on),
      discharged_on: day(u.discharged_on),
      returned_on: day(u.returned_on),
      notes: text(u.notes),
      note: u.delivery_note ?? null,
      open: false,
    })),
  }));
}

const FACTS = [
  "container_no", "seal_no", "gross_weight_kg", "tare_kg", "temperature_c", "imdg_class",
  "out_of_port_on", "discharged_on", "returned_on", "notes",
] as const;

/** A box counts the moment anything is known about it. One added by mistake and
 *  left empty is not sent; one that is on a delivery note always is. */
export const boxCounts = (u: BoxDraft) => Boolean(u.note) || FACTS.some((k) => u[k].trim());

const orNull = (s: string) => s.trim() || null;
/** A number as typed, decimal comma included: -18,5 is a temperature. What is
 *  not a number goes as NaN, for the rule to refuse in words. */
const numberOrNull = (s: string) => (s.trim() ? Number(s.trim().replace("−", "-").replace(",", ".")) : null);

/** The whole list, as the save sends it. Only what this window shows is in it:
 *  the server keeps what it is not told about, a line's weight for one. */
export const linesToSend = (rows: LineDraft[]): api.ContainerLine[] =>
  rows.map((r, i) => ({
    ...(r.id ? { dossier_container_line_id: r.id } : {}),
    seq: (i + 1) * 10,
    container_type_ref_id: r.container_type_ref_id,
    load_mode_ref_id: r.load_mode_ref_id || null,
    qty: r.qty.trim() ? Number(r.qty) : NaN,
    units: r.units.filter(boxCounts).map((u) => ({
      ...(u.id ? { dossier_container_unit_id: u.id } : {}),
      container_no: orNull(u.container_no),
      seal_no: orNull(u.seal_no),
      gross_weight_kg: numberOrNull(u.gross_weight_kg),
      tare_kg: numberOrNull(u.tare_kg),
      temperature_c: numberOrNull(u.temperature_c),
      imdg_class: orNull(u.imdg_class),
      out_of_port_on: orNull(u.out_of_port_on),
      discharged_on: orNull(u.discharged_on),
      returned_on: orNull(u.returned_on),
      notes: orNull(u.notes),
    })),
  }));

/** Where a message goes: `<row key>.<field>`. */
export const at = (key: string, field: string) => `${key}.${field}`;

/** Everything the save would refuse, by the box it is about. Empty when it can be saved. */
export function errorsOf(rows: LineDraft[]): Map<string, string> {
  const out = new Map<string, string>();
  const say = (key: string | undefined, field: string, message: string) => {
    if (key && !out.has(at(key, field))) out.set(at(key, field), message);
  };
  const lines = linesToSend(rows);
  const boxes = rows.map((r) => r.units.filter(boxCounts));
  const read = fileContainers.replace.safeParse({ lines });
  if (!read.success) {
    for (const { path, message } of read.error.issues) {
      const [, line, field, unit, detail] = path as [string, number, string, number | undefined, string | undefined];
      if (field === "units" && unit !== undefined) say(boxes[line]?.[unit]?.key, String(detail), message);
      else say(rows[line]?.key, String(field), message);
    }
  }
  for (const p of fileContainers.problems(lines)) {
    say(p.unit === undefined ? rows[p.line].key : boxes[p.line][p.unit].key, p.field, p.message);
  }
  for (const u of boxes.flat()) {
    if (u.note && !u.container_no.trim()) say(u.key, "container_no", "This container is already on a delivery note, so it needs its number.");
  }
  return out;
}

/** Does the last digit disagree with the rest? A warning, never a refusal: the
 *  paper has to say what is painted on the box, and some are painted wrong. */
export function lastDigitDoubtful(value: string): boolean {
  const no = containerNumber.clean(value);
  return no.length === 11 && containerNumber.isContainerNumber(no) && !containerNumber.checkDigitFits(no);
}

/** The container numbers in a piece of text, however it separates them. Read as
 *  shapes, not split on spaces: people write "MSKU 123456 5". */
export const numbersIn = (value: string): string[] => [
  ...new Set((value.toUpperCase().match(/\b[A-Z]{4}[\s-]?\d{3}[\s-]?\d{3}(?:[\s-]?\d\b)?/g) || []).map(containerNumber.clean)),
];

/**
 * A list pasted into one box: the first number goes there, the others into the
 * line's next empty boxes, then into new ones. A number the line already has is
 * passed over, and the quantity follows when there are now more boxes than it says.
 */
export function pasteInto(line: LineDraft, key: string, numbers: string[]): LineDraft {
  const start = line.units.findIndex((u) => u.key === key);
  const already = new Set(line.units.filter((u) => u.key !== key).map((u) => containerNumber.clean(u.container_no)));
  const queue = numbers.filter((n) => !already.has(n));
  const units = line.units.map((u, i) => {
    if (!queue.length || i < start || (i > start && u.container_no.trim())) return u;
    return { ...u, container_no: queue.shift()! };
  });
  return withRoom({ ...line, units: [...units, ...queue.map((n) => blankBox(n))] });
}

/** Raise the quantity to the boxes listed: adding a sixth box means there are six. */
export const withRoom = (line: LineDraft): LineDraft =>
  line.units.length > (Number(line.qty) || 0) ? { ...line, qty: String(line.units.length) } : line;
