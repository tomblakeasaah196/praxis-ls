"use strict";
/**
 * The containers of an operations file: the whole list, as the Containers window
 * sends it and PUT /operations/:id/containers accepts it.
 *
 *   replace   the shape. Every message is a sentence for the person typing, and
 *             the window shows it under the box it is about.
 *   problems  what one row cannot say about itself: more boxes than the line's
 *             quantity, one number on the file twice, and a number that is not
 *             one, unless the file holds it already.
 *
 * Nothing but the type and the quantity is ever required. A line that only knows
 * "3 x 40' HC" is complete and normal: the numbers arrive with the Bill of
 * Lading, days later.
 */
const { z } = require("zod");
const { clean, isContainerNumber, mayBeWritten, NOT_A_NUMBER } = require("../rules/container-number");

const WEIGHT = "Enter a weight in kilograms.";
const QUANTITY = "Enter how many there are, from 1 to 1,000.";

const text = (max) => z.string().trim().max(max, "This text is too long.").nullable().optional();
const kilos = z.number(WEIGHT).nonnegative(WEIGHT).max(9999999, "This number is too high.").nullable().optional();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a date.").nullable().optional();
const id = z.string().guid().nullable().optional();

const unit = z.object({
  // Which stored box this is, when the caller knows: it is what keeps a box the
  // same box, with its delivery notes, when its number is corrected.
  dossier_container_unit_id: id,
  // Its shape is asked in `problems`, which knows what the file already holds.
  container_no: z.string().max(40, "This text is too long.").transform((s) => clean(s) || null).nullable().optional(),
  seal_no: text(40),
  tare_kg: kilos,
  gross_weight_kg: kilos,
  temperature_c: z.number("Enter a temperature.").min(-200, "This number is too low.").max(200, "This number is too high.").nullable().optional(),
  imdg_class: text(10),
  discharged_on: date,
  out_of_port_on: date,
  returned_on: date,
  notes: text(400),
});

const line = z.object({
  dossier_container_line_id: id,
  seq: z.number().int().optional(),
  container_type_ref_id: z.string("Choose a container type.").guid("Choose a container type."),
  load_mode_ref_id: id,
  // A quantity of zero is a line that should have been deleted; the cap is a
  // typo guard, not a business limit: no single file moves 1000 boxes.
  qty: z.number(QUANTITY).int(QUANTITY).positive(QUANTITY).max(1000, QUANTITY),
  gross_weight_kg: kilos,
  volume_cbm: z.number().nonnegative().nullable().optional(),
  notes: text(400),
  units: z.array(unit).max(1000).optional(),
});

/** The whole collection, replaced in one call. An empty array is legitimate and
 *  means "this file has no containers": it is how the last row is removed. */
const replace = z.object({ lines: z.array(line).max(200, "At most 200 lines.") });

/** One container more, by its number, from a paper of the file (DEL-06). */
const addNumber = z.object({
  container_no: z.string().transform(clean).refine(isContainerNumber, { message: NOT_A_NUMBER }),
  container_type_ref_id: z.string("Choose a container type.").guid("Choose a container type."),
}).strict();

/**
 * What is wrong with the list as a whole, each with the box it belongs to.
 *
 * @param held the container numbers the file holds today: they are never refused.
 * @returns {Array<{ code, message, line: number, unit?: number, field: "qty" | "container_no" }>}
 */
function problems(lines, held = []) {
  const out = [];
  const seen = new Set();
  (lines || []).forEach((l, i) => {
    const units = Array.isArray(l.units) ? l.units : [];
    // A line's quantity is the number of boxes on it. Letting the two disagree
    // would make every count downstream wrong.
    if (units.length > (Number(l.qty) || 0)) {
      out.push({ code: "TOO_MANY_UNITS", line: i, field: "qty", message: "This line lists more containers than its quantity. Raise the quantity, or remove a container." });
    }
    units.forEach((u, j) => {
      const no = clean(u.container_no);
      if (!no) return;
      if (!mayBeWritten(no, held)) out.push({ code: "CONTAINER_NUMBER", line: i, unit: j, field: "container_no", message: NOT_A_NUMBER });
      // Unique across the WHOLE file, not just a line: the same box cannot be
      // both a reefer and a flat rack on one job.
      if (seen.has(no)) out.push({ code: "DUPLICATE_CONTAINER", line: i, unit: j, field: "container_no", message: "This container number is already on this file." });
      seen.add(no);
    });
  });
  return out;
}

// Named exports: see common.js.
exports.replace = replace;
exports.addNumber = addNumber;
exports.problems = problems;
