"use strict";
/**
 * Extra charges on a sea import (MOD-28): what a container costs when it stays
 * too long at the port or comes back too late, and the rates that say how much.
 *
 * ── TWO KINDS OF RATE CARD ─────────────────────────────────────────────────
 *
 *   line   a shipping line's own prices in one country: demurrage while the box
 *          is in the port, detention until the empty is back, and the free days
 *          of each destination.
 *   port   a port's own prices: storage, yard occupancy and plugging.
 *
 * Both are DATA, entered by the company from the line's or the port's paper. No
 * price lives in code, and no country, port or line is named here.
 *
 * Shared because the rates window refuses exactly what the API refuses, and says
 * it under the box it is about.
 */
const { z } = require("zod");

/** What a container is, for a price: a tank, a flat rack and an open top are SPECIAL. */
const KINDS = Object.freeze(["DRY", "SPECIAL", "REEFER"]);
const SIZES = Object.freeze(["20", "40", "45"]);
/** A port has no 45' price: it bills one as a 40'. */
const PORT_SIZES = Object.freeze(["20", "40"]);
/** The five charges, in the order they are read: in the port, then outside it. */
const CHARGES = Object.freeze(["DEMURRAGE", "STORAGE", "YARD", "PLUGGING", "DETENTION"]);
/** The two a shipping line bills, and so the two it can give a discount on. */
const LINE_CHARGES = Object.freeze(["DEMURRAGE", "DETENTION"]);

const PRICE = "Enter a price, 0 or more.";
const DAYS = "Enter a number of days, from 0 to 365.";
const PERCENT = "Enter a percentage, from 0 to 100.";
const DATE = "Enter a date.";

const id = z.string().guid();
const date = z.string(DATE).regex(/^\d{4}-\d{2}-\d{2}$/, DATE);
const price = z.number(PRICE).nonnegative(PRICE).max(999999999, "This price is too high.");
const days = z.number(DAYS).int(DAYS).min(0, DAYS).max(365, DAYS);
const percent = z.number(PERCENT).min(0, PERCENT).max(100, PERCENT);
const currency = z.string().trim().length(3).transform((s) => s.toUpperCase());
const code = z.string().trim().min(1).max(40);

/* ── A shipping line's card ───────────────────────────────────────────────── */

const linePrice = z.object({
  first: price, // a day of demurrage, for the first days after the free time
  then: price, //  a day of demurrage after those
  empty: price, // a day of detention
});
const lineSizes = z.object({ 20: linePrice, 40: linePrice, 45: linePrice });
const perKind = z.object({ DRY: days, SPECIAL: days, REEFER: days });

const lineBody = z.object({
  currency,
  /** How many days the first demurrage price lasts, counted after the free time. */
  first_days: days,
  prices: z.object({ DRY: lineSizes, SPECIAL: lineSizes, REEFER: lineSizes }),
  /** The free days of each destination, in the port and to bring back the empty. */
  free: z
    .array(z.object({ zone: code, port: perKind, empty: perKind, first_days: days.nullable().optional() }))
    .min(1, "Enter the free days of at least one destination.")
    .max(40),
});

/* ── A port's card ────────────────────────────────────────────────────────── */

const portPrice = z.object({ 20: price, 40: price });
const portBody = z
  .object({
    currency,
    storage: z.object({
      free_days: days,
      /** Sundays and public holidays are not counted. */
      working_days: z.boolean(),
      /** `to` is the last day of the step; the last step has none. */
      bands: z
        .array(z.object({ to: days.nullable(), local: portPrice, transit: portPrice }))
        .min(1, "Enter at least one storage price.")
        .max(12),
      /** Who gets what part of the storage. Always 100 % together. */
      shares: z
        .array(z.object({ name: z.string().trim().min(1, "Enter a name.").max(60), percent }))
        .min(1)
        .max(6),
      /** The destinations billed at the transit price. */
      transit_zones: z.array(code).max(40),
    }),
    yard: z.object({ after_days: days, amount: portPrice }),
    plugging: z.object({ per_day: portPrice }),
  })
  .superRefine((b, ctx) => {
    const at = (path, message) => ctx.addIssue({ code: "custom", path, message });
    const steps = b.storage.bands;
    steps.forEach((s, i) => {
      const last = i === steps.length - 1;
      if (last && s.to !== null) at(["storage", "bands", i, "to"], "The last price has no last day.");
      if (!last && s.to === null) at(["storage", "bands", i, "to"], DAYS);
      const before = i === 0 ? b.storage.free_days : steps[i - 1].to;
      if (!last && s.to !== null && before !== null && s.to <= before) {
        at(["storage", "bands", i, "to"], "This day must come after the one before it.");
      }
    });
    const sum = b.storage.shares.reduce((a, s) => a + s.percent, 0);
    if (Math.abs(sum - 100) > 0.001) at(["storage", "shares"], "The parts must come to 100 % together.");
  });

/* ── Saving a card ────────────────────────────────────────────────────────── */

/** Where the figures come from, and whether they are only an estimate. */
const origin = {
  effective_from: date,
  is_estimate: z.boolean().optional(),
  source_name: z.string().trim().max(200, "This text is too long.").nullable().optional(),
  source_url: z
    .string()
    .trim()
    .max(500, "This text is too long.")
    .refine((s) => s === "" || /^https?:\/\//i.test(s), { message: "A web address starts with https://" })
    .nullable()
    .optional(),
};

const saveLine = z.object({ rate_provider_id: id, country: z.string().trim().length(2).transform((s) => s.toUpperCase()), body: lineBody, ...origin });
const savePort = z.object({ port_place_id: id, body: portBody, ...origin });

/* ── Asking for a figure ──────────────────────────────────────────────────── */

const box = z.object({
  container_type_ref_id: z.string("Choose a container type.").guid("Choose a container type."),
  qty: z.number("Enter how many there are.").int().min(1, "Enter how many there are.").max(1000),
});

/** What can be tried without changing anything: a day to leave, a day to be back, a discount. */
const tries = {
  leave_on: date.nullable().optional(),
  return_days: days.nullable().optional(),
  discount_percent: percent.nullable().optional(),
};

/**
 * What a file keeps about its extra charges. Null is an answer: the destination
 * is read from the file's own words, the free days are the shipping line's, and
 * there is no discount.
 */
const plan = {
  zone: code.nullable().optional(),
  leave_on: date.nullable().optional(),
  return_days: days.nullable().optional(),
  discount_percent: percent.nullable().optional(),
  free_port_days: days.nullable().optional(),
  free_empty_days: days.nullable().optional(),
};

/** Tried on an operations file, and nothing is changed. What is not sent is what the file keeps. */
const tryOnFile = z.object({ ...tries, ...plan });

/** Kept on it. What is not sent stays as it is. */
const saveOnFile = z.object(plan);
/** The same with the file it is about, for a caller with no address to name it in. */
const saveOnFileById = saveOnFile.extend({ dossier_id: id });

/** Without a file: the simulator in Sales & CRM. */
const compute = z.object({
  dossier_id: id.nullable().optional(),
  rate_provider_id: id.nullable().optional(),
  port_place_id: z.string("Choose the port.").guid("Choose the port."),
  zone: code.nullable().optional(),
  arrived_on: date,
  containers: z.array(box).min(1, "Add at least one container.").max(60),
  free_port_days: days.nullable().optional(),
  free_empty_days: days.nullable().optional(),
  ...tries,
});

/* ── Writing the charges on a paper ───────────────────────────────────────── */

/** On the file's costing. The reason is asked when an approved one takes a new version. */
const updateCosting = z.object({ reason: z.string().trim().max(500, "Keep it under 500 characters.").nullable().optional() });
const updateCostingById = updateCosting.extend({ dossier_id: id });

/** On a quotation: the draft named, or a new one. */
const quoteFile = z.object({ quotation_id: id.nullable().optional() });
/** The assistant adds to a draft somebody named; it does not open one. */
const quoteFileById = z.object({ dossier_id: id, quotation_id: id });
/** The same before there is a file, from the figures of the simulator. */
const quote = quoteFile.extend({ client_id: id.nullable().optional(), question: compute });

/** Which file, and which saved simulation: the ids in an address. */
const ofFile = z.object({ dossierId: id });
const ofSimulation = z.object({ id });

// Named exports: see common.js.
exports.KINDS = KINDS;
exports.SIZES = SIZES;
exports.PORT_SIZES = PORT_SIZES;
exports.CHARGES = CHARGES;
exports.LINE_CHARGES = LINE_CHARGES;
exports.lineBody = lineBody;
exports.portBody = portBody;
exports.saveLine = saveLine;
exports.savePort = savePort;
exports.tryOnFile = tryOnFile;
exports.saveOnFile = saveOnFile;
exports.saveOnFileById = saveOnFileById;
exports.compute = compute;
exports.updateCosting = updateCosting;
exports.updateCostingById = updateCostingById;
exports.quoteFile = quoteFile;
exports.quoteFileById = quoteFileById;
exports.quote = quote;
exports.ofFile = ofFile;
exports.ofSimulation = ofSimulation;
