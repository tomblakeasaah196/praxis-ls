"use strict";
/**
 * Costing request (ENG-04): Sales asks Operations to price a request, every
 * payload. The API's adapter (`costing_request.validator.js`) parses with
 * these, and so does the Request Costing dialog, so "a request the form
 * accepts" and "a request the API accepts" are one definition.
 *
 * ── WHAT IS NOT HERE ────────────────────────────────────────────────────────
 *
 * Whether the request still has the service type's required file fields, who
 * may be assigned (someone who may price costings), and whether a costing is
 * ready to send back are the SERVICE's: each needs the database.
 */

const { z } = require("zod");

/** OPEN (nobody started), IN_PROGRESS (a costing exists), PRICED, CANCELLED. */
const STATUSES = ["OPEN", "IN_PROGRESS", "PRICED", "CANCELLED"];
/** The queue's views: still to price, or everything. */
const VIEWS = ["open", "mine", "priced", "all"];

/** Working days the deadline defaults to: two, at the end of the day. */
const DEFAULT_DAYS = 2;

const guid = z.string().guid();
const optionalGuid = z.preprocess((v) => (v === "" ? null : v), guid.nullish());

/** A moment or a day, as a next step's due date is (lead.js `dueAt`). */
const dueAt = z.string().trim().regex(/^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/, "expected a date, or a date and time");

/**
 * Request Costing. `assigned_to` null sends it to the Operations team; the
 * file fields travel with it so the request carries what the file will need.
 */
const create = z.object({
  quote_request_id: guid,
  due_at: dueAt,
  assigned_to: optionalGuid,
  watcher_ids: z.array(guid).max(20).optional(),
  note: z.preprocess((v) => (v === "" ? undefined : v), z.string().trim().max(2000).optional()),
  file_details: z.record(z.string(), z.unknown()).optional(),
}).strict();

/** Assign (or hand back to the team with null). */
const assign = z.object({ assigned_to: optionalGuid }).strict();

/** The queue's filters. */
const listQuery = z.object({
  view: z.enum(VIEWS).optional(),
  q: z.string().trim().max(120).optional(),
  limit: z.coerce.number().int().positive().max(200).optional(),
  offset: z.coerce.number().int().nonnegative().optional(),
}).passthrough();

/** AI-facing variants carry the request's id in the payload. */
const aiAssign = assign.extend({ costing_request_id: guid });
const aiById = z.object({ costing_request_id: guid }).strict();

module.exports = { STATUSES, VIEWS, DEFAULT_DAYS, create, assign, listQuery, aiAssign, aiById };
