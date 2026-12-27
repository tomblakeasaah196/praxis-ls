"use strict";
const { makeService } = require("../../../shared/crud/resource");
const { emitEvent, audit } = require("../../../shared/events/emit");
const { atomically } = require("../../../shared/db/tx");
const { AppError } = require("../../../utils/errors");
const repo = require("./hr_contract.repo");
const events = require("./hr_contract.events");
const employeeService = require("../../master/employees/employees.service");
const numbering = require("../../../services/documents/numbering.service");
const paperLanguage = require("../../../services/documents/paper-language");

// Contract lifecycle: DRAFT → ISSUED → SIGNED → ENDED. A signed or ended
// contract is terminal for forward flow (ENDED only reachable from SIGNED).
const TRANSITIONS = {
  DRAFT: ["ISSUED"],
  ISSUED: ["SIGNED", "ENDED"],
  SIGNED: ["ENDED"],
  ENDED: [],
};

/** `2026-08-16` + 3 months → `2026-11-16`, clamped to the end of a short month
 *  (31 January + 1 month is 28 February, not 3 March). */
function addMonths(isoDate, months) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || ""));
  if (!m || !months) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const target = new Date(Date.UTC(y, mo - 1 + Number(months), 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, lastDay));
  return target.toISOString().slice(0, 10);
}

/** `2026-08-16` + 7 days → `2026-08-23`. Plain calendar arithmetic. */
function addDays(isoDate, days) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || ""));
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  d.setUTCDate(d.getUTCDate() + Number(days || 0));
  return d.toISOString().slice(0, 10);
}


/**
 * The probation end date, from months or from days, whichever the contract
 * counts in. Both read the same way: the anniversary of the start, so three
 * months from 16 August and 92 days from 16 August land on the same day.
 */
function probationEnd(effectiveOn, { months = null, days = null } = {}) {
  if (!effectiveOn) return null;
  if (days) return addDays(effectiveOn, Number(days));
  if (months) return addMonths(effectiveOn, months);
  return null;
}

/** Today at the company. Required lazily: the lifecycle requires this service back. */
const today = (client) => require("../../master/employees/employees.lifecycle").localToday(client);
const dayFirst = (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

/** How far ahead a new contract may start. The screen asks from one year; past two it is a typing mistake (PEO-34). */
const MAX_YEARS_AHEAD = 2;

/** Refuse a start more than two years away: 2066 for 2026 was accepted without a word. */
async function assertStartIsNear(client, effectiveOn) {
  if (!effectiveOn) return;
  const limit = addMonths(await today(client), 12 * MAX_YEARS_AHEAD);
  const start = String(effectiveOn).slice(0, 10);
  if (start <= limit) return;
  throw new AppError(
    "CONTRACT_START_TOO_FAR",
    `The start date ${dayFirst(start)} is more than two years from now. Check the year.`,
    422,
    { effective_on: ["Choose a date within two years."] },
  );
}

/**
 * Close the signing link that is still out (PEO-12). Someone who has signed in
 * My HR kept receiving the reminders, and the link to a contract that had ended
 * still took a signature.
 */
async function closeSigningLinks(client, id, { reason, actor = {} }) {
  await require("./hr_contract.send").voidOpenRequests(client, id, { reason, actor });
}

/** Cameroon's ordinary notice, a default the operator changes. */
const DEFAULT_NOTICE_DAYS = 30;

/** The kinds that begin on the day the person does. */
const STARTS_WITH_THE_JOB = new Set(["EMPLOYMENT", "INTERNSHIP", "CONSULTANCY", "OFFER_LETTER"]);

/** What a renewal carries from the contract it renews: what was typed for the person, not what was read about them. */
const CARRIED_FIELDS = ["duties", "reports_to", "objectives", "scope", "fee_basis", "payment_days", "non_compete_months", "non_compete_area", "school_name", "supervisor", "signing_place"];

/** The jsonb columns, as node-postgres wants them: a JSON string, not an object it would cast as text[]. */
function serialise(row) {
  const out = { ...row };
  for (const key of ["clauses", "fields"]) {
    if (out[key] !== undefined && out[key] !== null && typeof out[key] !== "string") out[key] = JSON.stringify(out[key]);
  }
  return out;
}

/** What a contract's record keeps beside the page: who signed it on paper, when, and its scan. */
const NOT_PRINTED = new Set(["pdf_vault_id", "signed_on", "signed_by_name", "countersigned_by_name", "vacancy_id", "status"]);

/** Is the value sent back the one already there? A form sends every field it shows. */
function unchanged(was, now) {
  if (was === null || was === undefined || was === "") return now === null || now === "";
  if (typeof was === "object" && !(was instanceof Date)) return JSON.stringify(was) === JSON.stringify(now);
  if (now !== null && now !== "" && Number.isFinite(Number(was)) && Number.isFinite(Number(now))) return Number(was) === Number(now);
  return String(was instanceof Date ? was.toISOString() : was).slice(0, String(now).length) === String(now) && String(now) !== "";
}

/** Required lazily: the engine reads the repo and settings, and is not needed to list contracts. */
const engine = () => require("./hr_contract.engine");

// `hard`: a contract is deleted only as a draft (`archive` below), and a draft
// that is still in the list after Delete was not deleted. The Trash's restore
// path keeps the row (shared/crud/resource.js).
const base = makeService({ repo, moduleKey: events.MODULE, entity: "hr_contract", events, deleteMode: "hard" });

/**
 * The terms the register, a renewal and the expiry watcher read from the
 * contract's columns, taken from what was issued when the operator left them
 * to the staff file. Without this a contract whose salary came from the file
 * was issued with an empty salary column: its amendment could not say what the
 * figure was before, and a probation nobody typed was never watched.
 */
function termsFromSnapshot(row, values) {
  const out = {};
  for (const key of ["job_title", "gross_salary", "place_of_work", "professional_category"]) {
    if ((row[key] === null || row[key] === undefined || row[key] === "") && values[key] !== null && values[key] !== undefined) out[key] = values[key];
  }
  const p = values.probation;
  if (row.kind === "EMPLOYMENT" && !row.probation_months && !row.probation_days && p && typeof p === "object" && Number(p.amount) > 0) {
    out[p.unit === "days" ? "probation_days" : "probation_months"] = Number(p.amount);
    out.probation_ends_on = probationEnd(row.effective_on ? String(row.effective_on).slice(0, 10) : null,
      p.unit === "days" ? { days: Number(p.amount) } : { months: Number(p.amount) });
  }
  return out;
}

module.exports = {
  ...base,

  /** A page of engagements with all their terms, and how many engagements there are. */
  listPage: (client, q) => repo.listGroupsPage(client, q),

  /**
   * Create a contract, with its wording already in place.
   *
   * The wording is copied onto the contract NOW, from the tenant's template
   * for this kind and language (or the standard), so the editor opens on a
   * complete document rather than an empty page, and so changing the template
   * next month does not rewrite a contract drafted today.
   *
   * An AMENDMENT starts from the contract it amends: same employee, same
   * entity, same language, and the terms it may change prefilled with what that
   * contract says, so the amendment lists only what the operator moves.
   */
  async create(client, { data, actor = {} }) {
    const input = { ...data };
    // Every contract starts as a draft. One created straight at Issued or
    // Signed had no number, no frozen text and nobody's approval (PEO-19).
    if (input.status && input.status !== "DRAFT") {
      throw new AppError("CONTRACT_STATUS_BY_STEP", "A new contract starts as a draft. Issue it, then record the signatures.", 422, { status: ["A new contract starts as a draft."] });
    }
    await assertStartIsNear(client, input.effective_on);
    if (input.kind === "AMENDMENT") {
      if (!input.amends_contract_id) {
        throw new AppError("VALIDATION_ERROR", "Choose the contract this amendment changes", 422, { amends_contract_id: ["Required for an amendment."] });
      }
      const amended = await repo.findById(client, input.amends_contract_id);
      if (!amended || (input.employee_id && amended.employee_id !== input.employee_id)) {
        throw new AppError("VALIDATION_ERROR", "That contract is not one of this employee's", 422, { amends_contract_id: ["Choose one of this employee's contracts."] });
      }
      input.employee_id = input.employee_id || amended.employee_id;
      for (const key of ["entity_id", "language", "job_title", "gross_salary", "salary_currency", "place_of_work", "professional_category", "notice_days"]) {
        if (input[key] === undefined && amended[key] !== null && amended[key] !== undefined) input[key] = amended[key];
      }
    }
    if (input.employee_id) await employeeService.assertCanHaveContract(client, input.employee_id, { kind: input.kind });
    // The start date the staff file already holds (PEO-40). Only for the first
    // contract: a later one starts on its own date, not on the day the person joined.
    if (!input.effective_on && input.employee_id && STARTS_WITH_THE_JOB.has(input.kind) && !(await repo.hasAny(client, input.employee_id))) {
      const facts = await repo.employeeFacts(client, input.employee_id);
      if (facts && facts.hired_on) input.effective_on = String(facts.hired_on).slice(0, 10);
    }
    if (input.effective_on && input.probation_ends_on === undefined && (input.probation_months || input.probation_days)) {
      input.probation_ends_on = probationEnd(input.effective_on, { months: input.probation_months, days: input.probation_days });
    }

    const only = await paperLanguage.fixed(client, "EMPLOYMENT_CONTRACT");
    if (only) input.language = only;
    if (!input.language) {
      const entityId = input.entity_id || (input.employee_id ? (await repo.employeeFacts(client, input.employee_id) || {}).entity_id : null);
      const ent = await repo.entityFacts(client, entityId || null);
      input.language = ent && ent.default_language === "fr" ? "fr" : "en";
    }
    if (input.notice_days === undefined && (input.kind === "EMPLOYMENT" || input.kind === "CONSULTANCY")) {
      input.notice_days = DEFAULT_NOTICE_DAYS;
    }
    if (input.clauses === undefined && !input.body_md) {
      const seeded = await engine().seedFor(client, input.kind, input.language);
      input.clauses = seeded.clauses;
      input.acceptance = seeded.acceptance;
      input.template_version = seeded.template_version;
      input.template_source = seeded.template_source;
    }
    input.fields = input.fields || {};
    return base.create(client, { data: serialise(input), actor });
  },

  /**
   * Edit a contract.
   *
   * ── WHY THE TEXT AND THE TERMS PART COMPANY HERE ────────────────────────
   *
   * The TEXT of a contract cannot change past DRAFT, and that is right: the
   * wording is what the parties signed, and changing it is rewriting history
   * rather than editing a record. A renewal supersedes it (that is what
   * `renews_contract_id` is for), and an amendment varies it.
   *
   * RECORDING THE TERMS is a different act, and it must stay open at any
   * status. Every contract signed before 0700 has no `probation_ends_on`, no
   * `notice_days` and no salary on the row — the agreement happened on paper
   * and the system simply has no structured copy of it. Refusing to record
   * those would mean the expiry watcher can never see an existing fixed term
   * and payroll can never know a notice period, for the whole back catalogue,
   * for ever. Typing in what a signed contract already says is not amending
   * it.
   */
  async update(client, { id, patch, actor = {} }) {
    const before = await repo.findById(client, id);
    if (!before) return null;

    // The status moves by its own steps (`setStatus`), which freeze the text,
    // take the number and close the links. An edit skipped all of it, and could
    // take a signed contract back to a draft (PEO-19).
    if (patch.status !== undefined && patch.status !== before.status) {
      throw new AppError("CONTRACT_STATUS_BY_STEP", "An edit cannot change the contract's status. Use Issue, Mark Signed or End.", 422, { status: ["Use Issue, Mark Signed or End."] });
    }
    if (before.status === "DRAFT" && patch.effective_on !== undefined && String(patch.effective_on || "") !== String(before.effective_on || "").slice(0, 10)) {
      await assertStartIsNear(client, patch.effective_on);
    }

    if (before.status !== "DRAFT") {
      // The wording, and the document rendered from it. Named explicitly so the
      // message says which field was refused rather than rejecting the whole
      // patch — an HR officer recording a notice period should not be told
      // "no". The clauses and the typed values are the wording too (14830):
      // once issued, they are what the parties were given.
      const same = (k) => JSON.stringify(patch[k]) === JSON.stringify(before[k]);
      const frozen = ["body_md", "title", "clauses", "acceptance", "fields", "language", "kind"]
        .filter((k) => patch[k] !== undefined && !same(k));
      if (frozen.length) {
        throw new AppError(
          "CONTRACT_TEXT_FROZEN",
          `The wording of a ${before.status.toLowerCase()} contract cannot be changed. Supersede it with a renewal`,
          422,
          { body_md: ["This is what the parties signed. Raise a renewal to change it."] },
        );
      }
    }

    // Signed here, or out for signature: nothing it prints changes any more
    // (SIG-01). One signed on paper before, with no signature on record, still
    // takes its terms.
    if (Object.keys(patch).some((k) => patch[k] !== undefined && !NOT_PRINTED.has(k) && !unchanged(before[k], patch[k]))) {
      await require("../../vault/document_signature/signed_paper.service").assertEditable(client, "EMPLOYMENT_CONTRACT", id);
    }
    if (patch.language && patch.language !== before.language) await paperLanguage.assertAllowed(client, "EMPLOYMENT_CONTRACT", patch.language);

    // Kept in step with the dates whichever route sets them, at any status:
    // recording a probation on an already signed contract is precisely the
    // case the watcher exists for.
    const next = { ...patch };
    delete next.status;
    // `!== undefined`, NOT `??`: null is nullish, so `patch.probation_months ??
    // before.probation_months` read an explicit "clear this" as "not
    // provided" and kept the old figure — leaving the watcher warning about a
    // probation nobody was serving.
    // Probation is counted in months OR in days (14830), never both: setting
    // one clears the other, so the end date has one source.
    if (patch.probation_days !== undefined && patch.probation_days !== null && patch.probation_months === undefined) next.probation_months = null;
    if (patch.probation_months !== undefined && patch.probation_months !== null && patch.probation_days === undefined) next.probation_days = null;
    const effectiveOn = patch.effective_on !== undefined ? patch.effective_on : before.effective_on;
    const months = next.probation_months !== undefined ? next.probation_months : before.probation_months;
    const days = next.probation_days !== undefined ? next.probation_days : before.probation_days;
    if (patch.effective_on !== undefined || patch.probation_months !== undefined || patch.probation_days !== undefined) {
      next.probation_ends_on = probationEnd(effectiveOn, { months, days });
    }

    // A language switch on a draft brings the wording of the new language
    // with it, unless the editor sent the wording itself.
    if (before.status === "DRAFT" && patch.language && patch.language !== before.language && patch.clauses === undefined) {
      const seeded = await engine().seedFor(client, before.kind, patch.language);
      next.clauses = seeded.clauses;
      next.acceptance = seeded.acceptance;
      next.template_version = seeded.template_version;
      next.template_source = seeded.template_source;
    }

    return base.update(client, { id, patch: serialise(next), actor });
  },

  /**
   * Write one drafted field onto a DRAFT contract, with who wrote it: the
   * model (`ai_generated`, `ai_model`) or the written fallback. Merged into
   * `fields` key by key, so it never overwrites what the operator typed in
   * another field while the model was thinking.
   */
  async saveDraftedField(client, { id, field, value, aiGenerated = false, aiModel = null, actor = {} }) {
    const before = await repo.findById(client, id);
    if (!before) return null;
    if (before.status !== "DRAFT") {
      throw new AppError("CONTRACT_TEXT_FROZEN", "This contract has been issued: its wording is what the parties were given", 422);
    }
    const fields = { ...((before.fields && typeof before.fields === "object") ? before.fields : {}), [field]: value };
    const row = await repo.update(client, id, serialise({ fields, ai_generated: Boolean(aiGenerated), ai_model: aiModel }));
    const entityRef = `hr_contract:${id}`;
    await emitEvent(client, {
      eventTypeKey: events.DRAFTED, moduleKey: events.MODULE, entityRef,
      actorUserId: actor.user_id || null, payload: { field, ai_generated: Boolean(aiGenerated), ai_model: aiModel },
    });
    await audit(client, {
      actorUserId: actor.user_id || null, action: events.DRAFTED, moduleKey: events.MODULE,
      entityRef, before: { [field]: (before.fields || {})[field] ?? null }, after: { [field]: value },
    });
    return row;
  },

  /**
   * Delete a contract made by mistake: a DRAFT, and only a draft (PEO-10).
   * Anything issued was given to somebody and is ended, never deleted.
   */
  async archive(client, { id, actor = {} }) {
    return atomically(client, async () => {
      const before = await repo.findById(client, id);
      if (!before) return null;
      if (before.status !== "DRAFT") {
        throw new AppError("CONTRACT_NOT_DRAFT", "Only a draft can be deleted. This contract was issued: end it instead.", 422, { status: before.status });
      }
      return base.archive(client, { id, actor });
    });
  },

  /**
   * Renew a contract (10708) — the action 0700's `renews_contract_id` has
   * been waiting for since the column landed.
   *
   * ── WHY THE TEXT IS NOT COPIED ──────────────────────────────────────────
   *
   * The old `body_md` is the wording the parties SIGNED, dates included.
   * Copying it into the renewal would put last term's dates under this term's
   * number, and redrafting is exactly what the DRAFT state is for. The TERMS
   * that stay true — job title, salary, notice, working hours, place of work,
   * probation — carry over as columns; the prose is drafted afresh against
   * the new dates (or written by hand).
   *
   * ── THE DATES ───────────────────────────────────────────────────────────
   *
   * The new term starts the day after the old one ends, and keeps the old
   * term's LENGTH — a renewal continues what was agreed, it does not invent a
   * new one. Both are overridable, because a tenant that renegotiated the
   * term before pressing the button knows better than a default.
   */
  async renew(client, opts) {
    return atomically(client, () => module.exports.renewNow(client, opts));
  },

  /**
   * A contract has one renewal at a time (PEO-10). Pressing Renew twice made
   * two drafts, neither of which could be deleted: the second press now opens
   * the first one's draft. The row is locked so two presses take turns.
   */
  async renewNow(client, { id, effective_on = null, end_on = null, actor = {} }) {
    await repo.lockOne(client, id);
    const before = await repo.findById(client, id);
    if (!before) return null;
    if (before.status === "DRAFT") {
      throw new AppError("INVALID_TRANSITION", "A draft contract has no agreed term to renew", 422);
    }
    if (!before.employee_id) {
      throw new AppError("VALIDATION_ERROR", "This contract has no employee on it. Raise a new contract instead", 422);
    }
    await employeeService.assertCanHaveContract(client, before.employee_id);
    const already = await repo.openRenewalOf(client, id);
    if (already) return { ...already, already_renewed: true };

    const termDays =
      before.end_on && before.effective_on
        ? Math.round((new Date(before.end_on) - new Date(before.effective_on)) / 86_400_000)
        : null;
    const effective = effective_on || (before.end_on ? addDays(before.end_on, 1) : null);
    const end =
      end_on ||
      (termDays !== null && termDays !== undefined && termDays > 0 && effective
        ? addDays(effective, termDays)
        : null);
    await assertStartIsNear(client, effective);

    // The renewal's wording is the template's as it stands TODAY, not the old
    // contract's: a renewal is a new instrument. What carries over is what was
    // typed for this person (their duties, who they report to), never the
    // frozen copy of their identity, which must read the file afresh.
    const kind = before.kind || "EMPLOYMENT";
    const language = before.language || "en";
    const seeded = await engine().seedFor(client, kind, language);
    const prior = (before.fields && typeof before.fields === "object") ? before.fields : {};
    const fields = {};
    for (const key of CARRIED_FIELDS) if (prior[key] !== undefined && prior[key] !== null) fields[key] = prior[key];

    const row = await repo.create(client, serialise({
      employee_id: before.employee_id,
      kind,
      language,
      status: "DRAFT",
      title: null,
      clauses: seeded.clauses,
      acceptance: seeded.acceptance,
      template_version: seeded.template_version,
      template_source: seeded.template_source,
      fields,
      professional_category: before.professional_category ?? null,
      entity_id: before.entity_id ?? null,
      job_title: before.job_title ?? null,
      gross_salary: before.gross_salary ?? null,
      salary_currency: before.salary_currency ?? null,
      probation_months: before.probation_months ?? null,
      probation_ends_on: probationEnd(effective, { months: before.probation_months, days: before.probation_days }),
      probation_days: before.probation_days ?? null,
      notice_days: before.notice_days ?? null,
      working_hours: before.working_hours ?? null,
      place_of_work: before.place_of_work ?? null,
      effective_on: effective,
      end_on: end,
      vacancy_id: before.vacancy_id ?? null,
      renews_contract_id: before.hr_contract_id,
    }));
    const entityRef = `hr_contract:${row.hr_contract_id}`;
    await emitEvent(client, {
      eventTypeKey: events.RENEWED, moduleKey: events.MODULE, entityRef,
      actorUserId: actor.user_id || null, payload: { renewed_from: id },
    });
    await audit(client, {
      actorUserId: actor.user_id || null, action: events.RENEWED, moduleKey: events.MODULE,
      entityRef, before: { renewed_from: id }, after: row,
    });
    return row;
  },

  /**
   * Move a contract one step. ONE transaction (PEO-09): the number, the frozen
   * text, the amended contract, the renewed one and the open signing link move
   * together or not at all.
   */
  async setStatus(client, opts) {
    return atomically(client, () => module.exports.move(client, opts));
  },

  async move(client, { id, status, ended_on = null, actor = {} }) {
    const before = await repo.findById(client, id);
    if (!before) return null;
    const allowed = TRANSITIONS[before.status] || [];
    if (!allowed.includes(status)) {
      throw new AppError("INVALID_TRANSITION", `Cannot move contract ${before.status.toLowerCase()} → ${status.toLowerCase()}`, 422);
    }
    // Signing is the point at which the terms become binding.
    const patch = { status };
    const day = await today(client);
    if (status === "SIGNED" && !before.signed_on) patch.signed_on = day;
    // The day it stopped (15640). The agreed `end_on` is on a signed document
    // and stays as it was; End Employment gives the last working day.
    if (status === "ENDED") patch.ended_on = ended_on || day;

    /*
     * ISSUE FREEZES THE DOCUMENT (14830). Every field is resolved one last
     * time into `fields`, the merged text into `body_md`, and from then on the
     * contract renders from that snapshot alone. Refused while the review
     * has an error: a contract with a blank in it is not handed to anybody.
     *
     * Before the number is taken (PEO-09): a refused issue used to have used
     * one up already, and left a gap in the register.
     */
    if (status === "ISSUED" && !before.fields_frozen_at) {
      const frozen = await engine().freeze(client, { ...before, ...patch });
      Object.assign(patch, termsFromSnapshot(before, frozen.fields), serialise(frozen));
    }

    /**
     * A REAL CONTRACT NUMBER, at issue.
     *
     * `MOD-12 → "CTR"` has been registered in numbering.service since the
     * scheme table was written, and nothing ever called it. With no
     * `doc_number`, the PDF template fell back to
     * `String(hr_contract_id).slice(0, 8)` — so every employment contract this
     * system has issued went out numbered with eight hex characters of a UUID
     * instead of the tenant's configured sequence.
     *
     * Allocated at ISSUED, not at draft: that is the moment the document
     * becomes an instrument that leaves the building, and it is where the
     * invoice does it too. A draft that is never issued must not burn a number
     * — gaps in a contract register are the kind of thing an auditor asks about.
     * Guarded on `!before.doc_number`, so re-issuing never renumbers.
     */
    if (status === "ISSUED" && !before.doc_number) {
      const entityId = before.entity_id
        || (await repo.entityIdFor(client, { contractId: id, employeeId: before.employee_id }));
      if (entityId) {
        const { number } = await numbering.allocate(client, {
          moduleKey: "MOD-12", entityId, date: before.effective_on || null,
        });
        patch.doc_number = number;
      }
    }

    const row = await repo.update(client, id, patch);
    // Signed however it was signed, or ended: the link to sign it closes. A
    // chain that has just completed is not open, so its own request stands.
    if (status === "SIGNED" || status === "ENDED") {
      await closeSigningLinks(client, id, { reason: status === "ENDED" ? "The contract has ended." : "The contract is signed.", actor });
    }
    const entityRef = `hr_contract:${id}`;

    /*
     * A SIGNED AMENDMENT CHANGES THE TERMS IT AMENDS, ON THE RECORD.
     *
     * Not the amended contract's document: that is frozen and stays what was
     * signed. Its COLUMNS, which the expiry watcher, renewals and the register
     * read, take the amended values, so a fixed term extended by an avenant
     * stops being reported as expiring on its old date.
     */
    if (status === "SIGNED" && before.kind === "AMENDMENT" && before.amends_contract_id) {
      const target = await repo.findById(client, before.amends_contract_id);
      if (target) {
        const typed = (before.fields && typeof before.fields === "object") ? before.fields : {};
        const change = {};
        for (const key of ["job_title", "gross_salary", "place_of_work", "professional_category", "notice_days"]) {
          if (before[key] !== null && before[key] !== undefined && String(before[key]) !== String(target[key] ?? "")) change[key] = before[key];
        }
        if (typed.new_end_on) change.end_on = typed.new_end_on;
        if (Object.keys(change).length) {
          const after = await repo.update(client, target.hr_contract_id, change);
          await audit(client, {
            actorUserId: actor.user_id, action: events.UPDATED, moduleKey: events.MODULE,
            entityRef: `hr_contract:${target.hr_contract_id}`, before: target, after,
            payload: { amended_by: id },
          });
        }
      }
    }

    /**
     * SIGNING A RENEWAL ENDS WHAT IT RENEWS.
     *
     * `renew()` creates a new contract row rather than editing the old one,
     * and that is correct: the old `body_md` is the wording the parties
     * signed, and this module refuses to rewrite a signed document anywhere
     * else. A renewal is a new instrument with its own term and its own
     * signatures.
     *
     * What was missing is the other half. Nothing ever closed the predecessor,
     * so once a renewal was signed the employee held TWO live contracts —
     * both in ('ISSUED','SIGNED'), both showing in the register, with nothing
     * saying which one governs. `renews_contract_id` recorded the chain and no
     * code acted on it.
     *
     * Done at SIGNED, deliberately. Not at renew() — the old contract must
     * stay live while its replacement is being drafted, or the employee is
     * briefly under no contract at all. Not at ISSUED — issued is not yet
     * binding. Signing is the moment the new terms take effect, which is the
     * moment the old ones stop.
     *
     * The predecessor's `end_on` is NOT rewritten: it is an agreed date on a
     * signed document, and this module does not edit those. The status change
     * and its reason go to the audit trail instead.
     */
    if (status === "SIGNED" && before.renews_contract_id) {
      const prior = await repo.findById(client, before.renews_contract_id);
      if (prior && (prior.status === "ISSUED" || prior.status === "SIGNED")) {
        const ended = await repo.update(client, prior.hr_contract_id, { status: "ENDED", ended_on: before.effective_on ? addDays(before.effective_on, -1) : patch.signed_on || day });
        await closeSigningLinks(client, prior.hr_contract_id, { reason: "The contract was renewed.", actor });
        await audit(client, {
          actorUserId: actor.user_id, action: events.STATUS_CHANGED, moduleKey: events.MODULE,
          entityRef: `hr_contract:${prior.hr_contract_id}`,
          before: prior, after: ended,
          payload: { superseded_by: id, reason: "renewal signed" },
        });
      }
    }

    await emitEvent(client, { eventTypeKey: events.STATUS_CHANGED, moduleKey: events.MODULE, entityRef, actorUserId: actor.user_id });
    await audit(client, { actorUserId: actor.user_id, action: events.STATUS_CHANGED, moduleKey: events.MODULE, entityRef, before, after: row });
    return row;
  },
};

// Exported for the test that pins the short-month clamp.
module.exports.addMonths = addMonths;
module.exports.addDays = addDays;
module.exports.probationEnd = probationEnd;
module.exports.DEFAULT_NOTICE_DAYS = DEFAULT_NOTICE_DAYS;
