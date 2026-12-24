/**
 * The packages question while it is being typed (E2E-19): how many, and the
 * three sides of each size in centimetres. Text, as every field holds text; the
 * figures, and the volume they add up to, are read here for both quote forms.
 *
 * The website's wizard imports only the TYPES: this module and the shared rule
 * arrive with the question, not with the quote page (scripts/check-bundle.mjs).
 */
import { figures, volumeOf, type PackageSize } from "@praxis/shared/rules/packages";

export type PackageRow = { qty: string; length: string; width: string; height: string };
/** `volume` is the visitor's own figure, asked only while the sizes do not give one. */
export type PackageDraft = { rows: PackageRow[]; volume: string };
/** The question answered: what was typed, whether a request may go with it, and what of it goes. */
export type PackageAnswer = PackageDraft & {
  ok: boolean;
  send: { package_sizes?: PackageSize[]; volume_cbm?: number };
};

export const EMPTY_ROW: PackageRow = { qty: "", length: "", width: "", height: "" };
export const EMPTY_PACKAGES: PackageDraft = { rows: [EMPTY_ROW], volume: "" };

/** "1,5", "1.5" and "1 200" as numbers; null when blank, NaN when not a number. */
function figure(raw: string): number | null {
  const v = raw.replace(/\s/g, "").replace(",", ".");
  if (!v) return null;
  return /^\d+(\.\d+)?$/.test(v) ? Number(v) : NaN;
}

const typed = (n: number | null | undefined) => (n ? String(n) : "");

/** A request already sent, back as the question's answers ("Same as last time"). */
export function packagesFrom(sizes: PackageSize[] | null | undefined, volume: number | string | null | undefined): PackageAnswer {
  const list = sizes || [];
  return answered({
    rows: list.length
      ? list.map((r) => ({ qty: typed(r.qty), length: typed(r.length_cm), width: typed(r.width_cm), height: typed(r.height_cm) }))
      : EMPTY_PACKAGES.rows,
    volume: volumeOf(list) === null && Number(volume) > 0 ? String(Number(volume)) : "",
  });
}

/** One row as a package size; null when it is blank, "bad" when it is half said. */
function sizeOf(row: PackageRow): PackageSize | "bad" | null {
  const [qty, ...sides] = [row.qty, row.length, row.width, row.height].map(figure);
  const said = sides.filter((n) => n !== null);
  if (qty === null && !said.length) return null;
  if (!qty || !Number.isInteger(qty) || (said.length && (said.length < 3 || !said.every((n) => (n as number) > 0)))) return "bad";
  const [length_cm, width_cm, height_cm] = sides as number[];
  return said.length ? { qty, length_cm, width_cm, height_cm } : { qty };
}

export function readPackages(draft: PackageDraft) {
  const read = draft.rows.map(sizeOf);
  const volume = figure(draft.volume);
  const sizes = read.filter((r): r is PackageSize => r !== null && r !== "bad");
  const sum = figures({ package_sizes: sizes });
  return {
    /** What the request carries: the rows, and the volume when the visitor typed it. */
    send: {
      ...(sizes.length ? { package_sizes: sizes } : {}),
      ...(sum.volume_cbm === null && volume ? { volume_cbm: volume } : {}),
    },
    /** The volume the sizes add up to, or null while any size is missing. */
    sum: sum.volume_cbm,
    /** Which rows are half said, by position. */
    bad: read.flatMap((r, i) => (r === "bad" ? [i] : [])),
    ok: !read.includes("bad") && !Number.isNaN(volume),
  };
}

export function answered(draft: PackageDraft): PackageAnswer {
  const { ok, send } = readPackages(draft);
  return { ...draft, ok, send };
}
