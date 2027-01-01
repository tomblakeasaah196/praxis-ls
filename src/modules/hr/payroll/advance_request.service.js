/**
 * An employee asks for a salary advance, and signs for it (MOD-17 / 14810).
 *
 * ── THE OWNER'S WORDS ──────────────────────────────────────────────────────
 *
 * "Can an employee make a request for advance on his end and HR just
 * validates? At request level it comes from him with his signature at once."
 * (3 Dec 2026), and, asked when the employee signs: "When they ask".
 *
 * ── THE FLOW ───────────────────────────────────────────────────────────────
 *
 *   requestMine   the employee states the amount, the months and the first
 *                 month. The request is numbered and AWAITING_SIGNATURE; its
 *                 agreement exists and can be read before anything is signed.
 *   signMine      the employee applies their saved signature (My Signature,
 *                 14800), with their name stamp if they have one and tick it,
 *                 and confirms with their fingerprint or face (signing-proof).
 *                 The agreement is sealed with those marks and the request is
 *                 REQUESTED. HR is told.
 *   approve       HR validates. The deduction plan is created from the signed
 *                 schedule with the agreement as its legal basis (ASSIGNMENT)
 *                 and its evidence, so it carries no legal warning anywhere.
 *   decline       HR refuses, with a reason. The employee's signature is
 *                 revoked, so the agreement verifies as void.
 *   cancelMine    the employee withdraws before HR decides; same revocation.
 *
 * ── WHY THE SIGNATURE IS THE EMPLOYEE'S AND THE DECISION IS NOT A SEAL ────
 *
 * Code du travail art. 75(1)(c): an advance may be taken back from pay only
 * under the employee's own voluntary assignment. The signature on the page has
 * to be theirs, from their own session; HR's approval is a decision about that
 * agreement, recorded on the request (decided_by, decided_at) and in the audit,
 * not a second signature on the employee's undertaking.
 */
"use strict";
const decisions = require("../../../services/workflow/decisions");
const { delivery: approvalDelivery } = require("../../../services/workflow/notify-approvals");
const repo = require("./advance_request.repo");
const advances = require("./salary_advance.service");
const doc = require("./advance_request.document");
const { isolated } = require("./payslip.seal");
const { monthLabel } = require("./payroll.posting");
const { assertNotOwn } = require("../../../shared/rbac/own-record");
const { atomically } = require("../../../shared/db/tx");
const { audit, emitEvent, resolveActorId } = require("../../../shared/events/emit");
const { moneyText } = require("../../../shared/text/figures");
const paperLanguage = require("../../../services/documents/paper-language");
const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");
const { companyToday } = require("../../../services/documents/numbering.service");

const MODULE = "MOD-17";
const EVENTS = {
  REQUESTED: "payroll.advance_requested",
  APPROVED: "payroll.advance_request_approved",
  DECLINED: "payroll.advance_request_declined",
  CANCELLED: "payroll.advance_request_cancelled",
};
const SIGN_REASON = "REPAYMENT_AGREED";
const OPEN = ["AWAITING_SIGNATURE", "REQUESTED"];
const ref = (id) => `salary_advance_request:${id}`;

/** This month where the company works, as YYYY-MM. Payroll periods are calendar months. */
const thisMonth = async (client, entityId = null) => (await companyToday(client, entityId)).slice(0, 7);

/** What a screen reads: the row, the agreement's verify code, and its schedule. */
function present(r) {
  if (!r) return null;
  const { formatCode } = require("../../../services/signatures/tokens");
  const s = doc.scheduleFor({
    amount: r.amount, instalments: r.instalments,
    firstPeriodCode: r.first_period_code, instalmentAmount: r.instalment_amount,
  });
  const { verify_code: code, ...rest } = r;
  return {
    ...rest,
    last_instalment_amount: s.last_instalment_amount,
    last_period_code: s.last_period,
    verify_code: code ? formatCode(code) : null,
    agreement_ref: doc.agreementRef(r.salary_advance_request_id),
  };
}

/** The request, if it is this employee's; a stranger's reads as not found. */
async function ownRequest(client, id, actor) {
  const employeeId = actor && actor.employee_id;
  if (!employeeId) throw new AppError("NO_EMPLOYEE", "No employee record on this account", 422);
  const r = await repo.get(client, id);
  if (!r || String(r.employee_id) !== String(employeeId)) {
    throw new AppError("NOT_FOUND", "No such advance request for you", 404);
  }
  return r;
}

/* ── Notifications: best-effort. The decision is the fact; the bell is not. ── */

async function tellHr(client, r) {
  try {
    const notifications = require("../../notification/notification.service");
    const nrepo = require("../../notification/notification.repo");
    const ids = await nrepo.recipientsWithPermission(client, MODULE, "approve");
    await notifications.notifyMany(client, ids, {
      eventTypeKey: EVENTS.REQUESTED,
      category: "approvals",
      title: `${r.employee_name} asked for a salary advance`,
      body: `${moneyText(r.amount, r.currency)} over ${r.instalments} month${Number(r.instalments) === 1 ? "" : "s"}, signed. It needs your approval.`,
      fr: { body: `${moneyText(r.amount, r.currency || "XAF", "fr")} sur ${r.instalments} mois. La demande est signée et attend votre accord.` },
      about: { person: r.employee_name },
      entityRef: ref(r.salary_advance_request_id),
      url: "/hr/payroll?tab=deductions",
      // The approval push contract: high urgency, one banner per request,
      // email when no device took it (notify-approvals.delivery).
      ...approvalDelivery(client, ref(r.salary_advance_request_id)),
    });
  } catch (err) {
    logger.warn({ err: err && err.message, request_id: r.salary_advance_request_id }, "advance request: HR could not be notified");
  }
}

async function tellEmployee(client, r, { eventTypeKey, title, body, fr }) {
  try {
    const { rows } = await client.query(
      "SELECT user_id FROM app_user WHERE employee_id = $1 AND status = 'ACTIVE'",
      [r.employee_id],
    );
    const notifications = require("../../notification/notification.service");
    await notifications.notifyMany(client, rows.map((x) => x.user_id), {
      eventTypeKey,
      category: "approvals",
      title,
      body,
      fr,
      entityRef: ref(r.salary_advance_request_id),
      url: "/workspace/my-hr?tab=pay",
      ...approvalDelivery(client, ref(r.salary_advance_request_id)),
    });
  } catch (err) {
    logger.warn({ err: err && err.message, request_id: r.salary_advance_request_id }, "advance request: the employee could not be notified");
  }
}

/** Revoke the employee's signature on the agreement: it no longer binds them. */
async function voidAgreement(client, id, { actor, reason }) {
  const signatures = require("../../vault/document_signature/document_signature.service");
  return signatures.supersedeAll(client, { entityRef: doc.agreementRef(id), actor, reason });
}

/* ── The employee's side (My HR) ──────────────────────────────────────── */

async function mine(client, employeeId) {
  if (!employeeId) return [];
  return (await repo.list(client, { employeeId })).map(present);
}

/** One page of the caller's own requests, with the total (My HR, Pay). */
async function minePage(client, employeeId, q = {}) {
  if (!employeeId) return { rows: [], total: 0 };
  const { rows, total } = await repo.pageFor(client, employeeId, q);
  return { rows: rows.map(present), total };
}

async function requestMine(client, { data, actor = {} }) {
  const employeeId = actor.employee_id;
  if (!employeeId) throw new AppError("NO_EMPLOYEE", "No employee record on this account", 422);

  // The field message is what My HR prints, on its own (errMsg shows a 422's
  // field messages, not its headline), so each one carries its own reason.
  if (String(data.first_period_code) < (await thisMonth(client))) {
    throw new AppError("VALIDATION_ERROR", "The first deduction cannot be in a month that has passed", 422, {
      first_period_code: ["The first deduction cannot be in a month that has passed. Choose this month or a later one."],
    });
  }
  const schedule = doc.scheduleFor({
    amount: data.amount, instalments: data.instalments, firstPeriodCode: data.first_period_code,
  });
  if (schedule.last_instalment_amount <= 0) {
    throw new AppError("VALIDATION_ERROR", "This amount is too small for that many months", 422, {
      instalments: ["This amount is too small to spread over that many months. Choose fewer months."],
    });
  }

  const open = await repo.openFor(client, employeeId);
  if (open) {
    throw new AppError(
      "ADVANCE_REQUEST_OPEN",
      open.status === "AWAITING_SIGNATURE"
        ? "You already have an advance request waiting for your signature. Sign it or withdraw it first."
        : "You already have an advance request waiting for HR. Withdraw it first to ask for a different amount.",
      409,
      { salary_advance_request_id: open.salary_advance_request_id, status: open.status },
    );
  }
  const who = await repo.employeeSnapshot(client, employeeId);
  if (!who) throw new AppError("NO_EMPLOYEE", "No employee record on this account", 422);

  const id = await atomically(client, async () => {
    let number = null;
    if (who.entity_id) {
      const numbering = require("../../../services/documents/numbering.service");
      ({ number } = await numbering.allocate(client, { moduleKey: "MOD-17-ADV", entityId: who.entity_id, date: await companyToday(client, who.entity_id) }));
    }
    const createdBy = await resolveActorId(client, actor.user_id);
    const newId = await repo.insert(client, {
      doc_number: number,
      employee_id: employeeId,
      entity_id: who.entity_id || null,
      employee_name: who.full_name,
      staff_no: who.staff_no || null,
      employer_name: who.employer_name || null,
      currency: data.currency || "XAF",
      amount: Number(data.amount),
      instalments: schedule.instalments,
      instalment_amount: schedule.instalment_amount,
      first_period_code: data.first_period_code,
      created_by: createdBy,
    });
    await audit(client, {
      actorUserId: createdBy, action: "salary_advance_request.created", moduleKey: MODULE, entityRef: ref(newId),
      after: { amount: Number(data.amount), instalments: schedule.instalments, first_period_code: data.first_period_code },
    });
    return newId;
  });
  return present(await repo.get(client, id));
}

/**
 * Sign the agreement with Apply My Signature, as a payslip's receipt is signed
 * (payslip.seal acknowledge). `proof` is what signing-proof.fromRequest produced
 * from the body (passkey, password or emailed code); `marks` is the employee's
 * own My Signature, loaded by the controller from the session's user
 * (my_signature.service forSigning), never from the body.
 *
 * No saved signature is refused BEFORE the proof is settled, so a fingerprint
 * is never spent on a signature that cannot be made.
 */
async function signMine(client, { id, marks = null, addNameStamp = false, proof, language = null, actor = {}, ip = null, userAgent = null }) {
  const r = await ownRequest(client, id, actor);
  if (r.status !== "AWAITING_SIGNATURE") {
    throw new AppError("ALREADY_SIGNED", "This request has already been signed", 409, { status: r.status });
  }
  if (!marks || !marks.signature || !marks.signature.image) {
    throw new AppError(
      "NO_SIGNATURE_ON_FILE",
      "You have not set up your signature yet. Add it on My Signature, then sign again.",
      422,
      { settings_route: "/workspace/my-signature" },
    );
  }
  const entityRef = doc.agreementRef(id);
  const signingProof = require("../../vault/document_signature/signing-proof.service");
  const signatures = require("../../vault/document_signature/document_signature.service");
  const vault = require("../../vault/document_vault/document_vault.service");
  // The language the employee read and signed in (B-09): their screen's, sent
  // with the signature. A client that sends none signed what the server would
  // have shown them, which is their contract's language.
  // A company that writes its staff papers in one language has them signed in it.
  const only = await paperLanguage.fixed(client, doc.DOC_TYPE);
  const signedLanguage = only || doc.asLang(language) || (await doc.readerLanguage(client, r.employee_id));

  await atomically(client, async () => {
    // The vault row first, as a placeholder the render fills in later: the
    // signature records which document it was made on, and the deduction HR
    // creates points its evidence at this same row (capture keeps one per ref).
    await vault.capture(client, { entityRef, docType: doc.DOC_TYPE, status: "PENDING", actor });
    const settled = await signingProof.settle(client, { actor, docType: doc.DOC_TYPE, entityRef, proof });
    await signatures.signInternal(client, {
      entityRef,
      docType: doc.DOC_TYPE,
      presetCode: "DRAWN",
      signReason: SIGN_REASON,
      marks,
      applyMySignature: true,
      addNameStamp: Boolean(addNameStamp),
      // The employee's own undertaking: they have no company seal to give, so
      // a type that requires the seal for the issuer never asks it of them.
      receipt: true,
      actor,
      ip,
      userAgent,
      settled,
    });
    const moved = await repo.transition(client, id, {
      from: ["AWAITING_SIGNATURE"],
      patch: { status: "REQUESTED", signed_at: new Date().toISOString(), signed_language: signedLanguage || null },
    });
    if (!moved) throw new AppError("ALREADY_SIGNED", "This request has already been signed", 409);
    await emitEvent(client, {
      eventTypeKey: EVENTS.REQUESTED, moduleKey: MODULE, entityRef: ref(id), actorUserId: actor.user_id || null,
      payload: { amount: Number(r.amount), instalments: r.instalments },
    });
    // On the Approvals list and in Awaiting Me until HR decides it. HR is told
    // by tellHr below, after the commit, in this module's own words.
    await decisions.open(client, {
      entityRef: ref(id), moduleKey: MODULE, label: "Salary advance request",
      requestedBy: actor.user_id || null, amountXaf: Number(r.amount) || null, notify: false,
    });
    await audit(client, {
      actorUserId: await resolveActorId(client, actor.user_id), action: EVENTS.REQUESTED, moduleKey: MODULE,
      entityRef: ref(id), before: { status: r.status }, after: { status: "REQUESTED" },
    });
  });
  await tellHr(client, r);
  return present(await repo.get(client, id));
}

async function cancelMine(client, { id, actor = {} }) {
  const r = await ownRequest(client, id, actor);
  if (!OPEN.includes(r.status)) {
    throw new AppError("INVALID_TRANSITION", "Only a request HR has not decided can be withdrawn", 409, { status: r.status });
  }
  await atomically(client, async () => {
    const moved = await repo.transition(client, id, { from: OPEN, patch: { status: "CANCELLED" } });
    if (!moved) throw new AppError("INVALID_TRANSITION", "HR decided this request while you were withdrawing it", 409);
    if (r.status === "REQUESTED") await voidAgreement(client, id, { actor, reason: "Withdrawn by the employee" });
    await decisions.cancel(client, ref(id));
    await audit(client, {
      actorUserId: await resolveActorId(client, actor.user_id), action: EVENTS.CANCELLED, moduleKey: MODULE,
      entityRef: ref(id), before: { status: r.status }, after: { status: "CANCELLED" },
    });
  });
  return present(await repo.get(client, id));
}

/* ── HR's side (Payroll › Deductions) ─────────────────────────────────── */

async function list(client, q = {}) {
  return (await repo.list(client, { status: q.status || null, employeeId: q.employee_id || null })).map(present);
}

async function get(client, id) {
  return present(await repo.get(client, id));
}

/**
 * Approve: the signed schedule becomes a deduction plan, with the agreement as
 * its legal basis and its evidence. Nothing about the plan is retyped by HR, so
 * what payroll recovers is what the employee signed for.
 */
async function approve(client, { id, actor = {} }) {
  const r = await repo.get(client, id);
  if (!r) throw new AppError("NOT_FOUND", "Advance request not found", 404);
  if (r.status === "AWAITING_SIGNATURE") {
    throw new AppError("NOT_SIGNED", "The employee has not signed this request yet", 409, { status: r.status });
  }
  if (r.status !== "REQUESTED") {
    throw new AppError("INVALID_TRANSITION", "This request has already been decided", 409, { status: r.status });
  }
  // The agreement names the months. Approving after the first one has passed
  // would recover on a schedule the employee never signed.
  if (String(r.first_period_code) < (await thisMonth(client, r.entity_id))) {
    throw new AppError(
      "ADVANCE_REQUEST_STALE",
      "The first deduction month on this agreement has passed. Decline it and ask the employee to request again.",
      409,
      { first_period_code: r.first_period_code },
    );
  }
  const own = await assertNotOwn(client, {
    actor, employeeId: r.employee_id, moduleKey: MODULE, action: "approve",
    message: "You cannot approve your own advance. Ask somebody else who approves payroll.",
  });
  const { formatCode } = require("../../../services/signatures/tokens");
  const vault = require("../../vault/document_vault/document_vault.service");
  const number = r.doc_number || String(r.salary_advance_request_id).slice(0, 8).toUpperCase();

  let payment = null;
  await atomically(client, async () => {
    const agreement = await vault.getByRef(client, doc.agreementRef(id));
    const plan = await advances.create(client, {
      data: {
        employee_id: r.employee_id,
        entity_id: r.entity_id || undefined,
        kind: "ADVANCE",
        amount: Number(r.amount),
        instalments: r.instalments,
        instalment_amount: Number(r.instalment_amount),
        first_period_code: r.first_period_code,
        legal_basis: "ASSIGNMENT",
        legal_ref: r.verify_code ? `${number} · ${formatCode(r.verify_code)}` : number,
        legal_verified_on: await companyToday(client, r.entity_id),
        evidence_document_id: agreement ? agreement.doc_id : null,
      },
      actor,
      signedRequest: true,
    });
    const decidedBy = await resolveActorId(client, actor.user_id);
    const moved = await repo.transition(client, id, {
      from: ["REQUESTED"],
      patch: {
        status: "APPROVED", salary_advance_id: plan.salary_advance_id,
        decided_by: decidedBy, decided_at: new Date().toISOString(),
      },
    });
    // Somebody else decided it in the meantime: this throw rolls the plan back.
    if (!moved) throw new AppError("INVALID_TRANSITION", "This request has already been decided", 409);
    await emitEvent(client, {
      eventTypeKey: EVENTS.APPROVED, moduleKey: MODULE, entityRef: ref(id), actorUserId: actor.user_id || null,
      payload: { salary_advance_id: plan.salary_advance_id },
    });
    // Off the Approvals list. The employee is told by tellEmployee below.
    await decisions.settle(client, ref(id), { approved: true, actor, notifyRequester: false });
    await audit(client, {
      actorUserId: decidedBy, action: EVENTS.APPROVED, moduleKey: MODULE, entityRef: ref(id),
      before: { status: "REQUESTED" }, after: { status: "APPROVED", salary_advance_id: plan.salary_advance_id, ...(own ? { own_record: true } : {}) },
    });
    payment = await askFinance(client, plan.salary_advance_id, actor);
  });
  await tellEmployee(client, r, { eventTypeKey: EVENTS.APPROVED, ...approvedNotice(r, "en"), fr: approvedNotice(r, "fr") });
  return { ...present(await repo.get(client, id)), payment };
}

/**
 * Approving an advance asks Finance for the money in the same step (PAY-06): it
 * used to create the deduction only, and payroll took back money nobody had
 * paid. A request that cannot be raised (a numbering rule missing, say) does
 * not undo the approval: the answer says why, the deduction reads Not Paid Yet,
 * and Request Payment is beside it.
 */
async function askFinance(client, advanceId, actor) {
  const cashRequest = require("../../costing/cash_request/cash_request.service");
  try {
    const cr = await isolated(client, () => cashRequest.requestPayment(client, {
      sourceKind: "SALARY_ADVANCE", sourceId: advanceId, actor, inTransaction: true,
    }));
    return { cash_request_id: cr.cash_request_id, doc_number: cr.doc_number, status: cr.status, error: null };
  } catch (err) {
    logger.error({ err, salary_advance_id: advanceId }, "advance request: approved, but its payment request could not be raised");
    return { cash_request_id: null, doc_number: null, status: null, error: err instanceof AppError ? err.message : "The payment request could not be raised." };
  }
}

/**
 * The approval as its employee reads it, the month in words (PAY-32). Both
 * languages are stored; their screen and their phone show their own (WSP-03).
 * @french:keep both languages are written here
 */
function approvedNotice(r, lang) {
  const amount = moneyText(r.amount, r.currency, lang);
  const month = monthLabel(r.first_period_code, lang);
  return lang === "fr"
    ? { title: "Votre avance sur salaire est approuvée", body: `${amount}. Elle sera reprise sur votre paie comme convenu, à partir de ${month}, une fois qu'elle vous aura été versée.` }
    : { title: "Your salary advance was approved", body: `${amount}. It will be taken back from your pay as you agreed, from ${month}, once it has been paid to you.` };
}

async function decline(client, { id, reason, actor = {} }) {
  const why = String(reason || "").trim();
  if (!why) {
    throw new AppError("VALIDATION_ERROR", "Say why the advance is declined", 422, { reason: ["Say why the advance is declined. The employee will read this."] });
  }
  const r = await repo.get(client, id);
  if (!r) throw new AppError("NOT_FOUND", "Advance request not found", 404);
  if (!OPEN.includes(r.status)) {
    throw new AppError("INVALID_TRANSITION", "This request has already been decided", 409, { status: r.status });
  }
  await atomically(client, async () => {
    const decidedBy = await resolveActorId(client, actor.user_id);
    const moved = await repo.transition(client, id, {
      from: OPEN,
      patch: { status: "DECLINED", decline_reason: why, decided_by: decidedBy, decided_at: new Date().toISOString() },
    });
    if (!moved) throw new AppError("INVALID_TRANSITION", "This request has already been decided", 409);
    if (r.status === "REQUESTED") await voidAgreement(client, id, { actor, reason: `Declined: ${why}` });
    await emitEvent(client, {
      eventTypeKey: EVENTS.DECLINED, moduleKey: MODULE, entityRef: ref(id), actorUserId: actor.user_id || null,
      payload: { reason: why },
    });
    await decisions.settle(client, ref(id), { approved: false, actor, note: why, notifyRequester: false });
    await audit(client, {
      actorUserId: decidedBy, action: EVENTS.DECLINED, moduleKey: MODULE, entityRef: ref(id),
      before: { status: r.status }, after: { status: "DECLINED", decline_reason: why },
    });
  });
  await tellEmployee(client, r, {
    eventTypeKey: EVENTS.DECLINED, title: "Your salary advance was declined", body: why,
    fr: { title: "Votre avance sur salaire est refusée", body: why },
  });
  return present(await repo.get(client, id));
}

/**
 * Which printing of the agreement a reader asked for (B-09, 3 Dec 2026).
 *
 * `lang` is 'en', 'fr' or nothing. Nothing means the language that
 * was signed, once it is signed: that is the copy with legal force, and the
 * owner's decision is that a later download defaults to it. Before signing it
 * means the server's own default (the contract's language, then the entity's).
 *
 * `master` is true only for the signed agreement in its signed language. That
 * render is the one kept in the vault, as the deduction's evidence and the
 * artifact the signature attests to. Every other printing (a translation, the
 * anything before signing) is a copy rendered and kept nowhere. There is no
 * printing in both languages (LNG-01): a `lang` of anything but en or fr means
 * the default.
 */
function printing(r, lang, only = null) {
  const signed = Boolean(r.signed_at) && r.status !== "AWAITING_SIGNATURE";
  const signedLanguage = doc.asLang(r.signed_language);
  // One language for the company's staff papers: no other printing is offered,
  // and one signed before that stays in the language it was signed in.
  const asked = only ? null : doc.asLang(lang);
  const master = signed && (asked === null || asked === signedLanguage);
  return {
    master,
    // The language the page is rendered in: the one asked for, else the signed one.
    language: asked || signedLanguage,
    signedLanguage,
  };
}

/** The request, as the reader is allowed to see it: the employee their own,
 *  HR any (the route has already checked its `view` grant). */
async function readable(client, { id, actor, own }) {
  const r = own ? await ownRequest(client, id, actor) : await repo.get(client, id);
  if (!r) throw new AppError("NOT_FOUND", "Advance request not found", 404);
  return r;
}

/**
 * The agreement's PDF, rendered now so it carries every seal it has. `own`
 * checks that the caller is the employee; HR reads through its `view` grant.
 * `language` is the printing asked for; see `printing`.
 */
async function agreementPdf(client, { id, actor = {}, own = false, language = null, origin = null, env = "live" }) {
  const r = await readable(client, { id, actor, own });
  const { generate } = require("../../documents/template/template.service");
  const p = printing(r, language, await paperLanguage.fixed(client, doc.DOC_TYPE));
  const number = r.doc_number || String(id).slice(0, 8).toUpperCase();
  const base = { docType: doc.DOC_TYPE, recordId: id, actor, origin, env, language: p.language };
  const shown = p.language;
  if (p.master) {
    const vault = require("../../vault/document_vault/document_vault.service");
    const out = await paperLanguage.inLanguage(p.signedLanguage, () => generate(client, base));
    const { buffer } = await vault.fetchBytes(client, out.doc_id);
    return { buffer, number, language: shown, signed_language: p.signedLanguage };
  }
  const out = await generate(client, { ...base, store: false });
  return { buffer: out.buffer, number, language: out.language || shown, signed_language: p.signedLanguage };
}

/**
 * The agreement as HTML, for reading on screen (B-08).
 *
 * The PDF is a headless browser launched per render: seconds, every time, with
 * nothing on the screen while it ran, which is why "Read the Full Agreement"
 * took several clicks before anything opened. Reading it needs none of that.
 * This is the same template, the same data and the same seals, rendered as the
 * HTML the PDF would be printed from, in milliseconds, and kept nowhere.
 */
async function agreementView(client, { id, actor = {}, own = false, language = null, origin = null, env = "live" }) {
  const r = await readable(client, { id, actor, own });
  const { preview } = require("../../documents/template/template.service");
  const kit = require("../../../services/documents/templates/kit");
  const p = printing(r, language, await paperLanguage.fixed(client, doc.DOC_TYPE));
  // A sandbox copy says so, as its PDF does (template.service.generate, G2).
  const watermark = kit.watermarkFor(client, null);
  const out = await paperLanguage.inLanguage(p.master ? p.signedLanguage : null, () => preview(client, {
    docType: doc.DOC_TYPE,
    recordId: id,
    origin,
    env,
    language: p.language,
    config: watermark ? { watermark } : null,
  }));
  return {
    html: out.html,
    language: out.language,
    signed_language: p.signedLanguage,
  };
}

module.exports = {
  EVENTS, mine, minePage, requestMine, signMine, cancelMine, list, get, approve, decline, agreementPdf, agreementView, present,
};
