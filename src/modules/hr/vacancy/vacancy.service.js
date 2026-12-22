"use strict";
const crypto = require("crypto");
const { makeService } = require("../../../shared/crud/resource");
const { emitEvent, audit, resolveActorId } = require("../../../shared/events/emit");
const { AppError } = require("../../../utils/errors");
const { parseDataUrl } = require("../../../utils/data-url");
const repo = require("./vacancy.repo");
const events = require("./vacancy.events");
const scoring = require("./vacancy.scoring");
const questions = require("./vacancy.questions");
const drafting = require("./vacancy.draft");
// 0703: what a candidate carries from the bench, and the checklist a hire raises.
const rules = require("../onboarding/onboarding.rules");
const hiring = require("./vacancy.hire");
const { atomically, inTransaction } = require("../../../shared/db/tx");
const papers = require("../../master/employees/employees.papers.service");
const transcription = require("../../../services/ai/transcription.service");
const vault = require("../../vault/document_vault/document_vault.service");
// 14720: the careers photograph goes through the one website-media pipeline
// (sniffing, size and width caps, AVIF/WebP derivatives, the replaced picture
// archived, the attempt booked in the outbox). Slot `vacancy-cover`.
const siteMedia = require("../../site/site_settings/site_settings.media");
const { logger } = require("../../../config/logger");
// The candidate page's timeline (14760). A stage move on the board is the same
// event as one on the page, so it is written here, where both arrive.
const candidateActivity = require("../candidate/candidate.activity");

/** Matches the careers form's limits — the same document either way, so a file
 *  a stranger could upload must not be one a recruiter cannot. */
const CV_MAX_BYTES = 8 * 1024 * 1024;
/* Word joined PDF and images on 1 Dec 2026: most CVs in the corridor are
 * written in Word, and refusing one sent the candidate away to find a PDF
 * converter. The vault sniffs .docx as a ZIP container and .doc as an OLE one
 * (document_vault.service), so a renamed executable is still refused. */
const CV_TYPES = [
  "application/pdf", "image/png", "image/jpeg",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/msword",
];

/** How long a re-scoring run may show no movement before it is called
 *  interrupted. Longer than any one AI read, and long enough for a run that is
 *  waiting its turn behind another company's. */
const SCORE_RUN_STALE_MS = 30 * 60 * 1000;

// Recruitment: vacancy head + applicant pipeline. Vacancy lifecycle
// DRAFT → OPEN ⇄ PAUSED → CLOSED; applicants move through their own pipeline.
//
// PAUSED (0683) is reversible and keeps the careers token, so OPEN ⇄ PAUSED is
// a round trip and resuming restores the SAME public link. CLOSED is still an
// ending: nothing leads out of it, and reopening a closed role is a new record
// rather than a state change.
const TRANSITIONS = {
  DRAFT: ["OPEN"],
  OPEN: ["PAUSED", "CLOSED"],
  PAUSED: ["OPEN", "CLOSED"],
  CLOSED: [],
};

const unset = (v) => v === null || v === undefined;

/** The states as a person says them, for the messages below. */
const STATE_WORD = { DRAFT: "a draft", OPEN: "open", PAUSED: "paused", CLOSED: "closed" };

const base = makeService({ repo, moduleKey: events.MODULE, entity: "vacancy", events });

/**
 * May this role move there? One table for the status endpoint, the PATCH and
 * the AI (HIR-42: a PATCH carrying a status walked past it), and a refusal in
 * words rather than codes.
 */
function assertTransition(from, to) {
  if ((TRANSITIONS[from] || []).includes(to)) return;
  const message = from === "CLOSED"
    ? "This role is closed, and a closed role cannot be reopened. Create a new role instead."
    : from === to
      ? `This role is already ${STATE_WORD[to] || "in that state"}.`
      : from === "DRAFT"
        ? "This role is a draft. Open it first."
        : `This role is ${STATE_WORD[from] || "in another state"}, so it cannot become ${STATE_WORD[to] || "that"}.`;
  throw new AppError("INVALID_TRANSITION", message, 422);
}

/**
 * The company a role is opened under (HIR-15, HIR-45): the one named, or the
 * only one there is. Several companies and none named is refused, because every
 * email to a candidate says who is hiring.
 */
async function companyOfRole(client, entityId) {
  if (entityId) return repo.getEntity(client, entityId);
  const sole = await repo.soleEntity(client);
  if (sole) return sole;
  const choices = await repo.listHiringEntities(client);
  if (choices.length > 1) {
    throw new AppError("COMPANY_REQUIRED", "Choose the company that is hiring.", 422, { entity_id: ["Choose the company"] });
  }
  return null;
}

module.exports = {
  ...base,
  listPage: (client, q, scopeIds) => repo.listPage(client, q, scopeIds),
  searchPoolPage: (client, q = {}) => repo.searchPoolPage(client, q),
  boardCounts: (client, scopeIds) => repo.boardCounts(client, scopeIds),
  listApplicants: (client, vacancyId) => repo.listApplicants(client, vacancyId),

  /**
   * A new role is a DRAFT with a company, whoever makes it (HIR-45). The short
   * form used to open it at once, so a title with no advert behind it was live
   * for the pipeline, and with no company the emails read "at .".
   */
  async create(client, { data, actor }) {
    const { status: _asked, ...fields } = data;
    const company = await companyOfRole(client, fields.entity_id || null);
    return base.create(client, {
      data: {
        ...fields,
        entity_id: company ? company.entity_id : null,
        salary_currency: fields.salary_currency || (company && company.default_currency) || undefined,
        status: "DRAFT",
      },
      actor,
    });
  },

  async update(client, { id, patch, actor }) {
    const { status, ...fields } = patch;
    return atomically(client, async () => {
      const before = await repo.findById(client, id);
      if (!before) return null;
      if (status && status !== before.status) assertTransition(before.status, status);
      // A band already typed keeps the currency it was typed in.
      if (fields.entity_id && fields.entity_id !== before.entity_id && !fields.salary_currency
        && unset(before.salary_min) && unset(before.salary_max)) {
        const company = await repo.getEntity(client, fields.entity_id);
        if (company && company.default_currency) fields.salary_currency = company.default_currency;
      }
      const row = Object.keys(fields).length ? await base.update(client, { id, patch: fields, actor }) : before;
      return status && status !== before.status ? this.setStatus(client, { id, status, actor }) : row;
    });
  },

  async setStatus(client, { id, status, actor }) {
    const before = await repo.findById(client, id);
    if (!before) return null;
    assertTransition(before.status, status);
    const patch = { status };
    // Opening is the moment the company starts to matter to somebody outside.
    if (before.status === "DRAFT" && !before.entity_id) {
      const company = await companyOfRole(client, null);
      if (company) patch.entity_id = company.entity_id;
    }
    const row = await repo.update(client, id, patch);
    const entityRef = `vacancy:${id}`;
    await emitEvent(client, { eventTypeKey: events.STATUS_CHANGED, moduleKey: events.MODULE, entityRef, actorUserId: actor.user_id });
    await audit(client, { actorUserId: actor.user_id, action: events.STATUS_CHANGED, moduleKey: events.MODULE, entityRef, before, after: row });
    return row;
  },

  /**
   * Delete a vacancy for good (owner request, 1 Dec 2026).
   *
   * Allowed in exactly two cases: the role is still a DRAFT (it never opened,
   * so nothing outside this workspace ever saw it), or nobody applied. Anything
   * with even one applicant can only be CLOSED, because the applicants are
   * people who sent us their CV for THIS role, and the role is what their
   * application means.
   *
   * Not the soft archive `DELETE /:id` performs. That one writes a recycle-bin
   * row a restore can bring back; this writes none, so the vacancy cannot
   * reappear in any list. The audit ledger still records WHO deleted WHAT
   * (title, status, applicant count), because "it was here yesterday" must
   * stay answerable; the ledger is not a list anybody browses vacancies from.
   *
   * A published role loses its careers link with the row, and the careers
   * photograph is archived through the media pipeline first so the public
   * image route stops serving it in the same transaction.
   */
  async deletePermanently(client, { id, actor = {} }) {
    const before = await repo.findById(client, id);
    if (!before) return null;
    const applicants = await repo.countApplicants(client, id);
    if (before.status !== "DRAFT" && applicants > 0) {
      throw new AppError(
        "VACANCY_HAS_APPLICANTS",
        `This vacancy has ${applicants} applicant${applicants === 1 ? "" : "s"}, so it can only be closed. Only a draft or a vacancy nobody applied to can be deleted.`,
        422,
      );
    }
    if (before.cover_vault_id) {
      await siteMedia.remove(client, { slot: "vacancy-cover", ownerId: id, actor });
    }
    await repo.hardDelete(client, id);
    const entityRef = `vacancy:${id}`;
    await emitEvent(client, { eventTypeKey: events.DELETED_PERMANENTLY, moduleKey: events.MODULE, entityRef, actorUserId: actor.user_id || null });
    await audit(client, {
      actorUserId: actor.user_id || null,
      action: events.DELETED_PERMANENTLY,
      moduleKey: events.MODULE,
      entityRef,
      // Named fields, not the row: the row carries the careers token, which is
      // a credential and must not be written into a ledger people export.
      before: { title: before.title, status: before.status, department: before.department, applicants },
      after: null,
    });
    return { deleted: true, vacancy_id: id, applicants_removed: applicants };
  },

  async addApplicant(client, { vacancyId, data, slug = null, actor }) {
    const vacancy = await repo.findById(client, vacancyId);
    if (!vacancy) return null;
    // A closed role is over. Its advert already refuses applications; a person
    // added by hand landed on a board nobody works any more.
    if (vacancy.status === "CLOSED") {
      throw new AppError("VACANCY_CLOSED", "This role is closed. Create a new role, or choose another one.", 422);
    }

    /*
     * A CV attached by hand takes the SAME road as one uploaded to the careers
     * page (0684): the vault sniffs the bytes, caps the size and refuses a type
     * it does not recognise. Without this a referral could never be scored on
     * anything but the typed fields, while an online applicant is read in full
     * — and the score column would quietly mean two different things depending
     * on how the candidate happened to arrive.
     */
    const { cv_data_url: cvDataUrl, cv_filename: cvFilename, ...fields } = data;
    // The same person twice on one role is counted twice on the board (HIR-30).
    // Staff only: the careers page never tells a stranger who has applied.
    if (fields.email && actor && actor.user_id) {
      const twin = await repo.applicantOnVacancy(client, vacancyId, { email: fields.email });
      if (twin) {
        throw new AppError("ALREADY_ON_VACANCY", `${twin.full_name} is already on this role with that email address.`, 409, { email: ["Already on this role"] });
      }
    }
    if (cvDataUrl && !fields.cv_vault_id) {
      const doc = await vault.createDocument(client, {
        dataUrl: cvDataUrl,
        docType: "CV",
        entityRef: `vacancy:${vacancyId}`,
        originalName: cvFilename || null,
        maxBytes: CV_MAX_BYTES,
        allowedTypes: CV_TYPES,
        sniff: true,
        slug,
        actor,
      });
      fields.cv_vault_id = doc.doc_id;
    }
    data = fields;
    /*
     * The provisional score is computed ON INSERT, not on first read.
     *
     * It is pure arithmetic over fields already in hand — no network, no model
     * call — so there is nothing to defer, and doing it here means the list is
     * ordered the moment it is opened rather than showing a column of dashes
     * until somebody runs something. `ai_provisional: true` is what stops that
     * convenience being mistaken for an assessment.
     */
    const seed = scoring.estimate(vacancy, data);
    const row = await repo.insertApplicant(client, {
      ...data,
      vacancy_id: vacancyId,
      applied_at: data.applied_at || new Date(),
      ...seed,
    });
    const entityRef = `vacancy:${vacancyId}`;
    // The payload is what the bell needs to name the person and open their page
    // (HIR-10); the event itself belongs to the role.
    await emitEvent(client, {
      eventTypeKey: events.APPLICANT_ADDED, moduleKey: events.MODULE, entityRef, actorUserId: actor.user_id,
      payload: { applicant_id: row.applicant_id, applicant_name: row.full_name, vacancy_title: vacancy.title, source: row.source || null },
    });
    await audit(client, { actorUserId: actor.user_id, action: events.APPLICANT_ADDED, moduleKey: events.MODULE, entityRef, after: row });
    // Only when a member of staff put them here. An application from the
    // careers page is the timeline's own first line, read from `applied_at`.
    if (actor && actor.user_id) {
      await candidateActivity.log(client, row.applicant_id, {
        kind: "applied",
        summary: data.sourced_from_applicant_id || data.sourced_from_talent_pool_id
          ? `Put forward for ${vacancy.title || "this role"} from the talent pool`
          : `Added to ${vacancy.title || "this role"} by hand`,
        actor,
      });
    }
    return row;
  },

  /**
   * Put somebody from the bench in front of a live vacancy (0703).
   *
   * ── THE VERB 0525 LEFT OUT ────────────────────────────────────────────────
   *
   * 0525 made past candidates findable — skills, a score, a CV, a summary — and
   * its header says why: "a candidate who was right but late is the cheapest
   * hire available next quarter". It delivered the FINDING. It did not deliver
   * the GOING BACK. A recruiter could read that Marie scored 84 on last year's
   * Customs Officer role and then had no action at all: to put her forward they
   * retyped her name, re-uploaded her CV, and lost the assessment and the fact
   * that she had ever been seen.
   *
   * ── WHAT IS CARRIED, AND WHAT IS DELIBERATELY NOT ─────────────────────────
   *
   * `rules.carryForward` decides, and the important half is what it drops. The
   * previous SCORE does not travel: a score is against a JOB DESCRIPTION, so
   * last year's Customs Officer number on a Finance Manager vacancy means
   * nothing — and it would sort, putting a meaningless figure at the top of a
   * shortlist. The new row gets a provisional estimate against THIS vacancy from
   * `addApplicant`, like every other candidate.
   *
   * The CV rides across as a vault REFERENCE rather than a copy. It is the same
   * document; duplicating the bytes would give the same person two CVs that can
   * drift, and the vault's own access rules already cover it.
   *
   * ── PROVENANCE IS THE POINT ───────────────────────────────────────────────
   *
   * `sourced_from_applicant_id` is what makes this an act rather than a
   * duplicate. Without it the new row is indistinguishable from the candidate
   * applying twice, and the pipeline fills with apparent duplicates that nobody
   * can tell apart from real ones.
   */
  async considerForVacancy(client, { vacancyId, applicantId = null, talentPoolId = null, actor = {} }) {
    const vacancy = await repo.findById(client, vacancyId);
    if (!vacancy) throw new AppError("NOT_FOUND", "Vacancy not found", 404);
    // A closed role cannot take candidates. Caught here rather than at the
    // screen, because the pool search spans vacancies and a stale tab is the
    // normal way somebody arrives at this with a role that shut yesterday.
    if (vacancy.status === "CLOSED") {
      throw new AppError("VACANCY_CLOSED", "This role is closed. Create a new role, or choose another one.", 422);
    }
    if (!applicantId && !talentPoolId) {
      throw new AppError("VALIDATION_ERROR", "An applicant_id or a talent_pool_id is required", 422);
    }

    let source = null;
    let provenance = {};
    if (applicantId) {
      source = await repo.getApplicant(client, applicantId);
      if (!source) throw new AppError("NOT_FOUND", "Candidate not found", 404);
      if (source.vacancy_id === vacancyId) {
        // Already on this pipeline. Idempotent rather than an error: the
        // honest answer to "put them forward for this role" when they are
        // already on it is the row they are already on.
        return { ...source, already_on_vacancy: true };
      }
      provenance = { sourced_from_applicant_id: applicantId };
    } else {
      const { rows } = await client.query("SELECT * FROM talent_pool WHERE talent_pool_id = $1", [talentPoolId]);
      source = rows[0];
      if (!source) throw new AppError("NOT_FOUND", "Bench candidate not found", 404);
      // The hand-entered bench stores skills as free text; the applicant table
      // wants an array. Split here rather than in `carryForward`, which should
      // not know that one of its two sources is a different shape.
      source = {
        ...source,
        skills: String(source.skills || "").split(/[,;]/).map((x) => x.trim()).filter(Boolean),
      };
      provenance = { sourced_from_talent_pool_id: talentPoolId };
    }

    // Put forward before, or here under another application with the same email:
    // the honest answer is the row they are already on, not a second one.
    const twin = await repo.applicantOnVacancy(client, vacancyId, { email: source.email || null, applicantId, talentPoolId });
    if (twin) return { ...twin, already_on_vacancy: true };

    const row = await this.addApplicant(client, {
      vacancyId,
      data: {
        ...rules.carryForward(source),
        ...provenance,
        sourced_at: new Date(),
        sourced_by: await resolveActorId(client, actor.user_id),
        source: applicantId ? "talent_pool" : "bench",
        status: "APPLIED",
      },
      actor,
    });

    if (talentPoolId) {
      // Stops two recruiters approaching the same person about two roles in the
      // same week — the failure that makes a company look disorganised to
      // exactly the people it wants to hire.
      await client.query("UPDATE talent_pool SET last_considered_at = now() WHERE talent_pool_id = $1", [talentPoolId]);
    }
    await audit(client, {
      actorUserId: actor.user_id || null, action: events.APPLICANT_ADDED, moduleKey: events.MODULE,
      entityRef: `vacancy:${vacancyId}`,
      after: { applicant_id: row.applicant_id, ...provenance, from_vacancy: source.vacancy_id || null },
    });
    return row;
  },

  /**
   * Move an applicant through the pipeline.
   *
   * ONE TRANSACTION (HIR-13). The status used to be written first and the
   * employee after it, on a connection with no transaction open: a failure half
   * way left somebody reading Hired with no record, and pressing Hired again did
   * nothing. The row is locked for the same reason: two people pressing Hire
   * together must not make two employees.
   *
   * `startsOn`, `entityId`, `jobTitle` and `employmentType` belong to the move
   * into HIRED only; vacancy.hire says what each is for and which it insists on.
   *
   * Leaving HIRED keeps the employee record. This module did not decide that
   * the person is not joining, so the screen says the record is there and where
   * to close it.
   */
  async setApplicantStatus(client, { vacancyId, applicantId, status, startsOn = null, entityId = null, jobTitle = null, employmentType = null, actor, reason = null }) {
    const out = await atomically(client, async () => {
      const before = await repo.lockApplicant(client, applicantId);
      if (!before || before.vacancy_id !== vacancyId) return null;
      const row = await repo.updateApplicant(client, applicantId, { status });
      const entityRef = `vacancy:${vacancyId}`;
      await emitEvent(client, { eventTypeKey: events.APPLICANT_UPDATED, moduleKey: events.MODULE, entityRef, actorUserId: actor.user_id });
      // `reason` is set when the move was not pressed by hand (REC-03: an
      // interview held or given a verdict moves the candidate on), so the
      // ledger and the timeline both say why the stage changed.
      await audit(client, {
        actorUserId: actor.user_id, action: events.APPLICANT_UPDATED, moduleKey: events.MODULE, entityRef, before, after: row,
        metadata: reason ? { reason, automatic: true } : undefined,
      });
      if (before.status !== status) {
        await candidateActivity.log(client, applicantId, {
          kind: "stage",
          summary: `Moved from ${candidateActivity.STAGE_WORD[before.status] || before.status} to ${candidateActivity.STAGE_WORD[status] || status}${reason ? `: ${reason}` : ""}`,
          detail: reason ? { from: before.status, to: status, reason, automatic: true } : { from: before.status, to: status },
          actor,
        });
      }
      // Only on the move INTO Hired, so saving the same stage twice does nothing.
      if (status !== "HIRED" || before.status === "HIRED") return row;
      const vacancy = vacancyId ? await repo.findById(client, vacancyId) : null;
      const hired = await hiring.hire(client, { applicant: row, vacancy, startsOn, entityId, jobTitle, employmentType, actor });
      return { ...row, employee_id: hired.provisioned_employee_id, ...hired };
    });
    // The papers check reads the finished record, and a miss in it must not undo
    // the hire, so it runs once the hire is safe. The morning run heals a miss.
    if (out && out.provisioned_employee_id && !out.employee_reused && !inTransaction(client)) {
      await papers.syncQuietly(client, out.provisioned_employee_id);
    }
    return out;
  },

  /* ── Drafting a vacancy from an interview (0526) ─────────────────────────
   *
   * Two calls, because the interview is adaptive: the wizard asks the fixed
   * questions, sends what it has, gets the follow-ups the model wants to ask
   * about THIS role, then sends everything for the draft. Splitting it is what
   * makes the later questions specific ("what level of experience for a Junior
   * Stylist?") rather than generic. */

  /** Resolve the entity the advert speaks for: the one asked for, or the sole
   *  active one. Null is allowed — the draft simply has less to ground on. */
  async draftEntity(client, entityId) {
    return (await repo.getEntity(client, entityId)) || (await repo.soleEntity(client));
  },

  /** Every entity a vacancy could be opened under. Also the plain create form's
   *  source, so a vacancy made without the interview still knows who is hiring. */
  async hiringEntities(client) {
    const rows = await repo.listHiringEntities(client);
    return rows.map((e) => ({
      entity_id: e.entity_id,
      name: e.trading_name || e.legal_name,
      currency: e.default_currency || null,
    }));
  },

  /**
   * The questions, and who is asking them.
   *
   * On a tenant with several active entities the set OPENS with "which company
   * is hiring?", and `total` counts it — the wizard's "Question 1 of N" is
   * whatever the server says it is, so a question set that grows does not need
   * a client release. On a single-entity tenant the answer is resolved here
   * instead and the question is not asked.
   *
   * `currency` is the one the salary question is labelled in before anything is
   * answered; once the entity question IS answered, its option carries the
   * currency and the wizard relabels without another round trip.
   */
  async intakeQuestions(client, { entityId = null } = {}) {
    const entity = await this.draftEntity(client, entityId);
    // Only looked up when the answer is not already settled — a single-entity
    // tenant pays for one query here, not two.
    const rows = entity ? [] : await repo.listHiringEntities(client);
    // Not `questions` — that is the interview-question module imported above,
    // and shadowing it here would read as the wrong thing to the next person.
    const questionSet =
      rows.length > 1
        ? [drafting.entityQuestion(rows), ...drafting.BASE_QUESTIONS]
        : drafting.BASE_QUESTIONS;

    return {
      questions: questionSet,
      total: questionSet.length + drafting.FOLLOW_UP_COUNT,
      currency: (entity && entity.default_currency) || "XAF",
      entity: entity ? { entity_id: entity.entity_id, name: entity.trading_name || entity.legal_name } : null,
    };
  },

  /**
   * Turn a spoken answer into text.
   *
   * NOT wrapped in `req.tenantDb` by its controller, and that is deliberate:
   * this is a Whisper call of several seconds with no database work in it at
   * all, and holding a pooled connection across it is how one slow provider
   * takes a tenant's whole pool with it on a 12-connection ceiling.
   *
   * Throws when no provider is configured rather than returning empty text —
   * a mic button that silently does nothing is worse than one that says voice
   * input is not set up, because the person keeps pressing it.
   */
  async transcribeAnswer(dataUrl) {
    // MediaRecorder produces `audio/webm;codecs=opus`, so the media type here
    // carries a parameter. The hand-rolled pattern this replaced could not cross
    // that semicolon and rejected every real recording — see utils/data-url.
    const parsed = parseDataUrl(dataUrl);
    if (!parsed) throw new AppError("BAD_AUDIO", "Expected a base64 audio data URL", 400);
    const audio = parsed.buffer;
    if (!audio.length) throw new AppError("EMPTY_AUDIO", "Nothing was recorded. Try holding the button a little longer", 422);
    try {
      const { text } = await transcription.transcribe({ audio, mimeType: parsed.mimeType });
      return { text: String(text || "").trim() };
    } catch (err) {
      // The service throws a clear "not configured" for a missing key; anything
      // else is the provider failing. Both are the operator's problem, and both
      // must reach the user as something they can act on rather than a 500.
      throw new AppError(
        "TRANSCRIPTION_UNAVAILABLE",
        /not configured/i.test(err.message || "")
          ? "Voice input isn't set up on this workspace. Type your answer, or ask your administrator to configure it."
          : "Couldn't transcribe that recording. Try again, or type your answer.",
        502,
      );
    }
  },

  /** The generated follow-ups. Model call — outside a transaction. */
  async intakeFollowUps(client, { entityId = null, answers = {} }) {
    const entity = await this.draftEntity(client, entityId);
    return { questions: await drafting.followUpQuestions(client, { entity, answers }) };
  },

  /**
   * Draft and SAVE, as a DRAFT vacancy.
   *
   * Saved rather than returned-for-preview because the recruiter has just spent
   * four minutes answering questions: the work must survive a closed tab. The
   * lifecycle already has a DRAFT state that is invisible to the careers page,
   * so nothing is published by drafting it — the editor opens on a real row
   * they can leave and come back to.
   */
  async draftVacancy(client, { entityId = null, answers = {}, actor = {} }) {
    const entity = await this.draftEntity(client, entityId);
    const drafted = await drafting.draft(client, { entity, answers });
    const { ai_provider, ...fields } = drafted;

    // `create`, not `insert`: the shared CRUD repo names it `create`, and this
    // repo adds `insertApplicant` for the child table but never an `insert`.
    // Calling one that does not exist threw a TypeError from inside the drafting
    // endpoint — after the model call had already been paid for.
    const row = await repo.create(client, {
      ...fields,
      status: "DRAFT",
      ai_generated: ai_provider !== "template",
      ai_provider,
      entity_id: entity ? entity.entity_id : null,
      headcount: Math.max(1, Math.round(Number(answers.headcount) || 1)),
      // Verbatim, so the draft can be regenerated without re-interviewing.
      intake_json: answers,
    });
    const entityRef = `vacancy:${row.vacancy_id}`;
    await emitEvent(client, { eventTypeKey: events.CREATED, moduleKey: events.MODULE, entityRef, actorUserId: actor.user_id || null, payload: { drafted_by: ai_provider } });
    await audit(client, { actorUserId: actor.user_id || null, action: events.CREATED, moduleKey: events.MODULE, entityRef, after: row });
    return row;
  },

  /* ── Talent pool ────────────────────────────────────────────────────────
   * Not a copy into another table: `status = 'TALENT_POOL'` on the applicant
   * row keeps their CV, their score and the vacancy they came through attached
   * to them. Copying name-and-skills into `talent_pool` — which 0360 provided —
   * would have thrown away the three things that make going back to somebody
   * worthwhile. That table stays for hand-entered contacts who never applied. */
  searchPool: (client, q = {}) => repo.searchPool(client, { q: q.q, limit: q.limit }),

  /* ── AI scoring ─────────────────────────────────────────────────────────── */

  /**
   * Run the FULL assessment for one applicant and store it.
   *
   * The model call and the vault read happen OUTSIDE any transaction — they are
   * network waits of a few seconds each, and this deployment runs a
   * 12-connection-per-tenant ceiling, so holding a pooled connection across
   * them is how one slow provider takes a tenant's whole pool with it. The
   * write afterwards is a single statement.
   *
   * A model that answers unusably leaves the previous score alone rather than
   * blanking it: a provisional estimate is worth more than nothing.
   *
   * AN OPEN APPLICATION (talent pool, no role) is scored against the role the
   * recruiter picks (owner's decision, 17/12/2026, REC-01). The candidate is
   * not moved onto that role; the score records which role it was measured
   * against (`ai_breakdown.against_title`), so nobody reads it as a match for
   * something else. A candidate already on a role is only ever scored against
   * that role.
   */
  async scoreApplicant(client, { vacancyId, applicantId, actor = {} }) {
    const applicant = await repo.getApplicant(client, applicantId);
    if (!applicant) return null;
    const openApplication = !applicant.vacancy_id;
    if (!openApplication && applicant.vacancy_id !== vacancyId) return null;
    const vacancy = await repo.findById(client, vacancyId);
    if (!vacancy) return null;
    const criteria = await repo.listCriteria(client, vacancyId);

    const result = await scoring.assess(client, { vacancy, applicant, criteria });
    if (!result) {
      throw new AppError(
        "SCORING_UNAVAILABLE",
        "The AI didn't return a usable assessment. The previous score has been kept. Try again shortly.",
        502,
      );
    }
    if (openApplication) {
      result.ai_breakdown = {
        ...(result.ai_breakdown || {}),
        // One key per line: check-response-contract.js reads jsonb keys by line.
        against_vacancy_id: vacancy.vacancy_id,
        against_title: vacancy.title || null,
      };
    }
    const row = await repo.updateApplicant(client, applicantId, { ...result, ai_scored_at: new Date() });
    const entityRef = `vacancy:${vacancyId}`;
    await audit(client, { actorUserId: actor.user_id || null, action: events.APPLICANT_SCORED, moduleKey: events.MODULE, entityRef, before: applicant, after: row });
    await candidateActivity.log(client, applicantId, {
      kind: "score", summary: `Scored by AI: ${row.ai_score}% match`, detail: { score: row.ai_score }, actor,
    });
    return row;
  },

  /**
   * Re-score everyone still in the running on this vacancy.
   *
   * WHY IT EXISTS. Criteria and the job description are what a score MEANS, and
   * both are edited after applicants have already arrived. Without this, the
   * only way to make a shortlist comparable again is to open every candidate and
   * press Score — so in practice nobody does, and the column silently mixes
   * scores taken against three different versions of the role.
   *
   * A RUN, NOT A REQUEST (15660). Each assessment is a model call of several
   * seconds, one at a time, so a popular role takes minutes: longer than a
   * browser or a proxy will hold a request open. This records the run and the
   * worker does it (`src/jobs/handlers/vacancy-score-all.js`); the page reads
   * `scoreRun` while it goes. Pressing twice returns the run already going.
   */
  async startScoreAll(client, { vacancyId, actor = {} }) {
    const vacancy = await repo.findById(client, vacancyId);
    if (!vacancy) return null;
    const going = await module.exports.scoreRun(client, vacancyId);
    if (going && going.status === "RUNNING") return { run: going, started: false };
    const total = (await repo.applicantsToScore(client, vacancyId)).length;
    if (!total) {
      throw new AppError("NOTHING_TO_SCORE", "There is nobody left to score on this role: every candidate is hired or rejected.", 422);
    }
    const run = await repo.insertScoreRun(client, {
      vacancyId, total, startedBy: await resolveActorId(client, actor.user_id || null),
    });
    // Two people pressed at the same moment: the other one's run is the run.
    if (!run) return { run: await repo.latestScoreRun(client, vacancyId), started: false };
    await audit(client, {
      actorUserId: actor.user_id || null, action: events.APPLICANT_SCORED, moduleKey: events.MODULE,
      entityRef: `vacancy:${vacancyId}`, after: { vacancy_score_run_id: run.vacancy_score_run_id, total },
    });
    return { run, started: true };
  },

  /** Where the last re-scoring got to. A run nothing has touched for a while is
   *  said to be interrupted rather than left "running" for ever. */
  async scoreRun(client, vacancyId) {
    const run = await repo.latestScoreRun(client, vacancyId);
    if (!run || run.status !== "RUNNING") return run;
    if (Date.now() - new Date(run.updated_at).getTime() < SCORE_RUN_STALE_MS) return run;
    return repo.updateScoreRun(client, run.vacancy_score_run_id, {
      scored: run.scored, failed: run.failed, status: "STOPPED", stopReason: "interrupted",
    });
  },

  /**
   * Do the run. Called by the worker, with `withClient(fn)` lending a
   * connection for one candidate at a time: the run lasts minutes and must not
   * sit on one of the tenant's few connections for all of it.
   *
   * ONE AT A TIME, DELIBERATELY: parallel model calls would spend the tenant's
   * pool and its AI budget at the same time.
   *
   * A FAILURE IS COUNTED, NOT THROWN. One unreadable CV must not abandon the
   * other forty applicants, and the page says how many of each. A pause is
   * different: every call after it would fail the same way, so the run stops
   * and says so.
   */
  async runScoreAll(withClient, { runId, actor = {} }) {
    const start = await withClient(async (client) => {
      const run = await repo.getScoreRun(client, runId);
      if (!run || run.status !== "RUNNING") return null;
      const vacancy = await repo.findById(client, run.vacancy_id);
      if (!vacancy) return null;
      const everyone = await repo.applicantsToScore(client, run.vacancy_id);
      return { run, vacancy, everyone, criteria: await repo.listCriteria(client, run.vacancy_id) };
    });
    if (!start) return null;
    const { run, vacancy, everyone, criteria } = start;
    // Scored since the run began: this is the job picking up where a lost
    // worker left off, and those reads are already paid for.
    const isDone = (a) => !!a.ai_scored_at && new Date(a.ai_scored_at) >= new Date(run.started_at);
    let scored = everyone.filter(isDone).length;
    let failed = 0;
    for (const applicant of everyone.filter((a) => !isDone(a))) {
      try {
        await withClient(async (client) => {
          const result = await scoring.assess(client, { vacancy, applicant, criteria });
          if (!result) throw new Error("the AI returned no usable assessment");
          await repo.updateApplicant(client, applicant.applicant_id, { ...result, ai_scored_at: new Date() });
        });
        scored += 1;
      } catch (err) {
        if (err && err.code === "SERVICE_PAUSED") {
          return withClient((client) => repo.updateScoreRun(client, runId, { scored, failed, status: "STOPPED", stopReason: "ai_paused" }));
        }
        failed += 1;
        logger.warn({ err, applicantId: applicant.applicant_id }, "[vacancy] re-score failed for one applicant, continuing");
      }
      await withClient((client) => repo.updateScoreRun(client, runId, { scored, failed }));
    }
    return withClient(async (client) => {
      const done = await repo.updateScoreRun(client, runId, { scored, failed, status: "DONE" });
      await audit(client, {
        actorUserId: actor.user_id || null,
        action: events.APPLICANT_SCORED,
        moduleKey: events.MODULE,
        entityRef: `vacancy:${run.vacancy_id}`,
        after: { scored, failed, total: everyone.length },
      });
      return done;
    });
  },

  /**
   * The candidate's CV, for a recruiter to READ.
   *
   * The vault's own download is gated on MOD-64 plus a per-document check —
   * correct for the document module, and wrong as the only way to open a CV:
   * a recruiter working a pipeline would need a grant over the whole document
   * vault to look at the file the candidate sent them. This serves the same
   * bytes under the recruitment grant, and only ever the CV of an applicant on
   * the vacancy in the URL, so it widens nothing else.
   */
  async applicantCv(client, { vacancyId, applicantId }) {
    const applicant = await repo.getApplicant(client, applicantId);
    if (!applicant || applicant.vacancy_id !== vacancyId) return null;
    if (!applicant.cv_vault_id) return null;
    return vault.fetchBytes(client, applicant.cv_vault_id);
  },

  /* ── The careers photograph (14720) ──
   *
   * Optional, and independent of Save: the picture is uploaded the moment it
   * is picked, like every other website image, so the editor's text fields and
   * the photograph cannot half-save each other. Nothing about it is public
   * until the role is OPEN and published — the public media route re-asserts
   * that on every request (`site_settings.media` OWNERS["vacancy-cover"]).
   */
  async setCover(client, { vacancyId, body, actor = {}, slug }) {
    const done = await siteMedia.upload(client, {
      slot: "vacancy-cover",
      ownerId: vacancyId,
      dataUrl: body.data_url,
      originalName: body.original_name,
      provenance: body.provenance,
      actor,
      slug,
    });
    return { vacancy_id: vacancyId, cover_vault_id: done.doc_id, variants: done.variants || null };
  },
  async removeCover(client, { vacancyId, actor = {} }) {
    await siteMedia.remove(client, { slot: "vacancy-cover", ownerId: vacancyId, actor });
    return { vacancy_id: vacancyId, cover_vault_id: null };
  },
  /** The photograph's bytes for the EDITOR. The public route only answers for
   *  a role that is on the careers page, and a recruiter choosing a picture for
   *  a draft must still be able to see what they chose. */
  async coverBytes(client, vacancyId) {
    const row = await repo.findById(client, vacancyId);
    if (!row || !row.cover_vault_id) return null;
    return vault.fetchBytes(client, row.cover_vault_id);
  },

  /* ── Custom scoring criteria ── */
  listCriteria: (client, vacancyId) => repo.listCriteria(client, vacancyId),
  async addCriterion(client, { vacancyId, data, actor = {} }) {
    if (!(await repo.findById(client, vacancyId))) return null;
    const row = await repo.insertCriterion(client, { ...data, vacancy_id: vacancyId });
    await audit(client, { actorUserId: actor.user_id || null, action: events.CRITERIA_CHANGED, moduleKey: events.MODULE, entityRef: `vacancy:${vacancyId}`, after: row });
    return row;
  },
  async removeCriterion(client, { vacancyId, criterionId, actor = {} }) {
    const row = await repo.deleteCriterion(client, vacancyId, criterionId);
    if (!row) return null;
    await audit(client, { actorUserId: actor.user_id || null, action: events.CRITERIA_CHANGED, moduleKey: events.MODULE, entityRef: `vacancy:${vacancyId}`, before: row });
    return row;
  },

  /* ── Interview questions ── */
  listQuestions: (client, vacancyId) => repo.listQuestions(client, vacancyId),
  async addQuestion(client, { vacancyId, data, actor = {} }) {
    if (!(await repo.findById(client, vacancyId))) return null;
    const existing = await repo.listQuestions(client, vacancyId);
    const row = await repo.insertQuestion(client, {
      ...data,
      vacancy_id: vacancyId,
      ai_generated: false,
      position: data.position ?? existing.length,
    });
    await audit(client, { actorUserId: actor.user_id || null, action: events.QUESTIONS_CHANGED, moduleKey: events.MODULE, entityRef: `vacancy:${vacancyId}`, after: row });
    return row;
  },
  async removeQuestion(client, { vacancyId, questionId, actor = {} }) {
    // The ratings go with the question (ON DELETE CASCADE), so the averages of
    // the people who had one are recounted: a headline figure with nothing
    // behind it is one a hiring decision gets defended with.
    const rated = await repo.ratedApplicantIds(client, questionId);
    const row = await repo.deleteQuestion(client, vacancyId, questionId);
    if (!row) return null;
    for (const applicantId of rated) await repo.recomputeRating(client, applicantId);
    await audit(client, { actorUserId: actor.user_id || null, action: events.QUESTIONS_CHANGED, moduleKey: events.MODULE, entityRef: `vacancy:${vacancyId}`, before: row });
    return row;
  },

  /**
   * Draft the interview set.
   *
   * REPLACES ONLY THE AI-DRAFTED ROWS NOBODY HAS RATED. A question somebody wrote themselves is
   * the one thing in the set that carries a human's judgement about this role,
   * and regenerating is an act people repeat while tuning the vacancy — losing
   * hand-written questions to it, silently, once, would be enough for nobody to
   * trust the button again. A question already rated for a candidate stays for
   * the same reason: its stars hang on it. The page asks first and says so.
   */
  async generateQuestions(client, { vacancyId, actor = {} }) {
    const vacancy = await repo.findById(client, vacancyId);
    if (!vacancy) return null;
    const criteria = await repo.listCriteria(client, vacancyId);
    const drafted = await questions.generate(client, { vacancy, criteria });
    if (!drafted.length) {
      throw new AppError(
        "GENERATION_UNAVAILABLE",
        "The AI didn't return any usable questions. Anything already on the list has been kept.",
        502,
      );
    }
    await repo.clearGeneratedQuestions(client, vacancyId);
    const kept = await repo.listQuestions(client, vacancyId); // hand-written, or already rated
    const rows = [];
    for (const [i, q] of drafted.entries()) {
      rows.push(await repo.insertQuestion(client, {
        vacancy_id: vacancyId,
        question: q.question,
        rationale: q.rationale,
        ai_generated: true,
        position: kept.length + i,
      }));
    }
    await audit(client, { actorUserId: actor.user_id || null, action: events.QUESTIONS_CHANGED, moduleKey: events.MODULE, entityRef: `vacancy:${vacancyId}`, after: { generated: rows.length, kept: kept.length } });
    return [...kept, ...rows];
  },

  /* ── Interview scorecard ── */
  listAnswers: (client, applicantId) => repo.listAnswers(client, applicantId),
  /**
   * Rate one question for one candidate, then recompute the headline star
   * rating from every rated question. Derived, never entered directly — which
   * is why there is no endpoint that sets `rating` by hand.
   */
  async rateAnswer(client, { vacancyId, applicantId, questionId, rating, notes = null, actor = {} }) {
    const applicant = await repo.getApplicant(client, applicantId);
    if (!applicant || applicant.vacancy_id !== vacancyId) return null;
    const row = await repo.upsertAnswer(client, { applicantId, questionId, rating, notes, ratedBy: actor.user_id || null });
    const overall = await repo.recomputeRating(client, applicantId);
    await audit(client, { actorUserId: actor.user_id || null, action: events.APPLICANT_RATED, moduleKey: events.MODULE, entityRef: `vacancy:${vacancyId}`, after: { applicant_id: applicantId, question_id: questionId, rating, overall } });
    return { ...row, overall_rating: overall };
  },

  /* ── Public careers ──────────────────────────────────────────────────────
   * Publishing MINTS a token; unpublishing DISCARDS it. Re-publishing therefore
   * mints a different one, and every link handed out under the old token stops
   * working — which is the correct behaviour and worth being explicit about,
   * because the alternative (a stable token that merely toggles) means a role
   * withdrawn for a reason is one boolean flip away from being live again on a
   * URL that is already in circulation. */
  async setPublished(client, { id, published, actor = {} }) {
    const before = await repo.findById(client, id);
    if (!before) return null;
    if (published && before.status !== "OPEN") {
      throw new AppError("NOT_OPEN", "Open the vacancy before publishing it to the careers page", 422);
    }
    const patch = published
      // 32 bytes of CSPRNG, base64url. The token is the ONLY credential the
      // apply endpoint accepts, so it is generated here and never derived from
      // the vacancy id, the title or anything else an outsider could enumerate.
      ? { public_token: crypto.randomBytes(32).toString("base64url"), published_at: new Date() }
      : { public_token: null, published_at: null };
    const row = await repo.update(client, id, patch);
    const entityRef = `vacancy:${id}`;
    await emitEvent(client, { eventTypeKey: events.PUBLISHED, moduleKey: events.MODULE, entityRef, actorUserId: actor.user_id || null, payload: { published } });
    // The token is a secret. `after: row` would write it into the audit trail,
    // which is broadly readable and exported — so the audit records the FACT of
    // publishing and not the credential it produced.
    await audit(client, { actorUserId: actor.user_id || null, action: events.PUBLISHED, moduleKey: events.MODULE, entityRef, after: { published, published_at: row.published_at } });
    return row;
  },
};
