"use strict";
/**
 * How a customs regime is written, and which way its goods go.
 *
 * A regime has two codes while Cameroon moves from one system to the other: the
 * SYDONIA++ code everybody knows (IM4) and the CAMCIS declaration model that
 * replaced it (IMP). The row's own `code` is the old one, because files and
 * transit orders already hold it, and because it is the finer of the two: EX1
 * and EX8 are both EXD. The CAMCIS code, the direction and the "when to use"
 * text are the row's `extra`.
 *
 * CAMCIS comes first everywhere (owner, 29/12/2026): "IMP (IM4) Home Use". A
 * company outside Cameroon leaves it blank and reads "IM4 Home Use"; one that
 * only has the new code types it as the code, and it is written once.
 *
 *   extra    { camcis, direction, when_en, when_fr }
 */

const DIRECTIONS = Object.freeze(["IMPORT", "EXPORT"]);

const text = (v) => String(v ?? "").trim();
const upper = (v) => text(v).toUpperCase();

/** "IMP (IM4)", or the one code there is. */
const codes = (code, camcis) => {
  const old = text(code);
  const now = upper(camcis);
  if (!now || now === upper(old)) return old;
  return old ? `${now} (${old})` : now;
};

/** "IMP (IM4) Home Use". */
const label = (code, camcis, name) => [codes(code, camcis), text(name) === text(code) ? "" : text(name)].filter(Boolean).join(" ");

/**
 * Import or export: what the company's list says of the regime, or, for one it
 * says nothing of, what the SYDONIA code itself says (IM*, EX*). Null when
 * neither does.
 */
const direction = (code, extra) => {
  const said = upper(extra && extra.direction);
  if (DIRECTIONS.includes(said)) return said;
  if (/^IM/.test(upper(code))) return "IMPORT";
  if (/^EX/.test(upper(code))) return "EXPORT";
  return null;
};

exports.DIRECTIONS = DIRECTIONS;
exports.codes = codes;
exports.label = label;
exports.direction = direction;
