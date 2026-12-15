"use strict";
/**
 * Document Numbering: one definition of a numbering scheme for every way in
 * (Settings › Document Numbering, PUT /numbering-schemes, the general settings
 * API and the AI), and the one formatter the server allocates with and the
 * screen previews with.
 *
 * Owner decisions of 15/12/2026 (audit D4, D5):
 *   - Each company's Document Prefix (Corporate Entities) always leads its
 *     numbers: SLAS-INV-2026-0042. A scheme sets Code, Padding, Reset and
 *     Separator. It has no prefix, so a scheme can no longer replace a
 *     company's prefix (DN-02) or make two companies issue the same number
 *     (DN-03).
 *   - A series may be given a starting number while it has issued nothing
 *     that year.
 *
 * Reset is yearly or never. "monthly" used to be accepted by the general
 * settings API, but no month was printed and the counter restarted yearly, so
 * numbers repeated every year (DN-07). Padding is 1 to 10 everywhere.
 *
 * An empty Code or Separator is a choice: "" means the part is left out
 * (DN-01). Only a key that is absent falls back to the default.
 */
const { z } = require("zod");

const RESETS = ["yearly", "never"];
const CODE_MAX = 12;
const SEPARATOR_MAX = 3;
const PADDING_MIN = 1;
const PADDING_MAX = 10;
const START_MAX = 99999999;

const PREFIX_MESSAGE = "The prefix comes from each company's Document Prefix in Corporate Entities.";

const scheme = z
  .object({
    // Refused rather than dropped, so a caller that still sends one is told why.
    prefix: z.never({ error: PREFIX_MESSAGE }).optional(),
    code: z
      .string()
      .trim()
      .max(CODE_MAX, `At most ${CODE_MAX} characters.`)
      .regex(/^\S*$/, "No spaces in a code.")
      .optional(),
    padding: z
      .number({ error: "Enter the padding as a whole number." })
      .int("Enter the padding as a whole number.")
      .min(PADDING_MIN, `From ${PADDING_MIN} to ${PADDING_MAX} digits.`)
      .max(PADDING_MAX, `From ${PADDING_MIN} to ${PADDING_MAX} digits.`)
      .optional(),
    reset: z.enum(RESETS, { error: "Reset is every year or never." }).optional(),
    separator: z
      .string()
      .max(SEPARATOR_MAX, `At most ${SEPARATOR_MAX} characters.`)
      .regex(/^[^\sA-Za-z0-9]*$/, "Use punctuation, like - or /.")
      .optional(),
  })
  .strict();

/** PUT /numbering-schemes/:moduleKey */
const put = z.object({ scheme }).strict();

/** The AI's set_numbering_scheme: the series is in the payload, not the URL. */
const aiPut = put.extend({ module_key: z.string().trim().min(1).max(32) });

/** PUT /numbering-schemes/:moduleKey/start: a series' starting number (D5). */
const start = z
  .object({
    entity_id: z.string().uuid("Choose a company."),
    start: z
      .number({ error: "Enter the starting number as a whole number." })
      .int("Enter the starting number as a whole number.")
      .min(1, "The starting number is 1 or more.")
      .max(START_MAX, "That starting number is too large."),
  })
  .strict();

const DEFAULTS = { prefix: "DOC", padding: 4, reset: "yearly", separator: "-" };

/**
 * { prefix, code, padding, reset, separator } + { year, seq } -> the number.
 * prefix, code, year (when reset is yearly and a year is given), then the
 * padded sequence, joined by the separator; an empty part is left out.
 */
function formatNumber(cfg, { year, seq }) {
  const c = { ...DEFAULTS, ...cfg };
  const parts = [];
  if (c.prefix) parts.push(c.prefix);
  if (c.code) parts.push(c.code);
  if (c.reset === "yearly" && year) parts.push(String(year));
  const pad = Number.isFinite(Number(c.padding)) ? Number(c.padding) : DEFAULTS.padding;
  parts.push(String(seq).padStart(pad, "0"));
  return parts.join(c.separator == null ? DEFAULTS.separator : c.separator);
}

module.exports = {
  RESETS,
  CODE_MAX,
  SEPARATOR_MAX,
  PADDING_MIN,
  PADDING_MAX,
  START_MAX,
  PREFIX_MESSAGE,
  DEFAULTS,
  scheme,
  put,
  aiPut,
  start,
  formatNumber,
};
