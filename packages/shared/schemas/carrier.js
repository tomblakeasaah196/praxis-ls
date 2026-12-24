"use strict";
/**
 * Carriers and the authorities that set rates (`rate_provider`, MOD-10).
 *
 * TWO WAYS IN, WITH TWO RIGHTS. Finance keeps the register: every field, and the
 * rates filed against it. Whoever opens files adds the haulier a booking names and
 * nobody has priced yet, by its name and its kind and nothing else (owner,
 * 23/12/2026). What they add is the same row, waiting for Finance to complete it.
 *
 *   KINDS          everything a rate can be scoped to; in step with
 *                  `chk_rate_provider_kind`, where a kind accepted here and
 *                  refused by the CHECK is a 500 on save
 *   CARRIER_KINDS  the ones that move cargo, as opposed to the authorities
 *   codeFromName   the code a name becomes. Finance reads it and nobody can
 *                  change it afterwards, so an accent is dropped with its letter
 *                  kept: BENOUE, never B_NOU
 *   create, update the register's own forms
 *   fromFile       the two answers asked inside a file
 */
const { z } = require("zod");

const CARRIER_KINDS = Object.freeze(["SHIPPING_LINE", "AIRLINE", "TRUCKING", "RAIL", "BARGE", "COURIER"]);
const KINDS = Object.freeze([...CARRIER_KINDS, "PORT_AUTHORITY", "CUSTOMS_AUTHORITY", "OTHER"]);

const CODE_MAX = 64;

const codeFromName = (name, max = CODE_MAX) =>
  String(name || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, max);

// ISO 3166-1 alpha-2, stored as typed. Optional: plenty of small hauliers are
// added mid-booking by someone who knows the name and nothing else.
const country = z
  .string()
  .length(2)
  .regex(/^[A-Za-z]{2}$/, "must be a 2-letter country code")
  .transform((s) => s.toUpperCase())
  .nullish();
const carrierCode = z.string().max(20, "A carrier code has at most 20 characters.").nullish();
const name = z.string().min(1, "Type a name.");

const create = z.object({
  kind: z.enum(KINDS),
  code: z.string().min(1, "Type a code.").max(CODE_MAX, "A code has at most 64 characters."),
  name,
  carrier_code: carrierCode,
  country_code: country,
  sort_order: z.number().int().optional(),
  is_active: z.boolean().optional(),
});

const update = z.object({
  name: name.optional(),
  carrier_code: carrierCode,
  country_code: country,
  sort_order: z.number().int().optional(),
  is_active: z.boolean().optional(),
});

/** OTHER is a carrier too, on a leg nobody else moves. An authority never is. */
const fromFile = z
  .object({
    name: z
      .string()
      .trim()
      .max(120, "A name has at most 120 characters.")
      // A name of signs alone would have no code to be found by.
      .refine((s) => codeFromName(s) !== "", "Enter the carrier's name."),
    kind: z.enum([...CARRIER_KINDS, "OTHER"]),
  })
  .strict();

// Named exports: see common.js.
exports.KINDS = KINDS;
exports.CARRIER_KINDS = CARRIER_KINDS;
exports.codeFromName = codeFromName;
exports.create = create;
exports.update = update;
exports.fromFile = fromFile;
