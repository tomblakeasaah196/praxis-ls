"use strict";

/**
 * One clause of a seeded contract template, in both languages.
 *
 * ── THE SHAPE, AND WHAT EACH FLAG MEANS ────────────────────────────────────
 *
 *   key        stable across languages and versions. A tenant's edited copy
 *              and a contract's own copy are matched to the standard by it,
 *              which is how "changed from standard" is computed.
 *   statutory  the subject must be settled in writing. Cannot be switched off,
 *              on a template or on a contract; its WORDING can still be edited.
 *   enabled    the default for a clause that can be switched off.
 *   term       EMPLOYMENT and CONSULTANCY only: "indefinite" prints only when
 *              there is no end date, "fixed" only when there is one, "any"
 *              (the default) always. CDI and CDD are one template, because
 *              eighteen of their articles are word for word the same and two
 *              copies would drift.
 *   requires   field keys. The clause prints only when every one of them has
 *              a value: a contract with no probation has no probation article,
 *              rather than one that says "a probationary period of ____".
 *
 * Bodies are markdown in the contract grammar (lib/contract-md on the client,
 * ./markdown.js here): paragraphs, `1.` and `-` lists, `**bold**`, `*italic*`.
 * `{field}` is a dynamic field from ./fields.js. The **Company** and the
 * **Employee** are bold throughout because they are defined terms, which is
 * how the contract this library was seeded from set them.
 */
function clause(key, opts, en, fr) {
  return {
    key,
    statutory: Boolean(opts.statutory),
    enabled: opts.enabled === undefined ? true : Boolean(opts.enabled),
    term: opts.term || "any",
    requires: opts.requires || [],
    title: { en: en[0], fr: fr[0] },
    body: { en: en[1].trim(), fr: fr[1].trim() },
  };
}

module.exports = { clause };
