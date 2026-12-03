/**
 * API F-15. `PUT /api/tenant/permissions/grant` writes the RBAC grant matrix —
 * the table that decides who can do what — and had no validator at all.
 *
 * It is not injectable: the repo is SQL-parameterised and coerces the five
 * permission flags with `!!`. The problem is different, and worse in its own
 * way. `role_id` and `module_key` were unchecked, so a non-UUID `role_id`
 * reached Postgres, raised `22P02`, and came back as `400 INVALID_VALUE` — a
 * FOURTH validation-error shape (F-2), arrived at through the database rather
 * than the validator, with no `fields` naming the bad value.
 *
 * The `!!` coercion is its own hazard: `{"can_delete": "false"}` is a truthy
 * string, so a client that sends booleans as strings grants delete when it
 * meant to revoke it. `z.boolean()` rejects that outright instead of quietly
 * turning it into `true`.
 */
"use strict";

const { z } = require("zod");
const { body, passthrough } = require("../../../shared/http/validate");

/** MOD-<1 to 4 digits>, an optional letter, an optional -WORD suffix. */
const MODULE_KEY = /^MOD-\d{1,4}[A-Z]?(?:-[A-Z]{2,20})?$/i;

const grant = z
  .object({
    role_id: z.string().guid(),
    // "MOD-67", and the lettered keys the registry also seeds: MOD-00A and
    // MOD-00B (the dashboards), MOD-05B, MOD-64C, MOD-01-DOC, MOD-20-INTAKE.
    // The pattern allowed digits only, so the permission matrix could not save
    // a single tick on any of those rows: four refused saves on 2 Dec 2026,
    // each one a box that snapped back with "expected a module key".
    module_key: z
      .string()
      .trim()
      .regex(MODULE_KEY, "expected a module key like MOD-67"),
    can_create: z.boolean().optional(),
    can_read: z.boolean().optional(),
    can_update: z.boolean().optional(),
    can_delete: z.boolean().optional(),
    can_approve: z.boolean().optional(),
    // 12771. Optional like the rest, and an OMITTED flag now means "leave it
    // as it is" rather than "revoke it" — see permission.repo.upsertGrant.
    can_export: z.boolean().optional(),
    can_validate: z.boolean().optional(),
    can_disburse: z.boolean().optional(),
    // Calls audit PR-7 (O5). Omitted = unchanged, like the rest.
    can_test: z.boolean().optional(),
  })
  // No unknown keys: a misspelled `can_aprove` would otherwise be dropped and
  // the grant written as false. On the permission matrix specifically, a
  // silently-dropped flag is a privilege change nobody asked for.
  .strict();

module.exports = { ...passthrough, grant: body(grant), schemas: { grant } };
