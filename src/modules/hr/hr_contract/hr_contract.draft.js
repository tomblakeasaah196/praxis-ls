/**
 * Drafting the one part of a contract no library can know (MOD-12 / 0700,
 * rewritten 14402, narrowed again 14830).
 *
 * ── WHAT THE MODEL IS ASKED FOR ───────────────────────────────────────────
 *
 * Until 14402 a model wrote the whole document, and what came back on
 * 11 Oct 2026 was five articles with no classification, no CNPS, no leave, no
 * notice schedule and no dispute route, on headed paper, under a signature
 * block. It read perfectly. Nothing failed.
 *
 * The line is WHAT THE PARTIES AGREE TO versus WHAT THIS PARTICULAR PERSON
 * DOES. The first is the wording in `library/`, reviewed once, versioned, and
 * owned by the tenant on the Contracts Configure page. The second is one FIELD
 * of the contract, and it is all a model is asked for:
 *
 *   EMPLOYMENT, OFFER_LETTER   duties       what the employee does all day
 *   INTERNSHIP                 objectives   what the intern is there to learn
 *   CONSULTANCY                scope        what the consultant delivers
 *
 * The answer lands in that field, in the editor, where the operator reads it
 * beside the rest of the contract and changes what is wrong before anything is
 * issued. The blast radius of a bad generation is a list of tasks, never a
 * missing leave entitlement.
 *
 * ── ONE LANGUAGE, CHOSEN, NOT RESOLVED ─────────────────────────────────────
 *
 * The model answers in the contract's own language. A contract is not an
 * invoice: the text is what somebody signs, so it is never re-rendered into
 * the other language by whoever next presses Download.
 *
 * ── IT NEVER THROWS ────────────────────────────────────────────────────────
 *
 * A tenant with no AI vendor gets a written fallback for the duties and the
 * objectives. A consultant's scope has none: nothing a template could say about
 * a service agreement is better than the operator typing it, so the field is
 * left for them and the caller says so.
 */
"use strict";

const llm = require("../../../services/ai/llm.service");
const { logger } = require("../../../config/logger");

const money = (v) =>
  v === null || v === undefined || v === "" || Number.isNaN(Number(v)) ? null : Number(v);

const KIND_LABEL = {
  OFFER_LETTER: "offer letter",
  EMPLOYMENT: "employment contract",
  CONFIRMATION: "confirmation of employment letter",
  TERMINATION: "termination letter",
  INTERNSHIP: "internship agreement",
  CONSULTANCY: "consultancy service agreement",
  AMENDMENT: "amendment to an employment contract",
};

/** The field a model may draft, per kind. A kind not listed has nothing to draft. */
const DRAFT_FIELD = {
  EMPLOYMENT: "duties",
  OFFER_LETTER: "duties",
  INTERNSHIP: "objectives",
  CONSULTANCY: "scope",
};

/** 'en' | 'fr', and nothing else ever reaches a clause. */
const asLang = (v) => (String(v || "").trim().toLowerCase() === "fr" ? "fr" : "en");

/** The facts the prompt and the fallback are written from, in one place. */
function terms(input = {}) {
  return {
    kind: input.kind || "EMPLOYMENT",
    lang: asLang(input.language || input.lang),
    employee_name: input.employee_name || null,
    job_title: input.job_title || null,
    department: input.department || null,
    reports_to: input.reports_to || null,
    professional_category: input.professional_category || null,
    entity_name: input.entity_name || null,
    entity_country: input.entity_country || null,
    school_name: input.school_name || null,
    gross_salary: money(input.gross_salary),
    salary_currency: input.salary_currency || "XAF",
    place_of_work: input.place_of_work || null,
    sop_titles: (input.sop_titles || []).filter(Boolean).slice(0, 12),
    // What the operator already wrote in the field, if anything: the model
    // improves it rather than starting over.
    current: typeof input.current === "string" && input.current.trim() ? input.current.trim().slice(0, 4000) : null,
  };
}

/** What each field asks the model for, and the one rule specific to it. */
const ASK = {
  duties: {
    what: "the DUTIES of the role: what this employee actually does",
    count: "4 to 8 duties",
    rule: "Describe the work, not the terms: no salary, dates, hours, probation, notice or place of work. Each of those is an article of its own.",
  },
  objectives: {
    what: "the OBJECTIVES of an internship (convention de stage): what the intern is there to learn and take part in",
    count: "3 to 6 objectives",
    rule: "An intern learns; they do not hold a post. Never write the objectives as the duties of a job, and never as productivity targets.",
  },
  scope: {
    what: "the SERVICES an independent consultant provides under a service agreement: the deliverables",
    count: "3 to 6 services or deliverables",
    rule: "A consultant is independent. Never write \"reports to\", \"under the authority of\", working hours or anything else that describes an employee: it would make the agreement an employment contract in law.",
  },
};

/**
 * The prompt for one field.
 *
 * The facts still travel with the request: a duties list for a Chief of
 * Operations on 500,000 XAF should not describe a job that pays twice that.
 * They are context for the register, and repeating one back is refused.
 */
function promptMessages(t, field = DRAFT_FIELD[t.kind] || "duties") {
  const ask = ASK[field] || ASK.duties;
  const facts = [
    `Document type: ${KIND_LABEL[t.kind] || "employment contract"}`,
    `Company: ${t.entity_name || "the company"}${t.entity_country ? ` (${t.entity_country})` : ""}`,
    t.job_title ? `${field === "scope" ? "Engagement" : "Job title"}: ${t.job_title}` : null,
    t.department ? `Department: ${t.department}` : null,
    t.professional_category ? `Professional category: ${t.professional_category}` : null,
    t.reports_to && field !== "scope" ? `Reports to: ${t.reports_to}` : null,
    t.school_name ? `School: ${t.school_name}` : null,
    t.gross_salary !== null ? `Monthly amount (context only, do not restate): ${t.gross_salary} ${t.salary_currency}` : null,
    t.sop_titles.length ? `Company procedures that already cover how the work is done: ${t.sop_titles.join("; ")}` : null,
    t.current ? `What the operator has written so far, to improve rather than replace:\n${t.current}` : null,
  ]
    .filter(Boolean)
    .join("\n");

  const language = t.lang === "fr"
    ? "Write in FRENCH, in the register of a Cameroonian contract."
    : "Write in ENGLISH, in the register of a Cameroonian contract.";

  return [
    {
      role: "system",
      content: [
        `You write ONE part of a contract for a company in the OHADA/CEMAC region (Cameroon law): ${ask.what}, and nothing else.`,
        "",
        language,
        "",
        "RULES, in order of importance:",
        "1. Output ONLY the list. No heading, no article number, no title, no preamble, no signature block. The rest of the contract is assembled around what you return.",
        `2. ${ask.rule}`,
        `3. ${ask.count}, as a markdown bullet list ("- "), each one a single line beginning with a verb in the -ing form in English or the infinitive in French, ending with a comma, the last with a full stop.`,
        "4. Invent nothing. Where you were given no detail, write what the title plainly implies and stop.",
        "5. No placeholders like [NAME] or TBD, no commentary, and no dashes used as punctuation inside a line.",
      ].join("\n"),
    },
    {
      role: "user",
      content: `Write it for this contract.\n\n${facts}`,
    },
  ];
}

/**
 * Strip what the model was told not to produce.
 *
 * Kept from the version that drafted whole contracts, because models reliably
 * add a title line and a signature block however firmly they are asked not to,
 * and both are supplied by the letterhead template — leaving them in produces a
 * document with the company name twice and two places to sign, which is
 * precisely the sort of thing nobody notices until it is printed.
 */
function tidy(text) {
  if (!text) return null;
  let out = String(text).trim();
  // A fenced block around the whole answer.
  const fence = /^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$/i.exec(out);
  if (fence) out = fence[1].trim();
  // A leading H1 title — the template prints the title.
  out = out.replace(/^#\s+.*\n+/, "");
  /* Everything from a signature block onwards.
   *
   * Two things this has to get right and an obvious pattern gets wrong: the
   * leading `\s*` (the heading sits after a BLANK line, so a pattern anchored
   * to one newline never reaches the `##`), and `signatures?` rather than
   * `signature\b` — the heading models actually write is the plural, and `\b`
   * between "signature" and "s" is not a boundary, so the whole block survived. */
  const sig = out.search(/\n\s*#{0,3}\s*(signatures?|signed by|signed:|for and on behalf|in witness whereof)/i);
  if (sig > 0) out = out.slice(0, sig).trim();
  // No em dash reaches a contract (the tenant's rule, and check:dashes'), and
  // models write them constantly. Inside a line it is an aside: a comma reads.
  out = out.replace(/\s*[\u2014\u2013]\s*/g, ", ").replace(/ -- /g, ", ");
  return out || null;
}

/** The longest duties clause worth printing. Past this the model has stopped
 *  describing a job and started writing a contract of its own. */
const MAX_DUTIES_CHARS = 2400;

/**
 * `tidy`, plus the things that only matter when the answer is a CLAUSE BODY
 * rather than a whole document.
 *
 * A stray `## Duties` heading is the common one: left in, the renderer splits
 * on it and the contract gains a phantom article in the middle of the
 * engagement clause, numbered as if it were agreed.
 */
function tidyDuties(text) {
  const base = tidy(text);
  if (!base) return null;
  const out = base
    .split("\n")
    .filter((line) => !/^\s*#{1,6}\s/.test(line))
    // A bullet is "- " in the contract grammar; models also write "•" and "*".
    .map((line) => line.replace(/^\s*(?:[\u2022*]|\d+[.)])\s+/, "- "))
    .join("\n")
    .trim();
  if (!out) return null;
  return out.length > MAX_DUTIES_CHARS ? `${out.slice(0, MAX_DUTIES_CHARS).trimEnd()}.` : out;
}

/**
 * The field, written without a model.
 *
 * A real list rather than a stub: this is what a tenant with no AI vendor
 * gets. It says what the title already says and stops, the same rule the model
 * is held to. A consultant's scope has no fallback (see the header).
 */
function templateDuties(t, field = "duties") {
  if (!t.job_title) return null;
  const fr = t.lang === "fr";
  if (field === "objectives") {
    const where = t.department ? (fr ? ` du département ${t.department}` : ` of the ${t.department} department`) : "";
    return fr
      ? `- Découvrir l'organisation et les procédures${where || " de la Société"},\n- Participer aux travaux du poste de ${t.job_title} sous la conduite de son encadrant,\n- Rédiger un rapport de stage présentant les travaux réalisés.`
      : `- Learning the organisation and procedures${where || " of the Company"},\n- Taking part in the work of the ${t.job_title} post under the supervisor's guidance,\n- Writing an internship report on the work carried out.`;
  }
  if (field !== "duties") return null;
  const where = t.department ? (fr ? ` au sein du département ${t.department}` : ` within the ${t.department} department`) : "";
  return fr
    ? `- Exercer les fonctions attachées au poste de ${t.job_title}${where},\n- Appliquer les instructions de sa hiérarchie et les procédures de la Société,\n- Rendre compte de son activité à son responsable.`
    : `- Carrying out the duties attaching to the post of ${t.job_title}${where},\n- Following the instructions of their line management and the Company's procedures,\n- Reporting on their work to their manager.`;
}

/**
 * Draft one field of a contract. NEVER throws.
 *
 * Call OUTSIDE a transaction: it is a model call of several seconds, and this
 * deployment runs a 12-connection-per-tenant ceiling.
 *
 * @returns {{ field, value, ai_generated, ai_model, language }} `value` is
 *   null when nothing could be written (no model and no fallback).
 */
async function draft(client, input = {}) {
  const t = terms(input);
  const field = input.field || DRAFT_FIELD[t.kind] || null;
  if (!field || !ASK[field]) {
    return { field, value: null, ai_generated: false, ai_model: null, language: t.lang };
  }
  let value = null;
  let aiModel = "template";
  try {
    const { text, provider } = await llm.chat({
      client,
      messages: promptMessages(t, field),
      temperature: 0.3, // A contract is not a place for invention.
    });
    const out = tidyDuties(text);
    // Under this, the model has not described anything. The written fallback
    // is better than one line that looks finished.
    if (out && out.length > 60) {
      value = out;
      aiModel = provider || "ai";
    } else {
      logger.warn({ provider, field, length: out ? out.length : 0 }, "[hr_contract] draft too short, falling back to the written list");
    }
  } catch (err) {
    logger.warn({ err, field }, "[hr_contract] AI drafting failed, falling back to the written list");
  }
  const aiGenerated = value !== null;
  if (!value) value = templateDuties(t, field);
  return { field, value, ai_generated: aiGenerated, ai_model: aiGenerated ? aiModel : (value ? "template" : null), language: t.lang };
}

module.exports = {
  draft,
  terms,
  tidy,
  tidyDuties,
  templateDuties,
  promptMessages,
  DRAFT_FIELD,
  KIND_LABEL,
  MAX_DUTIES_CHARS,
};
