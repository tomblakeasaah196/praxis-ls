"use strict";
/**
 * The AI-suggested OHADA posting of a dictionary line (meeting 6, F3/F7/F8).
 *
 * ── WHY THIS IS SHARED ─────────────────────────────────────────────────────
 *
 * The API parses the model's answer with `answer`, and the dictionary wizard
 * sends `request` and receives a suggestion it renders and pre-fills from. A
 * shape the screen believes and the API refuses is a suggestion nobody can
 * use, so there is one definition.
 *
 * ── WHAT THE MODEL IS ASKED, AND WHAT IT IS NOT ────────────────────────────
 *
 * Only the GENERIC SYSCOHADA treatment of a KIND of line: the line's label,
 * its category and (when the person has chosen one) its direction are the
 * whole question. No amounts, no client or supplier, no file, no tenant
 * account label is ever sent — which is what lets one answer serve every
 * tenant from the platform cache.
 *
 * ── AN ANSWER THAT DOES NOT PARSE IS A FAILURE ────────────────────────────
 *
 * `answer` is strict. A reply that does not satisfy it is never half-applied:
 * the engine falls back to the labelled local suggestion instead.
 */

const { z } = require("zod");

const DIRECTIONS = ["REVENUE", "EXPENSE", "DISBURSEMENT", "ASSET"];
const CATEGORIES = ["disbursement", "service", "overhead", "asset", "other"];
const CONTEXTS = ["sale", "purchase", "disbursement"];
/**
 * How VAT treats the line, in our words (the tax code itself is the tenant's
 * and is mapped locally):
 *   STANDARD   the normal rate (19.25 % in Cameroon) applies
 *   EXEMPT     exempt or outside the scope of VAT
 *   DISBURSEMENT  a débours: re-billed at cost, no VAT of ours
 */
const VAT_TREATMENTS = ["STANDARD", "EXEMPT", "DISBURSEMENT"];
const CONFIDENCES = ["high", "medium", "low"];
/** Where a suggestion came from — the audit trail and the screen both say it. */
const SOURCES = ["cache", "near_cache", "search", "local"];

/** A SYSCOHADA account number: two to eight digits, class 1 to 9. */
const account = z.string().regex(/^[1-9]\d{1,7}$/, "a SYSCOHADA account number");

const posting = z.object({
  context: z.enum(CONTEXTS),
  debit: account,
  credit: account,
});

/** The model's answer, exactly as it must arrive (and the cached part of it). */
const answer = z
  .object({
    direction: z.enum(DIRECTIONS),
    is_disbursement: z.boolean(),
    vat_treatment: z.enum(VAT_TREATMENTS),
    postings: z.array(posting).min(1).max(3),
    confidence: z.enum(CONFIDENCES),
    /** False when the sources the model read disagree — lowers confidence. */
    sources_agree: z.boolean().optional(),
    /** Short, generic — never cached (Google's terms), shown with the answer. */
    rationale: z.string().max(1200).optional(),
  })
  .strict()
  .refine((a) => a.direction !== "DISBURSEMENT" || a.is_disbursement, {
    message: "a DISBURSEMENT line is a débours",
  })
  .refine((a) => !a.is_disbursement || a.vat_treatment === "DISBURSEMENT", {
    message: "a débours carries no VAT of ours",
  });

/** What the wizard sends. Generic by construction — see the header. */
const request = z.object({
  label_fr: z.string().trim().min(2).max(160),
  label_en: z.string().trim().max(160).nullish(),
  category: z.enum(CATEGORIES),
  direction: z.enum(DIRECTIONS).nullish(),
  /** "Search again": skip the cache and ask afresh. */
  fresh: z.boolean().optional(),
  /**
   * The line is billed to a client (services audit FD-01, owner decision D4).
   * Not part of the cached question: the answer is generic, and a billable
   * line is given the Sale rule it needs on top of it (`withSaleRule`).
   */
  is_billable: z.boolean().optional(),
  /** What the person reads Praxis in: the explanation is written in it, the question is the same. */
  language: z.enum(["en", "fr"]).optional(),
});

/* ── A line's posting rules, as every writer must send them ────────────────
 *
 * The dictionary form, PATCH/POST /financial-dictionary, the AI's
 * create/update and the import all save posting rules. They agree on what a
 * savable set is here, so none of them can save a line that cannot post
 * (services audit FD-01, FD-02, FD-13):
 *
 *   - every rule names BOTH accounts (FD-13): a rule with one side empty
 *     passed the API and the AI and failed later, at posting time;
 *   - one rule per context (FD-02): determination takes the oldest Sale rule,
 *     and an update rewrites them all with one timestamp, so two Sale rules
 *     post to whichever the database returns first;
 *   - a BILLABLE line has a Sale rule (FD-01, D4): a final invoice and a
 *     credit note post every line through its Sale rule, and refuse a line
 *     without one.
 *
 * Whether an account is POSTABLE (not a heading) needs the tenant's chart, so
 * the API checks that beside this.
 */
const CONTEXT_LABEL = Object.freeze({ sale: "Sale", purchase: "Purchase", disbursement: "Disbursement" });

const RULE_MESSAGES = Object.freeze({
  accounts: "Every posting rule needs a debit and a credit account.",
  duplicate: (ctx) => `There are two ${CONTEXT_LABEL[ctx] || ctx} rules. Keep one: only one of them can post.`,
  saleNeeded: "A billable line needs a Sale rule, or no invoice can carry it. Add a Sale rule, or untick Billable.",
  none: "Add at least one posting rule.",
});

const filled = (v) => typeof v === "string" && v.trim() !== "";

const postingRule = z.object({
  applies_context: z.enum(CONTEXTS),
  debit_account: z.string({ message: RULE_MESSAGES.accounts }).trim().min(1, RULE_MESSAGES.accounts),
  credit_account: z.string({ message: RULE_MESSAGES.accounts }).trim().min(1, RULE_MESSAGES.accounts),
  tax_code_id: z.string().guid().nullish(),
  is_disbursement: z.boolean().optional(),
});

/** What is wrong with a set of rules on its own: accounts, then duplicates. */
function ruleProblems(rules) {
  const list = Array.isArray(rules) ? rules : [];
  const out = [];
  if (list.length === 0) out.push(RULE_MESSAGES.none);
  if (list.some((r) => !r || !filled(r.debit_account) || !filled(r.credit_account))) out.push(RULE_MESSAGES.accounts);
  // One message per context, however many extra rules it has.
  const counts = new Map();
  for (const r of list) if (r && r.applies_context) counts.set(r.applies_context, (counts.get(r.applies_context) || 0) + 1);
  for (const [ctx, n] of counts) if (n > 1) out.push(RULE_MESSAGES.duplicate(ctx));
  return out;
}

const hasSaleRule = (rules) => (Array.isArray(rules) ? rules : []).some((r) => r && r.applies_context === "sale");

/**
 * Everything that stops a line saving, in the order a person fixes it. `[]`
 * when it may be saved. `is_billable` undefined is read as "not stated":
 * the API then decides it from the rules (`billableDefault`).
 */
function postingProblems({ is_billable, posting_rules }) {
  const out = ruleProblems(posting_rules);
  if (is_billable === true && !hasSaleRule(posting_rules)) out.push(RULE_MESSAGES.saleNeeded);
  return out;
}

/** A line that does not say whether it is billable is billable when it has a Sale rule. */
const billableDefault = (rules) => hasSaleRule(rules);

/** The rules array, with the per-set checks as Zod issues on `posting_rules`. */
const postingRules = z.array(postingRule).min(1, RULE_MESSAGES.none).superRefine((rules, ctx) => {
  for (const message of ruleProblems(rules).filter((m) => m !== RULE_MESSAGES.accounts && m !== RULE_MESSAGES.none)) {
    ctx.addIssue({ code: "custom", message });
  }
});

/** For a whole line: the billable rule needs both fields, so it sits on the object. */
function refineBillableSale(v, ctx) {
  if (v.is_billable === true && Array.isArray(v.posting_rules) && !hasSaleRule(v.posting_rules)) {
    ctx.addIssue({ code: "custom", path: ["posting_rules"], message: RULE_MESSAGES.saleNeeded });
  }
}

/**
 * The Sale rule a billable line needs, added to a suggestion that has none
 * (D4: "the posting suggestion proposes the Sale rule a billable line needs").
 * A débours is re-billed through its clearing account (4111 / 4731, no VAT of
 * ours); anything else is our own sale, debit the client 4111 and credit class
 * 7 revenue 706 (mapped onto the tenant's leaf, 7061 on a new company), with
 * the line's VAT. Pure; returns the answer unchanged when nothing is needed.
 */
function withSaleRule(answer, isBillable) {
  if (!isBillable || !answer || !Array.isArray(answer.postings)) return answer;
  if (answer.postings.some((p) => p.context === "sale")) return answer;
  const sale = answer.is_disbursement
    ? { context: "sale", debit: "4111", credit: "4731" }
    : { context: "sale", debit: "4111", credit: "706" };
  // The VAT treatment is left as answered: it also decides the tax on the
  // purchase rule, and a person sets the sale's tax code on the form.
  return { ...answer, postings: [...answer.postings, sale] };
}

/** What the wizard sends back on save, for the audit trail (F3). */
const provenance = z
  .object({
    source: z.enum(SOURCES),
    model: z.string().max(120).nullish(),
    cache_entry_id: z.string().guid().nullish(),
    confidence: z.enum(CONFIDENCES),
    direction: z.enum(DIRECTIONS),
    suggested_rules: z
      .array(
        z.object({
          applies_context: z.enum(CONTEXTS),
          debit_account: z.string().nullish(),
          credit_account: z.string().nullish(),
        }),
      )
      .max(3),
    /** A low-confidence posting carries "Check this one" until confirmed. */
    checked: z.boolean().optional(),
  })
  .strict();

exports.DIRECTIONS = DIRECTIONS;
exports.CATEGORIES = CATEGORIES;
exports.CONTEXTS = CONTEXTS;
exports.VAT_TREATMENTS = VAT_TREATMENTS;
exports.CONFIDENCES = CONFIDENCES;
exports.SOURCES = SOURCES;
exports.answer = answer;
exports.request = request;
exports.provenance = provenance;
exports.CONTEXT_LABEL = CONTEXT_LABEL;
exports.RULE_MESSAGES = RULE_MESSAGES;
exports.postingRule = postingRule;
exports.postingRules = postingRules;
exports.ruleProblems = ruleProblems;
exports.postingProblems = postingProblems;
exports.hasSaleRule = hasSaleRule;
exports.billableDefault = billableDefault;
exports.refineBillableSale = refineBillableSale;
exports.withSaleRule = withSaleRule;

/** One step down the ladder: high → medium → low (low stays low). */
exports.lowerConfidence = (c) => (c === "high" ? "medium" : "low");
