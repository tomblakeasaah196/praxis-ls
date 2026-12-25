/**
 * A charge retired from the Financial Dictionary goes on no new line. The
 * pickers do not offer it, and this is the same answer when the line is saved,
 * never only in the picker: a screen left open since yesterday, a pasted sheet
 * or an assistant can still name it (QUO-03).
 *
 * A paper that already names it keeps it. `kept` is the lines it has, or the
 * lines the client accepted: those are saved, printed and posted as before.
 *
 * The refusal names what takes its place, with the codes: the charge paid on
 * behalf and the service that replaced it carry the same name.
 */
"use strict";

const { dictionarySibling } = require("@praxis/shared");
const { AppError } = require("../../utils/errors");

const idOf = (l) => (l && l.dictionary_item_id ? String(l.dictionary_item_id) : null);
const named = (item) => `${item.label_en || item.label_fr} (${item.code})`;

/** The line of the same service offered today: billed where it was billed, ours where it was our cost. */
function insteadOf(item) {
  const context = dictionarySibling.modeOf(item.direction) === "own" ? "own" : "billed";
  return dictionarySibling.presetFor(context, item.offered || []);
}

/**
 * @param {object[]} lines        the lines about to be saved
 * @param {object[]} [o.kept]     the lines whose charges stay allowed
 */
async function assertOffered(client, lines, { kept = [] } = {}) {
  const had = new Set(kept.map(idOf).filter(Boolean));
  const asked = [...new Set((lines || []).map(idOf).filter((id) => id && !had.has(id)))];
  if (!asked.length) return;
  const { rows } = await client.query(
    `SELECT di.dictionary_item_id, di.code::text AS code, di.label_en, di.label_fr, di.direction,
            (SELECT jsonb_agg(jsonb_build_object('dictionary_item_id', t.dictionary_item_id, 'code', t.code::text,
                      'label_en', t.label_en, 'label_fr', t.label_fr, 'direction', t.direction) ORDER BY t.code)
               FROM dictionary_item t
              WHERE t.sibling_group = di.sibling_group AND t.is_active) AS offered
       FROM dictionary_item di
      WHERE di.dictionary_item_id = ANY($1::uuid[]) AND NOT di.is_active
      ORDER BY di.code`,
    [asked],
  );
  if (!rows || !rows.length) return;
  const at = rows.map((item) => ({
    line_no: lines.findIndex((l) => idOf(l) === String(item.dictionary_item_id)) + 1,
    label: item.label_en, label_fr: item.label_fr, code: item.code,
    instead: insteadOf(item),
  }));
  const said = at.map((x) => `${named({ ...x, label_en: x.label })} is no longer offered.${x.instead ? ` Use ${named(x.instead)}.` : ""}`);
  throw new AppError("CHARGE_RETIRED", said.join(" "), 422, { lines: at });
}

module.exports = { assertOffered };
