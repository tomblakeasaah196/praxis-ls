// search:none — a contract is a row of an employee, read on their 360 (Contracts tab).
"use strict";
const { makeController } = require("../../../shared/crud/resource");
const { asyncHandler, AppError } = require("../../../utils/errors");
const { sendListOrPage } = require("../../../shared/http/paged");
const { sendPdf } = require("../../../shared/http/send-pdf");
const service = require("./hr_contract.service");
const repo = require("./hr_contract.repo");
const drafter = require("./hr_contract.draft");
const engine = require("./hr_contract.engine");
const signing = require("./hr_contract.sign");
const pay = require("./hr_contract.pay");
const { KIND_KEYS } = require("./library");
const signatureRepo = require("../../vault/document_signature/document_signature.repo");
const signingProof = require("../../vault/document_signature/signing-proof.service");
const mySignature = require("../../vault/my_signature/my_signature.service");
const emailWindow = require("../../mail/mail/email-window");
const { sendContext } = require("../../operations/_shared/paper-request");
const templateSvc = require("../../documents/template/template.service");
const { logger } = require("../../../config/logger");

const base = makeController(service, "Contract");
const actorOf = (req) => req.user || { user_id: null };
const origin = (req) => `${req.protocol}://${req.get("host")}`;
const DOC_TYPE = "EMPLOYMENT_CONTRACT";

/** A kind and a language from the URL, refused rather than defaulted. */
function kindAndLanguage(req) {
  const kind = String(req.params.kind || "").toUpperCase();
  const language = String(req.params.language || "").toLowerCase();
  if (!KIND_KEYS.includes(kind)) throw new AppError("NOT_FOUND", "No such contract kind", 404);
  if (language !== "en" && language !== "fr") throw new AppError("NOT_FOUND", "A template is in English or French", 404);
  return { kind, language };
}

/**
 * Render composed contract data on the tenant's letterhead. `id` is the
 * contract the data was loaded for (null for a template sample), so the
 * preview carries that contract's seals and verify block and nothing else's.
 */
async function renderPreview(c, req, { id, loaded }) {
  const out = await templateSvc.preview(c, {
    docType: DOC_TYPE,
    record: { id: id || null, data: loaded.data, entity_id: loaded.entity_id },
    language: loaded.data.language,
    origin: origin(req),
    env: req.env || "live",
  });
  return out.html;
}

/**
 * The screens show the PDF's own pages since 22/12/2026 and ask for the rest
 * without the page's HTML (`?html=0`): half a megabyte, on every pause in
 * typing. A tab opened before that still draws its preview from it.
 */
const wantsHtml = (req) => req.query.html !== "0";

/** The name a contract's file goes by, like every document's. */
const fileName = (loaded) => templateSvc.pdfFileName(DOC_TYPE, loaded.data, loaded.data.language);

/** The person's own contract, as issued: its row and its sheet. Null when it is not theirs, or still a draft. */
async function ownSheet(c, req, { html = true } = {}) {
  const row = await repo.ownedBy(c, req.params.id, req.user.employee_id);
  if (!row || row.status === "DRAFT") return null;
  const loaded = await engine.documentData(c, row.hr_contract_id, { mode: "final" });
  return { row, loaded, html: html ? await renderPreview(c, req, { id: row.hr_contract_id, loaded }) : undefined };
}

/**
 * The contract with the editor's unsaved state laid over it. A frozen one is
 * shown as issued: the editor cannot change it. Null when there is none.
 */
async function draftSheet(c, req, { html = true } = {}) {
  const row = await repo.findById(c, req.params.id);
  if (!row) return null;
  const draft = row.status === "DRAFT";
  const loaded = await engine.documentData(c, row.hr_contract_id, { mode: draft ? "draft" : "final", override: draft ? req.body : null });
  return { row, loaded, html: html ? await renderPreview(c, req, { id: row.hr_contract_id, loaded }) : undefined };
}

/** The file everybody signed, or null: once there is one, no page is drawn from the record again (SIG-03). */
async function signedPdf(c, req, row) {
  if (!row || row.status === "DRAFT") return null;
  const file = await require("../../vault/document_signature/signed_paper.service").filed(c, {
    docType: "EMPLOYMENT_CONTRACT", recordId: row.hr_contract_id, origin: origin(req), env: req.env || "live",
  });
  return file && file.buffer;
}

/** A template's unsaved wording on the sample contract. */
async function templateSheet(c, req, { html = true } = {}) {
  const { kind, language } = kindAndLanguage(req);
  const loaded = await engine.templatePreviewData(c, { kind, language, clauses: req.body.clauses, acceptance: req.body.acceptance ?? null });
  return { loaded, html: html ? await renderPreview(c, req, { id: null, loaded }) : undefined };
}

/** An answer as this reader may see it: without the pay when their role does not see salaries (PEO-07). */
const shown = async (req, data) => ((await pay.payHidden(req)) ? pay.hidePay(data) : data);

module.exports = {
  ...base,
  get: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => service.get(c, req.params.id));
    if (!row) throw new AppError("NOT_FOUND", "Contract not found", 404);
    res.json({ data: await shown(req, row) });
  }),
  create: asyncHandler(async (req, res) =>
    res.status(201).json({ data: await shown(req, await req.tenantDb((c) => service.create(c, { data: req.body, actor: actorOf(req) }))) })),
  update: asyncHandler(async (req, res) => {
    const patch = (await pay.payHidden(req)) ? pay.keepHiddenPay(req.body) : req.body;
    const row = await req.tenantDb((c) => service.update(c, { id: req.params.id, patch, actor: actorOf(req) }));
    if (!row) throw new AppError("NOT_FOUND", "Contract not found", 404);
    res.json({ data: await shown(req, row) });
  }),
  // `limit` asks for a page of engagements and their count (X-Total-Count);
  // without it the answer is every contract row, as it always was.
  list: asyncHandler((req, res) => sendListOrPage(req, res, {
    whole: async () => shown(req, await req.tenantDb((c) => service.list(c, req.query))),
    page: async () => {
      const p = await req.tenantDb((c) => service.listPage(c, req.query));
      return { ...p, rows: await shown(req, p.rows) };
    },
  })),
  mine: asyncHandler(async (req, res) => {
    const eid = req.user.employee_id;
    if (!eid) return res.json({ data: [] });
    const rows = await req.tenantDb((c) => service.list(c, { employee_id: eid }));
    // A draft is the employer's working copy, not something the person has
    // been given: My HR lists what was issued to them.
    const list = Array.isArray(rows) ? rows : (rows && rows.data) || [];
    const given = list.filter((r) => r.status !== "DRAFT");
    return res.json({ data: Array.isArray(rows) ? given : { ...rows, data: given } });
  }),

  /**
   * The person's own contract, as they read and sign it in My HR: the rendered
   * document, and whether each party has signed. Ownership is the gate.
   */
  mineOne: asyncHandler(async (req, res) => {
    const data = await req.tenantDb(async (c) => {
      const own = await ownSheet(c, req, { html: wantsHtml(req) });
      if (!own) return null;
      const { row, loaded, html } = own;
      const s = await signing.state(c, row.hr_contract_id);
      return {
        contract: {
          hr_contract_id: row.hr_contract_id, kind: row.kind, status: row.status, doc_number: row.doc_number,
          title: row.title, language: row.language, effective_on: row.effective_on, end_on: row.end_on,
        },
        acceptance: engine.plainText(loaded.data.acceptance) || null,
        html,
        signed: { company: Boolean(s.company), person: Boolean(s.person), person_at: s.person ? s.person.signed_at : null },
      };
    });
    if (!data) throw new AppError("NOT_FOUND", "No such contract for you", 404);
    res.json({ data });
  }),

  /** The same contract as its real pages (shared/http/send-pdf.js). */
  minePdf: asyncHandler(async (req, res) => {
    const own = await req.tenantDb(async (c) => {
      const sheet = await ownSheet(c, req);
      return sheet && { ...sheet, pdf: await signedPdf(c, req, sheet.row) };
    });
    if (!own) throw new AppError("NOT_FOUND", "No such contract for you", 404);
    await sendPdf(req, res, { html: own.html, pdf: own.pdf, filename: fileName(own.loaded) });
  }),

  /** The person signs their own contract (READ_APPROVED). */
  mineSign: asyncHandler(async (req, res) => {
    const proof = await signingProof.fromRequest(req);
    const marks = req.body.mark_image_b64
      ? null
      : await req.identityDb((c) => mySignature.forSigning(c, req.user.user_id));
    const data = await req.tenantDb((c) => signing.signAsPerson(c, {
      id: req.params.id, actor: actorOf(req), marks, proof,
      markImageB64: req.body.mark_image_b64 || null,
      ip: req.ip || null, userAgent: req.get("user-agent") || null,
    }));
    res.status(201).json({ data });
  }),

  /** What the "Send for Signature" question shows before anything is sent (PEO-13, 27, 39). */
  sendOptions: asyncHandler(async (req, res) => {
    const ctx = await sendContext(req);
    const offers = await emailWindow.offersFor(req, { docType: signing.DOC_TYPE });
    const data = await req.tenantDb((c) => require("./hr_contract.send").sendOptions(c, req.params.id, { ctx, offers }));
    if (!data) throw new AppError("NOT_FOUND", "Contract not found", 404);
    res.json({ data });
  }),

  /**
   * Email the person a link to sign (EMP-04). In one transaction, like the
   * signature request's own dispatch: if the email cannot be sent, nothing is
   * left half-sent and pressing again works.
   */
  sendToSign: asyncHandler(async (req, res) => {
    const { dispatcher } = require("../../vault/signature_request/signature_request.controller");
    const sending = require("./hr_contract.send");
    const choice = req.body.mail || null;
    const ctx = await sendContext(req);
    // Asked before the earlier link is replaced: a mailbox that is no longer theirs costs the person nothing.
    const into = await emailWindow.chosen({ ctx, choice, offers: await emailWindow.offersFor(req, { docType: signing.DOC_TYPE }) });
    const data = await req.tenantDb(async (c) => {
      await c.query("BEGIN");
      try {
        const out = await sending.sendToSign(c, {
          id: req.params.id, actor: actorOf(req), email: req.body.email || null, message: req.body.message || null,
          sendEmail: dispatcher(req, c, choice ? { ctx, choice, into } : null), language: (req.body && req.body.lang) || null,
          origin: origin(req), env: req.env || "live",
        });
        await c.query("COMMIT");
        return out;
      } catch (err) {
        await c.query("ROLLBACK");
        throw err;
      }
    });
    if (!data) throw new AppError("NOT_FOUND", "Contract not found", 404);
    res.status(201).json({ data });
  }),

  /** The Company signs (AGREED), with the signatory's own marks and the seal. */
  signForCompany: asyncHandler(async (req, res) => {
    const proof = await signingProof.fromRequest(req);
    const marks = await req.identityDb((c) => mySignature.forSigning(c, req.user.user_id));
    const data = await req.tenantDb((c) => signing.signForCompany(c, {
      id: req.params.id, actor: actorOf(req), marks, proof,
      ip: req.ip || null, userAgent: req.get("user-agent") || null,
    }));
    if (!data) throw new AppError("NOT_FOUND", "Contract not found", 404);
    res.status(201).json({ data: { ...data, contract: await shown(req, data.contract) } });
  }),

  /**
   * Everything the contract editor opens on, in one read: the contract, every
   * field with where its value comes from, the clauses with what moved from
   * the standard, and the review.
   */
  workspace: asyncHandler(async (req, res) => {
    const hidden = await pay.payHidden(req);
    const data = await req.tenantDb((c) => engine.workspace(c, req.params.id));
    if (!data) throw new AppError("NOT_FOUND", "Contract not found", 404);
    res.json({ data: hidden ? pay.hideWorkspace(data) : { ...data, pay_hidden: false } });
  }),

  /**
   * The live preview: the saved contract with the editor's UNSAVED state laid
   * over it, rendered on the letterhead exactly as the PDF will be, blanks
   * shown as the field they wait for. Writes nothing, so `view`.
   *
   * The review rides along, because it is a reading of the same unsaved state
   * and the editor shows both at once.
   */
  preview: asyncHandler(async (req, res) => {
    await pay.assertSeesPay(req);
    const data = await req.tenantDb(async (c) => {
      const shownNow = await draftSheet(c, req, { html: wantsHtml(req) });
      if (!shownNow) return null;
      const { loaded, html } = shownNow;
      // The fields and whether each clause applies, as this unsaved state
      // resolves them, so the Details panel's values and sources and the
      // clause list's "does not apply" follow the typing without a second read.
      const applies = {};
      for (const cl of engine.clauseStates(loaded.composed)) applies[cl.key] = cl.applies;
      return {
        html,
        review: loaded.composed.review,
        title: loaded.composed.doc.title,
        fields: engine.fieldStates(loaded.composed, loaded.row),
        applies,
      };
    });
    if (!data) throw new AppError("NOT_FOUND", "Contract not found", 404);
    res.json({ data });
  }),

  /** The same preview as its real pages. The values it can be clicked on are links in it. */
  previewPdf: asyncHandler(async (req, res) => {
    await pay.assertSeesPay(req);
    const shownNow = await req.tenantDb(async (c) => {
      const sheet = await draftSheet(c, req);
      return sheet && { ...sheet, pdf: await signedPdf(c, req, sheet.row) };
    });
    if (!shownNow) throw new AppError("NOT_FOUND", "Contract not found", 404);
    await sendPdf(req, res, { html: shownNow.html, pdf: shownNow.pdf, filename: fileName(shownNow.loaded), fieldLinks: true });
  }),

  /** Deprecated (14830): the review alone, for a bundle from before the preview carried it. */
  reviewTerms: asyncHandler(async (req, res) => {
    const data = await req.tenantDb(async (c) => {
      const row = await repo.findById(c, req.params.id);
      if (!row) return null;
      const override = row.status === "DRAFT" ? req.body : null;
      const loaded = await engine.documentData(c, row.hr_contract_id, { mode: "draft", override });
      return { review: loaded.composed.review };
    });
    if (!data) throw new AppError("NOT_FOUND", "Contract not found", 404);
    res.json({ data });
  }),

  /**
   * Draft ONE field with the model: the duties, an intern's objectives or a
   * consultant's scope (see hr_contract.draft).
   *
   * ── WHY THIS IS THREE db CALLS AND NOT ONE ──────────────────────────────
   *
   * The model call takes seconds, and this deployment runs a
   * 12-connection-per-tenant ceiling: holding a pooled connection across it
   * is how one slow provider takes the whole tenant's pool. So: read the
   * context and release, call the model with no connection held, then write
   * the field and its provenance.
   */
  draftFor: asyncHandler(async (req, res) => {
    const id = req.params.id;
    const context = await req.tenantDb(async (c) => ({
      row: await repo.context(c, id),
      sopTitles: await repo.sopTitles(c),
    }));
    if (!context.row) throw new AppError("NOT_FOUND", "Contract not found", 404);
    const row = context.row;
    if (row.status !== "DRAFT") {
      throw new AppError("CONTRACT_TEXT_FROZEN", "This contract has been issued: its wording is what the parties were given", 422);
    }
    const typed = (row.fields && typeof row.fields === "object") ? row.fields : {};
    const field = req.body.field || drafter.DRAFT_FIELD[row.kind] || null;
    if (!field) throw new AppError("NOTHING_TO_DRAFT", "This kind of document has nothing to draft", 422);

    const out = await req.tenantDb((c) => drafter.draft(c, {
      field,
      kind: row.kind,
      language: row.language || (row.entity_language === "fr" ? "fr" : "en"),
      employee_name: row.employee_name,
      job_title: row.job_title || row.employee_job_title || row.vacancy_title || null,
      department: row.department,
      reports_to: typed.reports_to || null,
      professional_category: row.professional_category,
      entity_name: row.entity_name,
      entity_country: row.entity_country,
      school_name: typed.school_name || null,
      gross_salary: row.gross_salary,
      salary_currency: row.salary_currency,
      place_of_work: row.place_of_work,
      sop_titles: context.sopTitles,
      current: req.body.current ?? typed[field] ?? null,
    }));

    if (out.value) {
      await req.tenantDb((c) => service.saveDraftedField(c, {
        id, field, value: out.value, aiGenerated: out.ai_generated, aiModel: out.ai_model, actor: actorOf(req),
      }));
    }
    res.json({ data: out });
  }),

  /* ── Contracts › Configure: the tenant's wording and defaults ─────────── */

  templates: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => engine.templates(c)) })),

  template: asyncHandler(async (req, res) => {
    const { kind, language } = kindAndLanguage(req);
    res.json({ data: await req.tenantDb((c) => engine.template(c, kind, language)) });
  }),

  saveTemplate: asyncHandler(async (req, res) => {
    const { kind, language } = kindAndLanguage(req);
    const data = await req.tenantDb(async (c) => {
      await engine.saveTemplate(c, { kind, language, clauses: req.body.clauses, acceptance: req.body.acceptance ?? null, actor: actorOf(req) });
      return engine.template(c, kind, language);
    });
    res.json({ data });
  }),

  /** Restore Standard: the tenant's copy goes, and the standard wording is used again. */
  restoreTemplate: asyncHandler(async (req, res) => {
    const { kind, language } = kindAndLanguage(req);
    const data = await req.tenantDb(async (c) => {
      await repo.deleteTemplate(c, { kind, language });
      return engine.template(c, kind, language);
    });
    res.json({ data });
  }),

  /** A template's unsaved wording on the sample contract, for the Configure page's preview. */
  templatePreview: asyncHandler(async (req, res) => {
    const data = await req.tenantDb(async (c) => {
      const { loaded, html } = await templateSheet(c, req, { html: wantsHtml(req) });
      return { html, review: loaded.review };
    });
    res.json({ data });
  }),

  /** The same sample as its real pages. */
  templatePreviewPdf: asyncHandler(async (req, res) => {
    const { loaded, html } = await req.tenantDb((c) => templateSheet(c, req));
    await sendPdf(req, res, { html, filename: fileName(loaded) });
  }),

  config: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => engine.config(c)) })),

  saveConfig: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => engine.saveConfig(c, req.body, actorOf(req))) })),

  /**
   * Everything the contract page shows besides the contract itself: where it
   * sits in its renewal chain, the employee's other contracts, and who has
   * signed it.
   *
   * One endpoint rather than four, because the page opens on all of it at
   * once and four round trips on a 12-connection-per-tenant ceiling is four
   * chances for the screen to render half-built.
   *
   * Signatures are best-effort. A contract that cannot be read is a 404; a
   * SIGNATURE LIST that cannot be read is a panel that says nothing, and
   * failing the whole page over it would take the editor down with it.
   */
  dossier: asyncHandler(async (req, res) => {
    const id = req.params.id;
    const data = await req.tenantDb(async (c) => {
      const row = await repo.context(c, id);
      if (!row) return null;
      let signatures = [];
      try {
        /* PROJECTED DOWN, not passed through. `listByRef` returns every column,
         * and two of them have no business on this page: `content_payload` is
         * the whole canonical document (the salary included) and
         * `mark_image_b64` is a base64 signature image. Shipping both to the
         * browser for a status panel is weight nobody asked for and a wider
         * disclosure than the panel needs — the page shows who signed, in what
         * capacity, when, and whether it still stands. */
        /* Both refs: `employment_contract:` is the one every signature is made
         * under (the document type, as the template service and the signing
         * engine spell it); `hr_contract:` is what this panel used to read, so
         * a seal made under it before 14830 is still listed. */
        const rows = [
          ...(await signatureRepo.listByRef(c, signing.refOf(id))),
          ...(await signatureRepo.listByRef(c, `hr_contract:${id}`)),
        ];
        signatures = rows.map((r) => ({
          signature_id: r.signature_id,
          signer_name: r.signer_name,
          signer_role: r.signer_role,
          party: r.party,
          assurance_level: r.assurance_level,
          sign_reason: r.sign_reason,
          signed_at: r.signed_at,
          revoked_at: r.revoked_at,
        }));
      } catch (err) {
        /* @silent:expected — the signature module is optional furniture on this
           page. Logged rather than swallowed so a real failure is visible,
           but the editor must still open. */
        logger.warn({ err, id }, "[hr_contract] signature list failed — panel left empty");
      }
      return { chain: await repo.chain(c, id), signatures, salary_behind: await repo.salaryBehind(c, id) };
    });
    if (!data) throw new AppError("NOT_FOUND", "Contract not found", 404);
    const hidden = await pay.payHidden(req);
    res.json({ data: hidden ? { ...data, chain: pay.hidePay(data.chain), salary_behind: null } : data });
  }),

  /**
   * Renew a contract (10708): the new DRAFT lands on top of the list, terms
   * carried over and the wording seeded afresh, ready to be checked and issued.
   */
  renewFor: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) =>
      service.renew(c, {
        id: req.params.id,
        effective_on: req.body.effective_on ?? null,
        end_on: req.body.end_on ?? null,
        actor: actorOf(req),
      }));
    if (!row) throw new AppError("NOT_FOUND", "Contract not found", 404);
    // The renewal that was already open is not a new record (PEO-10).
    res.status(row.already_renewed ? 200 : 201).json({ data: await shown(req, row) });
  }),

  /** What lapses soon — the query nothing could answer before 0700. */
  lapsing: asyncHandler(async (req, res) => {
    const days = Math.min(Math.max(Number(req.query.days) || 60, 1), 365);
    const data = await req.tenantDb(async (c) => ({
      expiring: await repo.lapsingWithin(c, { days, kind: "expiry" }),
      probation: await repo.lapsingWithin(c, { days, kind: "probation" }),
      // Gone by, and still signed: on the list until HR renews or ends them (PEO-15).
      past_end: await repo.pastEnd(c),
    }));
    res.json({ data });
  }),

  setStatus: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => service.setStatus(c, { id: req.params.id, status: req.body.status, actor: actorOf(req) }));
    if (!row) throw new AppError("NOT_FOUND", "Contract not found", 404);
    res.json({ data: await shown(req, row) });
  }),
};
