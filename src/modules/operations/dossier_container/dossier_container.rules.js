/**
 * Which stored line, and which stored box, each one in a new list is. Pure.
 *
 * The containers window sends the WHOLE list, and saving it used to mean delete
 * everything and write it again. The boxes came back with new ids, and a
 * delivery note points at a box by its id: so opening the window and pressing
 * Save, with nothing changed, made the file forget what the client had already
 * signed for. The same three boxes read "still to deliver" and could be put on
 * a second truck. On a line with no container numbers it could not be saved at
 * all, because the note was left naming nothing. (Full QA, 23/12/2026.)
 *
 * So a list is now compared with what the file holds, and a box stays the same
 * box.
 */
"use strict";

const { containerNumber } = require("@praxis/shared");

const lineId = (l) => l.dossier_container_line_id || null;
const unitId = (u) => u.dossier_container_unit_id || null;
const numberOf = (u) => (u.container_no ? containerNumber.clean(u.container_no) : null);

/**
 * @param before the file's lines, each with its `units`
 * @param sent   the new list, in order, each with its `units`
 * @returns {{ lines: Array<{ line, held, units: Array<{ unit, held }> }>, goneLines, goneUnits }}
 *   `held` is the stored row it is, or null for a new one; `gone*` are the
 *   stored rows the new list leaves out.
 */
function pairUp(before, sent) {
  const freeLines = new Map(before.map((l) => [lineId(l), l]));
  const heldLine = new Map();
  const claimLine = (i, l) => { heldLine.set(i, l); freeLines.delete(lineId(l)); };
  sent.forEach((l, i) => { const held = freeLines.get(lineId(l)); if (held) claimLine(i, held); });
  // A caller that knows no ids (the assistant, a window opened before this
  // release) still means the line it is looking at: the first free one of its type.
  sent.forEach((l, i) => {
    if (heldLine.has(i)) return;
    const held = [...freeLines.values()].find((x) => x.container_type_ref_id === l.container_type_ref_id);
    if (held) claimLine(i, held);
  });

  const stored = before.flatMap((l) => (l.units || []).map((u) => ({ ...u, line: lineId(l) })));
  const freeUnits = new Map(stored.map((u) => [unitId(u), u]));
  const heldUnit = new Map();
  const all = sent.flatMap((l, i) => (l.units || []).map((u, j) => ({ u, at: `${i}.${j}`, line: i })));
  const claimUnit = (at, u) => { heldUnit.set(at, u); freeUnits.delete(unitId(u)); };
  // The NUMBER first, and the id second. A number names one box in the world,
  // so two rows that swapped numbers are the same two boxes; the id is what
  // recognises a box whose number was mistyped and is being corrected.
  for (const { u, at } of all) {
    const no = numberOf(u);
    const held = no && [...freeUnits.values()].find((x) => numberOf(x) === no);
    if (held) claimUnit(at, held);
  }
  for (const { u, at } of all) {
    const held = !heldUnit.has(at) && unitId(u) && freeUnits.get(unitId(u));
    if (held) claimUnit(at, held);
  }
  // A box nobody has numbered yet is any unnumbered box of the same line.
  for (const { u, at, line } of all) {
    if (heldUnit.has(at) || numberOf(u) || unitId(u) || !heldLine.has(line)) continue;
    const held = [...freeUnits.values()].find((x) => !x.container_no && x.line === lineId(heldLine.get(line)));
    if (held) claimUnit(at, held);
  }

  return {
    lines: sent.map((l, i) => ({
      line: l,
      held: heldLine.get(i) || null,
      units: (l.units || []).map((u, j) => ({ unit: u, held: heldUnit.get(`${i}.${j}`) || null })),
    })),
    goneLines: [...freeLines.values()],
    goneUnits: [...freeUnits.values()],
  };
}

/** How many boxes of a line have no number of their own yet. */
const unnumbered = (l) => (Number(l.qty) || 0) - (l.units || []).length;

/** How many boxes of each line the notes took without their numbers. */
function handedOver(notes) {
  const out = new Map();
  for (const n of notes) if (lineId(n)) out.set(lineId(n), (out.get(lineId(n)) || 0) + (Number(n.qty) || 0));
  return out;
}

/**
 * The file's lines with what the delivery notes already hand over: each box
 * names its note, each line counts what left it without a number. The window
 * locks those rather than offering a Remove the save would refuse.
 */
function withNotes(lines, notes) {
  const boxes = new Map(notes.filter(unitId).map((n) => [unitId(n), { doc_number: n.doc_number, status: n.status }]));
  const handed = handedOver(notes);
  return lines.map((l) => ({
    ...l,
    handed_over: handed.get(lineId(l)) || 0,
    units: (l.units || []).map((u) => ({ ...u, delivery_note: boxes.get(unitId(u)) || null })),
  }));
}

/**
 * What the new list would take away from a delivery note that is out, or signed.
 *
 * @param paired what `pairUp` returned
 * @param notes  rows of `repo.onLiveNotes`: a box id, or a line id with how many
 *               of it were handed over without their numbers
 * @returns "UNIT" | "NUMBER" | "LINE" | "QUANTITY" | null
 */
function againstTheNotes(paired, notes) {
  const boxes = new Set(notes.map(unitId).filter(Boolean));
  if (paired.goneUnits.some((u) => boxes.has(unitId(u)))) return "UNIT";
  // Its number can be corrected, and not emptied: the note names the box by it.
  const emptied = ({ unit, held }) => held && numberOf(held) && unit.container_no !== undefined && !numberOf(unit);
  if (paired.lines.some((l) => l.units.some((u) => emptied(u) && boxes.has(unitId(u.held))))) return "NUMBER";
  const handed = handedOver(notes);
  if (paired.goneLines.some((l) => handed.has(lineId(l)))) return "LINE";
  for (const { line, held } of paired.lines) {
    if (!held) continue;
    // The boxes with a number are counted by their number; what the notes took
    // without one has to fit in the rest of the quantity. Judged only when the
    // rest got smaller: a file already short of it (the same boxes on two notes)
    // is still saved, or nobody could correct anything else on it.
    const out = handed.get(lineId(held)) || 0;
    if (out > unnumbered(line) && unnumbered(line) < unnumbered(held)) return "QUANTITY";
  }
  return null;
}

/**
 * Where a container whose number has just come goes on the file (DEL-06): the box
 * of its type listed without a number, else a free place on a line of its type,
 * else that line counts one more, else a line of its own.
 *
 * @param lines the file's, as `withNotes` gives them: what a note took without a
 *              number is not a free place.
 * @returns {{ line: object|null, unit: object|null, qty: number }} the line, the
 *          box that takes the number, and what the line's quantity is now
 */
function placeFor(lines, typeId) {
  const same = lines.filter((l) => l.container_type_ref_id === typeId);
  for (const l of same) {
    const unit = (l.units || []).find((u) => !numberOf(u) && !u.delivery_note);
    if (unit) return { line: l, unit, qty: Number(l.qty) };
  }
  const taken = (l) => (l.units || []).length + (Number(l.handed_over) || 0);
  const free = same.find((l) => taken(l) < Number(l.qty));
  if (free) return { line: free, unit: null, qty: Number(free.qty) };
  const last = same[same.length - 1];
  return last ? { line: last, unit: null, qty: Number(last.qty) + 1 } : { line: null, unit: null, qty: 1 };
}

module.exports = { placeFor, pairUp, againstTheNotes, withNotes, numberOf };
