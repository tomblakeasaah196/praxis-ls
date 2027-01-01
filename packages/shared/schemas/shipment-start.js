"use strict";
/**
 * The client's shipment answers when accepting a quotation on its link
 * (end-to-end test 17/12/2026, row E2E-37; owner answer 12): when the cargo
 * is ready, who to call at pickup, who to call at delivery. Every one is
 * optional: the client may skip the whole step and the file opens anyway.
 *
 * And, where the service needs it and nobody knew it, the port the goods leave
 * from (OPS-13, owner decision D15 of 31/12/2026): the port, or "I do not know it
 * yet", never both. `ORIGIN_FIELDS` are apart from `FIELDS`, which are the file's
 * own columns: a port goes on a file only where the file has none.
 *
 * Shared because the link page must refuse what the API refuses, in the same
 * words: a ready date the server will not take, discovered after pressing
 * Save, is the failure this module exists to prevent.
 */
const { z } = require("zod");

/** A day on the wire is ISO (YYYY-MM-DD); the page shows it day-first. */
const isoDay = z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a valid date");
/** Blank is absent, never a stored empty string. */
const blank = (v) => (v === null || (typeof v === "string" && v.trim() === "") ? undefined : v);
const name = z.preprocess(blank, z.string().trim().min(2, "At least 2 letters").max(120).optional());
const phone = z.preprocess(
  blank,
  z.string().trim().max(40).regex(/^[+0-9 ().]{6,40}$/, "Use digits, spaces and a leading +").optional(),
);

const FIELDS = [
  "cargo_ready_date",
  "pickup_contact_name", "pickup_contact_phone",
  "delivery_contact_name", "delivery_contact_phone",
];

const ORIGIN_FIELDS = ["origin_port", "origin_place_id", "origin_unknown"];

const answers = z.object({
  cargo_ready_date: z.preprocess(blank, isoDay.optional()),
  pickup_contact_name: name,
  pickup_contact_phone: phone,
  delivery_contact_name: name,
  delivery_contact_phone: phone,
  /** The port in words, and the library's port when they picked one. */
  origin_port: z.preprocess(blank, z.string().trim().min(2, "At least 2 letters").max(200).optional()),
  origin_place_id: z.preprocess(blank, z.string().guid().optional()),
  /** "I do not know it yet". */
  origin_unknown: z.preprocess((v) => (v === false ? undefined : v), z.literal(true).optional()),
}).strict()
  .refine((v) => !(v.origin_unknown && (v.origin_port || v.origin_place_id)), {
    path: ["origin_unknown"], message: "Give the port, or say it is not known yet",
  })
  .refine((v) => !v.origin_place_id || v.origin_port, { path: ["origin_port"], message: "Say the port's name too" });

/** True when the client answered at least one question. */
const answeredAny = (v) => [...FIELDS, ...ORIGIN_FIELDS].some((k) => v && v[k] !== undefined && v[k] !== null && v[k] !== "");

exports.FIELDS = FIELDS;
exports.ORIGIN_FIELDS = ORIGIN_FIELDS;
exports.answers = answers;
exports.answeredAny = answeredAny;
