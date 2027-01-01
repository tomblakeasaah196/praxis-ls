"use strict";
/**
 * Quotations (tenant review, meeting 6, PR 4) — the payloads the staff app and
 * the API must agree on.
 *
 *   fromCosting         "Create quotation" on a costing (G1): which request it
 *                       answers, and when it lapses. Everything else is priced
 *                       by the server from the costing — the client sends no
 *                       lines and no prices.
 *   familyOrder         the order a document prints its client families in
 *                       (G2): heading keys, a CLIENT_HEADING code or
 *                       "custom:<text>".
 *   commercialSettings  the Quotations page's settings: whether a quotation
 *                       priced from a costing applies a margin to its
 *                       services, and at what percentage.
 *   decline             a client declining in the portal (G4) — a reason from
 *                       the signature programme's DECLINE list, and their words.
 *   COSTING_QUOTABLE    the costing statuses "Create quotation" is offered on;
 *                       the button is disabled with the reason on any other.
 */
const { z } = require("zod");
const { uuid, isoDate, sort } = require("./common");
const { named: signatory } = require("./party-signatory");
const { lineAmount, lineCost } = require("../rules/line-money");
const { round, sumOf } = require("../rules/rounding");
const { BASES: DEPOSIT_BASES } = require("../rules/deposit-asked");

/**
 * Approved (end-to-end test 17/12/2026, E2E-02: the validator step is gone and
 * a costing goes straight into its approval chain): APPROVED_LOCKED is
 * approved; UNLOCK_REQUESTED is still approved while the reopening is decided.
 * A costing still waiting for approval is not yet a price anyone stands behind.
 */
const COSTING_QUOTABLE = Object.freeze(["APPROVED_LOCKED", "UNLOCK_REQUESTED"]);

const familyKey = z.string().trim().min(1, "A family needs a name.").max(160);
const familyOrder = z.array(familyKey).max(60, "At most 60 families.");

const fromCosting = z
  .object({
    // undefined = the suggested request; null = link none; an id = that one.
    quote_request_id: uuid.nullable().optional(),
    valid_until: isoDate.nullable().optional(),
  })
  .strict();

const targetMargin = z
  .number({
    // Zod 4's `error` replaces `invalid_type_error`: a present value of the wrong type gets this
    // sentence, a missing one still reads "Required".
    error: (iss) => (iss.code === "invalid_type" && iss.input !== undefined ? "Enter the margin as a number." : undefined),
  })
  .min(0, "The margin cannot be negative.")
  .lt(100, "The margin must be below 100 %.");

/**
 * The default margin (SET-08, owner decision 10/12/2026), kept by the
 * Quotations page's settings button: ON prices services at the percentage,
 * OFF applies no margin. The percentage is kept while OFF, so switching it
 * back on restores it. A row stored before `enabled` existed reads as ON when
 * its percentage is above 0 (quotation.rules marginSettingOf), and the
 * settings store still accepts that older shape (`commercialSettingsStored`).
 */
const commercialSettings = z.object({ enabled: z.boolean(), target_margin_percent: targetMargin }).strict();
const commercialSettingsStored = commercialSettings.partial({ enabled: true });

const decline = z
  .object({
    reason_code: z.string().trim().min(1, "Choose a reason.").max(60),
    note: z.string().trim().max(400).optional().nullable(),
  })
  .strict();

/* ── one document, Full Proposal or Commercial Extract (lean revamp, PR 4) ──
 *
 * doc/SALES_CRM_LEAN_REVAMP_GUIDE.md §3.4, §3.5, §4.6; owner decisions D6, D7,
 * D8. The vocabularies below are the ones the quotation table cannot hold as a
 * CHECK (14540, the 13791 rule): the service validates against these, and the
 * editor (PR 6) offers exactly these.
 */

/**
 * The fixed library, in its fixed print order. Nothing reorders it. About Us
 * (the Company Profile) left with that module (ENG-02, 17/12/2026); a stored
 * about_us row is kept and no longer read.
 */
const SECTION_KEYS = Object.freeze([
  "cover", "needs", "solution", "scope", "pricing", "terms", "case_stories", "next_steps",
]);
/** What a Commercial Extract prints: the letterhead cover, the price and how to say yes. */
const EXTRACT_SECTIONS = Object.freeze(["cover", "pricing", "terms", "next_steps"]);
/** Sections whose words a person writes on the quotation (the rest are automatic). */
const TEXT_SECTIONS = Object.freeze(["needs", "solution", "scope", "terms"]);
/** Sections a TEMPLATE carries default words for (§3.5). */
const TEMPLATE_TEXT_SECTIONS = Object.freeze(["solution", "scope", "terms"]);
/** Always printed, whatever the switch says. */
const ALWAYS_ON = Object.freeze(["pricing"]);
/**
 * A quotation is English or French, never both (LNG-01, owner 16/12/2026:
 * "There should never be a document with BOTH. NEVER EVER."). A new one opens
 * in English, French one click away (ENG-05).
 */
const LANGUAGES = Object.freeze(["EN", "FR"]);
const DEFAULT_LANGUAGE = "EN";
const OUTPUTS = Object.freeze(["FULL", "EXTRACT"]);
/** At most three Case Stories on a proposal. */
const MAX_STORIES = 3;
const MAX_SECTION_TEXT = 20000;

const sectionText = z.string().max(MAX_SECTION_TEXT, "At most 20,000 characters.").nullable().optional();

/** One section of a quotation as the editor saves it. */
const section = z
  .object({
    section_key: z.enum(SECTION_KEYS),
    enabled: z.boolean().optional(),
    body_en: sectionText,
    body_fr: sectionText,
    story_ids: z.array(uuid).max(MAX_STORIES, "At most three case stories.").optional(),
  })
  .strict()
  .refine((s) => !(ALWAYS_ON.includes(s.section_key) && s.enabled === false), {
    message: "Pricing is always printed.",
    path: ["enabled"],
  });

const sections = z
  .array(section)
  .max(SECTION_KEYS.length)
  .refine((list) => new Set(list.map((s) => s.section_key)).size === list.length, {
    message: "Each section appears once.",
  });

/* ── the worksheet (end-to-end test 17/12/2026, E2E-11 to E2E-14) ─────────
 *
 * The quotation is one worksheet: its lines (each with what it costs us and
 * what we charge), its totals, a notes box and the commercial terms. No Full
 * Proposal. Each family prints one of three ways (owner, 17/12/2026):
 *
 *   LINES  every line, with its quantity, unit price and amount
 *   TOTAL  one row: the sum of its lines' prices (how every quotation printed
 *          before, so a family nobody chose prints this way)
 *   PRICE  one row at a price typed for the family and kept on it
 *          (`family_prices`); its services share it (`shareFamilyPrice`), so
 *          every total, the VAT and the invoice stay line by line
 *
 * Send for Approval: a DRAFT's `approval_state` is null (not asked),
 * PENDING, APPROVED or REJECTED. Only an APPROVED draft is sent.
 */
const FAMILY_MODES = Object.freeze(["LINES", "TOTAL", "PRICE"]);
const DEFAULT_FAMILY_MODE = "TOTAL";
const APPROVAL_STATES = Object.freeze(["PENDING", "APPROVED", "REJECTED"]);
const MAX_NOTES = 8000;

const familyBilling = z
  .record(z.string().trim().min(1).max(160), z.enum(FAMILY_MODES))
  .refine((m) => Object.keys(m).length <= 60, { message: "At most 60 families." });

/** The prices typed for the families that print as One Price: `{ "<family key>": amount }`, before our VAT. */
const familyPrices = z
  .record(z.string().trim().min(1).max(160), z.number().nonnegative().max(1e13))
  .refine((m) => Object.keys(m).length <= 60, { message: "At most 60 families." });

/**
 * How many of each family, and the price for one typed with it:
 * `{ "<family key>": { qty, unit_price } }`. `unit_price` is null while nobody
 * typed one: another quantity then shares the same total, and after that it
 * changes it (owner, 31/12/2026). It says how the total reads, on the worksheet
 * and on the papers. Our costs, and the lines, keep their own quantities.
 */
const familyUnits = z
  .record(z.string().trim().min(1).max(160), z.object({ qty: z.number().positive().max(1e9), unit_price: z.number().nonnegative().max(1e13).nullable().optional() }).strict())
  .refine((m) => Object.keys(m).length <= 60, { message: "At most 60 families." });

/** Why a family cannot be sold at one price, in the words its writer reads. */
const FAMILY_PRICE_REFUSALS = Object.freeze({
  DIFFERENT_VAT: "These services have different VAT. Type a price on each.",
  ONLY_PASSED_ON: "Everything here is paid for the client, so it is billed at what it costs.",
  BELOW_PASSED_ON: "This price does not cover what we pay for the client in this family.",
});

const isService = (l) => l.is_disbursement !== true;

/**
 * One price typed for a family, shared over its lines (mode PRICE, QUO-07).
 *
 * What we pay for the client is billed as it is, the supplier's VAT included, so
 * those lines keep their amount. The rest is shared over the services by what
 * each costs us. A service nobody has costed counts as an average one: at
 * nothing, it would get nothing, and the one charge with a cost would carry the
 * whole margin. With no cost at all, by what they are priced at now, else
 * equally.
 *
 * The share decides how much of the price is taxed, so services at different
 * rates are not shared silently: the price is refused and each is typed.
 *
 * Every share is whole in the currency and they add up to the price typed, to
 * the franc. A share is the line's amount (`line_ht`): the price for one keeps
 * two decimals, and 12,500 of those cannot be made to come to it.
 *
 * `vatOf(line)`: what tells two rates apart, its rate in percent.
 * Returns `{ shares }`, `{ unit_price, line_ht }` for each service and null for
 * the rest, or `{ refused }`, a key of FAMILY_PRICE_REFUSALS.
 */
function shareFamilyPrice(lines, price, { decimals, vatOf }) {
  const list = Array.isArray(lines) ? lines : [];
  const qty = (l) => Number(l.qty) || 1;
  const services = list.filter(isService);
  if (!services.length) return { refused: "ONLY_PASSED_ON" };
  if (new Set(services.map(vatOf)).size > 1) return { refused: "DIFFERENT_VAT" };
  const passedOn = sumOf(list.filter((l) => !isService(l)).map((l) => lineAmount(l, decimals)), decimals);
  const left = round(round(price, decimals) - passedOn, decimals);
  if (left < 0) return { refused: "BELOW_PASSED_ON" };

  const costs = services.map((l) => lineCost({ ...l, qty: qty(l) }, decimals));
  const known = costs.filter((c) => c > 0);
  let weights = known.length ? costs.map((c) => c || known.reduce((a, x) => a + x, 0) / known.length) : services.map((l) => lineAmount({ ...l, qty: qty(l) }, decimals));
  if (!weights.some((w) => w > 0)) weights = services.map(() => 1);
  const sum = weights.reduce((a, w) => a + w, 0);

  // Each share is the step between two whole running totals, so none is below
  // zero and the last lands on the price.
  let weight = 0;
  let given = 0;
  let k = 0;
  const shares = list.map((l) => {
    if (!isService(l)) return null;
    weight += weights[k];
    k += 1;
    const reached = k === services.length ? left : round((left * weight) / sum, decimals);
    const share = round(reached - given, decimals);
    given = reached;
    return { unit_price: round(share / qty(l), 2), line_ht: share };
  });
  return { shares };
}

/**
 * The lines with every family price shared over them. `prices` is
 * `{ family key: amount }`, `keyOf(line)` the line's family key. A family with
 * no line here is passed over; one that cannot be sold at its price keeps its
 * lines as they are and is named in `refused`, `{ family key: reason }`.
 */
function holdFamilyPrices(lines, prices, { keyOf, vatOf, decimals }) {
  const out = [...(lines || [])];
  const refused = {};
  for (const [key, price] of Object.entries(prices || {})) {
    const at = out.map((l, i) => i).filter((i) => keyOf(out[i]) === key);
    if (!at.length) continue;
    const { shares, refused: why } = shareFamilyPrice(at.map((i) => out[i]), price, { decimals, vatOf });
    if (why) refused[key] = why;
    else at.forEach((i, n) => { if (shares[n]) out[i] = { ...out[i], ...shares[n] }; });
  }
  return { lines: out, refused };
}

/* ── how many, and at what price for one (owner, 31/12/2026) ─────────────── */

const isAmount = (v) => v !== null && v !== undefined && v !== "" && Number.isFinite(Number(v));
const comesTo = (unit, qty, amount, decimals) => round(unit * qty, decimals) === round(amount, decimals);

/** The one quantity some lines all have, or null when they count different things. */
function sharedQty(lines) {
  const counts = new Set(lines.map((l) => Number(l.qty) || 1));
  return counts.size === 1 ? [...counts][0] : null;
}

/**
 * A family on one row: `{ qty, unit, exact }`, how many and at what price for
 * one, for the screen and for every paper.
 *
 * The quantity is the one typed for the family (`typed.qty`), else the one its
 * lines share: four containers of shipping, of port charges and of caution are
 * four of the family. Lines that count different things (5 employees, 1 service
 * fee) are one, at the family's total.
 *
 * The price for one is the one typed with it (`typed.unit_price`), else what the
 * lines' own prices for one add up to (`line.unit`), else the amount shared over
 * the quantity: the first of them that comes back to the amount. It keeps two
 * decimals, as every price for one, so an amount can be out of reach (1,000.00
 * for 3): `exact` is false, and a paper prints one, at the amount (`printedUnit`).
 */
function familyUnit(lines, amount, { typed = null, decimals }) {
  const list = Array.isArray(lines) ? lines : [];
  const common = sharedQty(list);
  const own = Number(typed && typed.qty) > 0;
  const qty = own ? Number(typed.qty) : common || 1;
  if (qty === 1) return { qty, unit: round(amount, decimals), exact: true };
  const candidates = [];
  if (own && isAmount(typed.unit_price)) candidates.push(Number(typed.unit_price));
  if (qty === common && list.every((l) => isAmount(l.unit))) {
    candidates.push(round(list.reduce((sum, l) => sum + Number(l.unit), 0), 2));
  }
  const shared = round(amount / qty, 2);
  candidates.push(shared);
  const unit = candidates.find((u) => comesTo(u, qty, amount, decimals));
  return unit === undefined ? { qty, unit: shared, exact: false } : { qty, unit, exact: true };
}

/** The same as a paper prints it: its quantity times its unit price is always its amount. */
function printedUnit(lines, amount, opts) {
  const { qty, unit, exact } = familyUnit(lines, amount, opts);
  return exact ? { qty, unit } : { qty: 1, unit: round(amount, opts.decimals) };
}

/** Price, cost and what is left, from two sums. Percent is on the price, to one decimal; null with no price. */
function marginOf(price, cost, decimals) {
  const p = round(price, decimals);
  const c = round(cost, decimals);
  const margin = round(p - c, decimals);
  return { price: p, cost: c, margin, percent: p > 0 ? Math.round((margin / p) * 1000) / 10 : null };
}

/**
 * What a quotation earns, over its lines, before our VAT. One function for the
 * worksheet, the Margin tab, the list, Margins and the approval check, so they
 * cannot disagree. Every line counts, disbursements included, the supplier's
 * VAT on both sides of them: it is paid and billed, so it earns nothing and
 * loses nothing. `ownCost` is what the costing counted and the client is not
 * billed (`own_cost_total`): we pay it, so it comes off the margin. A line with
 * no cost (null, or an emptied box) counts at 0 and is counted in `uncosted`,
 * so a reader can be told the margin reads too high. `passed_on` says that every
 * charge is one we pay for the client. `decimals` is the quotation's currency's.
 */
function figuresOf(lines, { ownCost = 0, decimals }) {
  let price = 0;
  let cost = Number(ownCost) || 0;
  let uncosted = 0;
  const all = Array.isArray(lines) ? lines : [];
  for (const l of all) {
    price += lineAmount({ ...l, qty: l.qty ?? 0 }, decimals);
    cost += lineCost({ ...l, qty: l.qty ?? 0 }, decimals);
    if (String(l.unit_cost ?? "").trim() === "" && String(l.label ?? "").trim() !== "") uncosted += 1;
  }
  return { ...marginOf(price, cost, decimals), uncosted, passed_on: all.length > 0 && all.every((l) => l.is_disbursement === true) };
}

/**
 * Does it need a written reason before it goes for approval? At or below cost
 * it does (owner, 23/12/2026). It is the one thing between "we priced this thin
 * on purpose" and "nobody noticed the prices were still the costs", which is
 * what every quotation made from a costing starts as.
 *
 * One made only of what we pay for the client is at cost by rule, so there is
 * nothing to explain (owner, 24/12/2026). It still is when it loses money: our
 * own costs on the file are then paid by nobody.
 */
const needsLossReason = (figures) => figures.margin < 0 || (figures.margin === 0 && !figures.passed_on);

/**
 * Send for Approval. `loss_reason` is asked for only when the quotation is
 * priced at or below its cost (owner, 23/12/2026); the server decides that from
 * the saved lines, so an empty body is right for every other one.
 */
const LOSS_REASON_MIN = 10;
const submitForApproval = z
  .object({
    loss_reason: z.string().trim().min(LOSS_REASON_MIN, "At least 10 characters.").max(1000, "At most 1,000 characters.").nullable().optional(),
  })
  .strict();

/** Quotation Settings: the standard Terms a new quotation starts with, in each language. */
const termsText = z.string().max(MAX_SECTION_TEXT, "At most 20,000 characters.").nullable().optional();
const termsSettings = z.object({ terms_en: termsText, terms_fr: termsText }).strict();

/** The header fields the one document adds to a quotation. */
const documentFields = {
  lead_id: uuid.nullable().optional(),
  title: z.string().trim().max(200, "At most 200 characters.").nullable().optional(),
  language: z.enum(LANGUAGES).optional(),
  default_output: z.enum(OUTPUTS).optional(),
  template_id: uuid.nullable().optional(),
  notes: z.string().max(MAX_NOTES, "At most 8,000 characters.").nullable().optional(),
  terms: termsText,
  payment_terms_days: z.number().int().min(0, "Payment days cannot be negative.").max(365, "At most 365 days.").nullable().optional(),
  family_billing: familyBilling.optional(),
  family_prices: familyPrices.optional(),
  family_units: familyUnits.optional(),
};

/** A template's defaults for one section (the leanest builder: on/off, words per language). */
const templateSection = z
  .object({
    enabled: z.boolean().optional(),
    body_en: sectionText,
    body_fr: sectionText,
  })
  .strict();

const templateSections = z
  .partialRecord(z.enum(SECTION_KEYS), templateSection)
  .refine((m) => !(m.pricing && m.pricing.enabled === false), { message: "Pricing is always printed." });

const template = z
  .object({
    name: z.string().trim().min(1, "Give the template a name.").max(120, "At most 120 characters."),
    service_type_ids: z.array(uuid).max(50).optional(),
    is_default: z.boolean().optional(),
    sections: templateSections.optional(),
  })
  .strict();

const templatePatch = template.partial().extend({ active: z.boolean().optional() }).strict();

const emailAddress = z.string().trim().email("Enter a valid email address.").max(320);

/** Send (§3.4): to, cc, subject, message, the output and the language to attach. */
const send = z
  .object({
    to: emailAddress,
    cc: z.array(emailAddress).max(10, "At most ten copies.").optional(),
    bcc: z.array(emailAddress).max(10, "At most ten copies.").optional(),
    // The mailbox it leaves from (absent: the company's outgoing address), and
    // the conversation it answers, whose subject it then keeps (MAIL-1).
    from_connection_id: uuid.nullable().optional(),
    conversation_id: uuid.nullable().optional(),
    subject: z.string().trim().min(1, "Write a subject.").max(200, "At most 200 characters."),
    message: z.string().trim().max(5000, "At most 5,000 characters.").optional().nullable(),
    output: z.enum(OUTPUTS).optional(),
    language: z.enum(["EN", "FR"]).optional(),
    entity_id: uuid.nullable().optional(),
    // "Follow up quotation" in three working days, proposed and on by default.
    follow_up: z.boolean().optional(),
    // Who may accept it for the client, named here when nobody was listed yet (SIG-23).
    signatory: signatory.optional(),
  })
  .strict();

/** Revise: nothing to say, the copy is the quotation itself. */
const revise = z.object({}).strict();

/** A share link minted by hand (Copy Link), valid until the offer lapses at the latest. */
const share = z.object({ expires_on: isoDate.nullable().optional() }).strict();

/** How a client accepts away from the link: an email, the copy they signed, their own order (QUO-8). */
const ACCEPTANCE_WAYS = ["EMAIL", "SIGNED_COPY", "PURCHASE_ORDER"];

const acceptanceFields = {
  how: z.enum(ACCEPTANCE_WAYS, { message: "Say how the client accepted." }),
  /** The email chosen, for EMAIL. */
  message_id: uuid.nullable().optional(),
  /** The file uploaded, for the other two. */
  document_id: uuid.nullable().optional(),
  order_number: z.string().trim().max(80, "At most 80 characters.").nullable().optional(),
  convert: z.boolean().optional(),
  by_name: z.string().trim().max(200).nullable().optional(),
  by_email: emailAddress.nullable().optional(),
};

/** The proof is required: an acceptance opens a file and cannot be undone. */
function hasItsProof(v, ctx) {
  const missing = (path, message) => ctx.addIssue({ code: "custom", path: [path], message });
  if (v.how === "EMAIL" && !v.message_id) missing("message_id", "Choose the email where the client accepted.");
  if (v.how === "SIGNED_COPY" && !v.document_id) missing("document_id", "Upload the signed copy.");
  if (v.how === "PURCHASE_ORDER") {
    if (!v.document_id) missing("document_id", "Upload the client's purchase order.");
    if (!v.order_number) missing("order_number", "Enter the number of the purchase order.");
  }
}

/** Record Acceptance by staff (§3.4, QUO-8): how, its proof, who at the client said yes, optionally convert. */
const recordAcceptance = z.object(acceptanceFields).strict().superRefine(hasItsProof);

/** The same for the assistant, which names the quotation and cannot read an email for its proof. */
const aiRecordAcceptance = z
  .object({ ...acceptanceFields, message_id: z.undefined().optional(), quotation_id: uuid })
  .strict()
  .superRefine(hasItsProof);

const depositFields = {
  basis: z.enum(DEPOSIT_BASES, { message: "Choose the deposit to ask for." }),
  value: z.number().nullable().optional(),
};

/** Only a percentage and an amount have a figure, and each has its own bounds. */
function hasItsFigure(v, ctx) {
  const refuse = (message) => ctx.addIssue({ code: "custom", path: ["value"], message });
  if (v.basis === "PERCENT" && !(v.value >= 1 && v.value <= 100)) refuse("Enter a percentage from 1 to 100.");
  if (v.basis === "AMOUNT" && !(v.value > 0)) refuse("Enter the amount of the deposit.");
}

/** What a pro forma asks for (BIL-01, rules/deposit-asked.js). */
const askDeposit = z.object(depositFields).strict().superRefine(hasItsFigure);
const aiAskDeposit = z.object({ ...depositFields, quotation_id: uuid }).strict().superRefine(hasItsFigure);

/** Where the deposit of a pro forma stands: none was asked for, its client still owes some of it, or all of it came. */
const PRO_FORMA_DEPOSITS = Object.freeze(["TO_ASK", "WAITING", "PAID"]);
/** Billing, Pro Formas: its search, its totals, its order and its page. */
const proFormasQuery = z.object({
  q: z.string().trim().max(120).optional(),
  status: z.enum(PRO_FORMA_DEPOSITS).optional(),
  client_id: uuid.optional(),
  dossier_id: uuid.optional(),
  sort,
  limit: z.coerce.number().int().positive().optional(),
  offset: z.coerce.number().int().nonnegative().optional(),
});

/** On the link: who is accepting, before the emailed code (§3.4 "The link"). */
const linkAcceptStart = z
  .object({
    full_name: z.string().trim().min(2, "Enter your full name.").max(200),
    role: z.string().trim().max(120).nullable().optional(),
  })
  .strict();

/** On the link: the code again, for the person it is for. A page opened before they were named says nobody. */
const linkResend = z.object({ full_name: linkAcceptStart.shape.full_name.optional() }).strict();

/** In the portal: who is accepting. A page opened before it asked says nobody, and the signed-in person is them. */
const portalAccept = z.object({ full_name: linkAcceptStart.shape.full_name.optional(), role: linkAcceptStart.shape.role }).strict();

/** On the link: the code, and the stamp or the drawn mark. */
const linkAcceptComplete = z
  .object({
    code: z.string().trim().regex(/^\d{6}$/, "Enter the six-digit code."),
    preset_code: z.enum(["STAMP", "DRAWN"]),
    full_name: z.string().trim().min(2, "Enter your full name.").max(200),
    role: z.string().trim().max(120).nullable().optional(),
    mark_image_b64: z.string().max(400000).nullable().optional(),
  })
  .strict();

/** On the link, where the tenant offers no e-signature: a confirmed accept, named. */
const linkAcceptConfirm = linkAcceptStart;

/** Refusing, on the link and in the portal: a name for the code, then the reason with both (SIG-30).
 *  Left out, the service says what is missing in words the page can show. */
const linkDeclineStart = z.object({ full_name: linkAcceptStart.shape.full_name }).strict();
const clientDecline = decline.extend({
  full_name: z.string().trim().max(200).optional(),
  code: linkAcceptComplete.shape.code.optional(),
});

/** The AI's "Draft With AI" (§3.4): which sections, from the discovery and the profile. */
const draftSections = z
  .object({
    sections: z.array(z.enum(["needs", "solution"])).min(1).optional(),
    client_operations: z.string().max(10000).optional(),
    pain_points: z.string().max(10000).optional(),
    proposed_strategy: z.string().max(10000).optional(),
    tone: z.string().max(200).optional(),
  })
  .strict();

module.exports = {
  COSTING_QUOTABLE, familyOrder, fromCosting, targetMargin, commercialSettings, commercialSettingsStored, decline,
  SECTION_KEYS, EXTRACT_SECTIONS, TEXT_SECTIONS, TEMPLATE_TEXT_SECTIONS, ALWAYS_ON, LANGUAGES, DEFAULT_LANGUAGE, OUTPUTS, MAX_STORIES,
  section, sections, documentFields, templateSection, templateSections, template, templatePatch,
  send, revise, share, ACCEPTANCE_WAYS, recordAcceptance, aiRecordAcceptance, askDeposit, aiAskDeposit, PRO_FORMA_DEPOSITS, proFormasQuery, linkAcceptStart, linkResend, portalAccept, linkAcceptComplete, linkAcceptConfirm, linkDeclineStart, clientDecline, draftSections,
  FAMILY_MODES, DEFAULT_FAMILY_MODE, APPROVAL_STATES, MAX_NOTES, familyBilling, familyPrices, termsSettings,
  FAMILY_PRICE_REFUSALS, shareFamilyPrice, holdFamilyPrices, familyUnits, familyUnit, printedUnit,
  marginOf, figuresOf, needsLossReason, LOSS_REASON_MIN, submitForApproval,
};
