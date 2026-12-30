"use strict";
/**
 * Field-level building blocks reused across domains.
 *
 * These exist so "what is a valid date" is answered once. The API had the same
 * `/^\d{4}-\d{2}-\d{2}$/` written out in several validators and the client had
 * no opinion at all, which is exactly the split the audit's F12 describes.
 */
const { z } = require("zod");
const timezones = require("../data/timezones");

/** A UUID primary key. */
const uuid = z.string().guid("Must be a valid id.");

/**
 * Calendar date, `YYYY-MM-DD`. The wire format the API uses everywhere.
 *
 * The round-trip check is the point: `new Date("2026-02-31")` does NOT return
 * NaN — JavaScript rolls it over to 3 March and reports success. A naive
 * `!Number.isNaN(...)` refinement therefore accepts every impossible date in the
 * calendar, which on an `entry_date` means a journal entry silently posting to
 * the wrong period. Formatting the parsed date back and comparing catches it.
 */
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use the format YYYY-MM-DD.")
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
  }, "That date doesn't exist.");

/**
 * A string that must be present, with the SAME sentence for every way of
 * missing it.
 *
 * Zod's defaults for a wrong type are "Required" and "Expected string, received
 * null", neither of which names the field. That matters now that a cleared
 * control sends an explicit `null` to empty a column: a person who clears a
 * mandatory box should read "Registration type is required.", not a sentence
 * about types.
 */
const requiredString = (label = "This field") =>
  z.string({
    // Zod 3 took `required_error` and `invalid_type_error`; Zod 4 has the one `error`, which
    // sees every issue this constructor raises. Only the wrong-type ones (undefined, null, a
    // number) say "is required"; a failed `.min()` etc. keeps its own words.
    error: (iss) => (iss.code === "invalid_type" ? `${label} is required.` : undefined),
  });

/**
 * A required piece of text.
 *
 * `.trim()` before `.min(1)` on purpose: a field holding only spaces is empty
 * to a person, and the client used to send it happily because its `canSubmit`
 * boolean tested `value !== ""`.
 */
const requiredText = (label = "This field") =>
  requiredString(label).trim().min(1, `${label} is required.`);

/**
 * A required enumeration — a `<select>` whose "—" option is not a real choice.
 *
 * Same reason as `requiredString`: clearing such a control sends `null`, and
 * the bare Zod message for that is a list of every accepted literal.
 */
const requiredEnum = (values, label = "This field") =>
  z.enum(values, {
    // As requiredString: "is required" for a missing or wrong-typed value; a string that is simply
    // not one of the members keeps the enum wording (which names the members).
    error: (iss) => (iss.code === "invalid_type" ? `${label} is required.` : undefined),
  });

/**
 * A money amount.
 *
 * Accepts a numeric STRING as well as a number, because form inputs produce
 * strings and coercing at the schema boundary is better than every call site
 * remembering to `Number()` first. Rejects NaN and Infinity explicitly — a
 * bare `z.number()` accepts both, and `Infinity` reaching a ledger is not a
 * theoretical concern.
 */
const amount = z
  .union([z.number(), z.string()])
  .transform((v) =>
    typeof v === "number" ? v : Number(String(v).replace(/\s/g, "")),
  )
  .refine((n) => Number.isFinite(n), "Enter a number.");

/** An amount that must be greater than zero (an invoice line, a payment). */
const positiveAmount = amount.refine(
  (n) => n > 0,
  "Must be greater than zero.",
);

/** ISO-4217-ish currency code. Cameroon/OHADA defaults to XAF. */
const currency = z
  .string()
  .trim()
  .length(3, "Use a 3-letter currency code.")
  .toUpperCase();

/**
 * An optional field as a FORM sends it: `""` means "not filled in", not "the
 * empty string". Normalising here is what stops empty strings reaching the
 * database, where they are indistinguishable from a deliberate blank. Lifted out
 * of client-master.js so every party schema (client, supplier, and the six
 * nested resources) shares ONE definition rather than redeclaring it.
 */
const blankToUndefined = (schema) =>
  z
    .union([schema, z.literal("")])
    .optional()
    .transform((v) => (v === "" || v === undefined ? undefined : v));

/** An optional trimmed string, `""` → undefined. */
const optionalText = blankToUndefined(z.string().trim());

/**
 * A canonical IANA timezone. Deprecated tzdb links are accepted at the API
 * boundary and normalised (Europe/Kiev → Europe/Kyiv), but arbitrary strings
 * are not — the UI picker and the server share the same 2026b catalogue.
 */
const ianaTimezone = z
  .string()
  .trim()
  .refine(
    (value) => timezones.isValid(value),
    "Choose a timezone from the list.",
  )
  .transform((value) => timezones.normalize(value));
const optionalTimezone = blankToUndefined(ianaTimezone);

/** An optional email, normalised and validated; `""` → undefined. */
const email = blankToUndefined(
  z.string().trim().email("Enter a valid email address."),
);

/** An optional 2-letter country code, upper-cased; `""` → undefined. */
const countryCode = blankToUndefined(
  z.string().trim().length(2, "Use a 2-letter country code.").toUpperCase(),
);

/** An optional ISO date (`YYYY-MM-DD`, round-trip validated); `""` → undefined. */
const optionalDate = blankToUndefined(isoDate);

/**
 * Strip the separators people type into a phone number and leave the E.164
 * form for the regex below to judge.
 *
 * Spaces, dots, dashes, parentheses and the odd non-breaking space that a copy
 * from a PDF or a phone's contact card brings along are all presentation:
 * "+237 6 90 00 00 00", "+237-690-000-000" and "(+237) 690.000.000" are the
 * same subscriber. A leading international prefix `00` is rewritten to `+`,
 * because that is how the number is dialled from a landline in this corridor
 * and how it is printed on half the letterheads in Douala. Nothing else is
 * touched — a letter, a second `+` or a `#` still fails, because those are not
 * formatting, they are a different string.
 *
 * Only strings are normalised; anything else falls through untouched so that
 * a wrong TYPE still gets zod's "expected string" rather than a phone message.
 */
function normalizePhone(v) {
  if (typeof v !== "string") return v;
  let s = v.replace(/[\s\u00a0.\-()]/g, "");
  if (s.startsWith("00")) s = "+" + s.slice(2);
  return s;
}

/**
 * An optional phone number in E.164 shape — an optional leading `+` then 7–15
 * digits — and this is what the API stores. `""` → undefined.
 *
 * Separators are accepted on the way in and removed (`normalizePhone`), never
 * stored: the 16 Sep review (M3-B29) had an entity's "+237 6 90 …" refused by
 * this very rule, and a form that shows "+237 6 99 00 00 00" as its own
 * placeholder cannot then reject a number typed that way. The digit rule
 * itself is unchanged — the storage contract is still one canonical shape, so
 * dedup, WhatsApp/SMS senders and the letterhead never meet two spellings of
 * one number.
 */
const phone = blankToUndefined(
  z.preprocess(
    normalizePhone,
    z
      .string()
      .trim()
      .regex(
        /^\+?[1-9]\d{6,14}$/,
        "Enter a phone number in international format, e.g. +237690000000.",
      ),
  ),
);

/** An optional percentage 0–100 (number or numeric string in); `""` → undefined. */
const optionalPercent = blankToUndefined(
  amount.refine(
    (n) => n >= 0 && n <= 100,
    "Enter a percentage between 0 and 100.",
  ),
);

/**
 * `?sort=` of a list: the name of what its page sorts by, `-name` for the
 * latest first. Which names a list takes is its own query's business
 * (src/shared/db/query-helpers.js `resolveSort`), and it refuses any other: a
 * rule has only to let the name through, or the list opens in its own order
 * whatever the reader chose.
 */
const sort = z.string().trim().max(64).optional();

// Named `exports.x =` assignments, NOT `module.exports = { x }`.
//
// Both are identical to Node, so the API is unaffected — but the client is
// BUNDLED, and cjs-module-lexer (which esbuild and Rollup both use to discover
// a CommonJS module's named exports) cannot see through the object-literal
// form. With `module.exports = { … }` the bundlers found no named exports at
// all: `vite build` failed with `"finalInvoice" is not exported by
// packages/shared/index.js`, and in dev the import silently resolved to
// `undefined` — a form arrived at with no validation and a blank screen when
// zodResolver was handed it. See client/config/shared-alias.ts.
exports.uuid = uuid;
exports.isoDate = isoDate;
exports.requiredString = requiredString;
exports.requiredText = requiredText;
exports.requiredEnum = requiredEnum;
exports.amount = amount;
exports.positiveAmount = positiveAmount;
exports.currency = currency;
exports.blankToUndefined = blankToUndefined;
exports.optionalText = optionalText;
exports.ianaTimezone = ianaTimezone;
exports.optionalTimezone = optionalTimezone;
exports.email = email;
exports.countryCode = countryCode;
exports.optionalDate = optionalDate;
exports.phone = phone;
exports.normalizePhone = normalizePhone;
exports.optionalPercent = optionalPercent;
exports.sort = sort;
