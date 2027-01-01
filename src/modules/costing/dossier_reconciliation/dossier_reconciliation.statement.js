"use strict";
/**
 * THE STATEMENT (Q19, RECONCILIATION_ENGINEERING_GUIDE §6.4).
 *
 * The whole programme exists to close a conversation, and this is the closed
 * conversation made paper: what was budgeted, what actually happened, why the
 * difference, and the documents that prove it. The legacy print engine could
 * never be asked for it, and the questionnaire's sign-off on it (Q19) was
 * given with three conditions this file keeps:
 *
 *   1. It carries variance REASONS and the per-line proof list — a statement
 *      showing −12 000 with no sentence explaining it generates the email
 *      asking why. Both live in `statementData`, so the PDF and the xlsx say
 *      exactly the same thing (one model, two renderings — and not the legacy's
 *      failure mode, the legacy's print_versus_email_bodies divergence).
 *   2. It vaults under a STABLE entity_ref — one row per settled round,
 *      re-rendered in place — because renderPdfFromData's timestamped ref is
 *      built for one-shot contracts, and a per-download vault row per click
 *      of the export button is a vault nobody can read.
 *   3. Dates print dd/mm/yyyy, by the kit (§6.4: ON PAPER means paper).
 *
 * The render + store goes through pdf.renderAndStore → the vault, which means
 * the stored content_hash is the master's (§6.6) and nothing here keeps its
 * own copy.
 */

const repo = require("./dossier_reconciliation.repo");
const events = require("./dossier_reconciliation.events");
const service = require("./dossier_reconciliation.service");
const registry = require("../../../services/documents/templates/registry");
const templateSvc = require("../../documents/template/template.service");
const pdf = require("../../../services/pdf.service");
const spreadsheet = require("../../../services/spreadsheet");
const smartcomm = require("../../smartcomm/smartcomm.service");
const { isSandboxClient } = require("../../smartcomm/smartcomm.env");
const { emitEvent, audit } = require("../../../shared/events/emit");
const { decimalsOf } = require("../../../shared/finance/currency-decimals");
const { inFrancs } = require("./dossier_reconciliation.rules");
const { AppError } = require("../../../utils/errors");
const k = require("../../../services/documents/templates/kit");
const { moneyText } = require("../../../shared/text/figures");

const MODULE = events.MODULE;
const DOC = "RECONCILIATION_STATEMENT";
const ref = (id) => `dossier_reconciliation:${id}`;
/** Loaded when a paper is made: the signature engine reads it back through its template. */
const signedPaper = () => require("../../vault/document_signature/signed_paper.service");

/* ════════════════════ ONE MODEL, TWO RENDERINGS ══════════════════════════ */

/**
 * The settlement of the round the sheet is in, whose paper is then the one to
 * show. Opened again, a file is in a new round, and the paper of the last one
 * no longer says what its figures say.
 */
const settledRound = (sheet) => (sheet.settlements || []).find((s) => s.revision === (sheet.revision || 1)) || null;

/**
 * The statement's data, in the shape the template and the xlsx read it.
 *
 * This is a projection over `sheetFor` — never a second query for the numbers
 * — because the one thing worse than no statement is a statement that
 * disagrees with the screen the operator just read. Derived once, twice
 * rendered.
 */
async function statementData(client, { dossierId, dossierHeader = null }) {
  const sheet = await service.sheetFor(client, { dossierId });
  const head = dossierHeader || (await repo.dossierHeader(client, dossierId));
  if (!head) throw new AppError("NOT_FOUND", "Operations file not found", 404);

  const names = await repo.userNames(client, [sheet.submitted_by, sheet.settled_by]);

  const number = `REC-${head.ref || "file"}-r${sheet.revision || 1}`;
  const settled = settledRound(sheet);

  const lines = (sheet.lines || []).map((l) => ({
    costing_line_id: l.costing_line_id,
    item_code: l.item_code,
    label: l.label,
    budget_ttc: l.budget_ttc,
    disbursed: l.disbursed,
    actual_ttc: l.actual_ttc,
    variance: l.variance,
    variance_reason: l.variance_reason,
    spent_on: l.spent_on,
    justification_required: l.justification_required,
    // The proofs are named, not just counted, because "3 documents" is a number
    // and "port-invoice.pdf" is a thing.
    proofs: (l.documents || []).map(proofName),
    documents: (l.documents || []).map((d) => ({
      doc_id: d.doc_id,
      label: proofName(d),
      uploaded_by: d.uploaded_by_name || null,
      uploaded_at: d.uploaded_at || null,
      doc_status: d.doc_status || null,
    })),
  }));

  // The three grades as SENTENCES: the numbers are on the page already, what a
  // reader needs is which question each verdict answers (Q17). Each in both
  // languages, for the paper picks its own.
  const g = sheet.grades || {};
  const money = (v, lang) => moneyText(v, sheet.currency || "XAF", lang);
  const said = (fr, en) => ({ fr, en });
  const { spent_above_cash: above, spent_unpaid: unpaid } = sheet.totals;
  const findings = [];
  if (g.execution) {
    const over = -sheet.totals.variance;
    const missing = sheet.totals.reasons_missing;
    findings.push({
      question: said("Le budget a-t-il été tenu ?", "Did we execute to plan?"),
      answer: g.execution.key === "PENDING"
        ? said("Pas encore : aucune dépense réelle n'est saisie.", "Not yet: no actual cost is recorded.")
        : g.execution.key === "WITHIN_BUDGET"
          ? said(`Oui, ${money(sheet.totals.variance, "fr")} de moins que le budget.`, `Yes, ${money(sheet.totals.variance, "en")} under the budget.`)
          : said(
            `Non, ${money(over, "fr")} de plus que le budget. ${missing ? `Le motif manque encore sur ${missing} ${missing > 1 ? "lignes" : "ligne"}.` : "Le motif de chaque écart est donné."}`,
            `No, ${money(over, "en")} over the budget. ${missing ? `The reason is still missing on ${missing} ${missing > 1 ? "lines" : "line"}.` : "The reason for each difference is given."}`,
          ),
    });
  }
  if (g.accountability) {
    const { key, amount } = g.accountability;
    const cash = !(sheet.totals.disbursed > 0)
      ? said("Aucun argent n'est encore sorti pour ce dossier.", "No cash has left for this file yet.")
      : key === "ACCOUNTED"
        ? above > 0
          ? said(`Oui, et ${money(above, "fr")} ont été dépensés au-delà des espèces remises, payés par l'agent.`, `Yes, and ${money(above, "en")} was spent above the cash given, paid by the officer.`)
          : said("Oui : ce qui n'a pas été dépensé a été rendu.", "Yes: what was not spent was handed back.")
        : key === "UNCONFIRMED"
          ? said(`${money(amount, "fr")} ont été versés en espèces, et personne n'a confirmé à quoi ils ont servi.`, `${money(amount, "en")} was paid out in cash, and nobody has confirmed what it was spent on.`)
          : said(`Il reste ${money(amount, "fr")} à justifier.`, `${money(amount, "en")} is still to account for.`);
    findings.push({
      question: said("L'argent décaissé est-il justifié ?", "Is the cash accounted for?"),
      answer: !(unpaid > 0) ? cash : said(
        `${cash.fr} ${money(unpaid, "fr")} n'entrent pas en comptabilité : aucune demande de décaissement ne les couvre.`,
        `${cash.en} ${money(unpaid, "en")} does not go into the books: no payment request covers it.`,
      ),
    });
  }
  /*
   * The third question, "Did the file make money?", is NOT printed when it has
   * an answer. This paper is stored in the vault and posted to the file's
   * conversation, where people whose role hides margins (Operations, by default)
   * read it; the screen can mask a figure per reader and a PDF cannot. Whoever
   * may see the margin reads it on the sheet.
   */
  if (g.margin && g.margin.key === "NO_QUOTE") {
    findings.push({
      question: said("Le dossier a-t-il rapporté ?", "Did the file make money?"),
      answer: said("Aucun devis accepté sur ce dossier : la question ne se pose pas.", "No accepted quotation on the file, so the question does not arise."),
    });
  }

  return {
    number,
    date: new Date().toISOString().slice(0, 10),
    dossier_ref: head.ref || null,
    dossier_title: head.title || null,
    entity_id: head.entity_id || null,
    reconciliation_id: sheet.reconciliation_id,
    status: sheet.status,
    status_words: wordsFor(sheet.status),
    revision: sheet.revision || 1,
    settled_at: sheet.status === "SETTLED" ? (settled || sheet).settled_at : null,
    currency: sheet.currency || "XAF",
    exchange_rate_to_xaf: sheet.exchange_rate_to_xaf,
    party_ref: head.client_id || null,
    party: {
      name: head.client_name || "",
      lines: [head.client_niu && `NIU ${head.client_niu}`, head.client_rccm && `RCCM ${head.client_rccm}`].filter(Boolean),
    },
    service: { fr: head.service_fr || head.service_en || null, en: head.service_en || head.service_fr || null },
    lines,
    totals: {
      budget_ttc: sheet.totals.budget_ttc,
      disbursed: sheet.totals.disbursed,
      actual_ttc: sheet.totals.actual_ttc,
      variance: sheet.totals.variance,
      returned: sheet.totals.returned,
      // Spent beyond the cash paid out: nothing is left to account for.
      outstanding: Math.max(0, sheet.totals.outstanding),
      spent_above_cash: above,
      spent_unpaid: unpaid,
    },
    findings,
    prepared_by_name: sheet.submitted_by ? names.get(sheet.submitted_by) || null : null,
    prepared_at: sheet.submitted_at || null,
    settled_by_name: sheet.status === "SETTLED" && sheet.settled_by ? names.get(sheet.settled_by) || null : null,
    statement_doc_id: settled ? settled.statement_doc_id : null,
  };
}

/** The statement of one reconciliation, as the document engine and the signature over it read it. */
async function record(client, reconciliationId) {
  const { rows } = await client.query("SELECT dossier_id FROM dossier_reconciliation WHERE reconciliation_id = $1", [reconciliationId]);
  if (!rows[0]) return null;
  const data = await statementData(client, { dossierId: rows[0].dossier_id });
  return { entity_id: data.entity_id, data };
}

/** As the sheet names it: the uploader's note, else the file they sent. Where the vault keeps it (doc_9a15….pdf) says nothing. */
const proofName = (d) =>
  d.note || d.original_name || (d.storage_path ? String(d.storage_path).split("/").pop().split("?")[0] : null) || "document";

/** What the vault says of a proof, in its library's own words. */
const PROOF_STATUS = {
  PENDING: { fr: "À vérifier", en: "Pending" },
  VERIFIED: { fr: "Vérifié", en: "Verified" },
  REJECTED: { fr: "Rejeté", en: "Rejected" },
  ARCHIVED: { fr: "Archivé", en: "Archived" },
};

const wordsFor = (status) => ({
  OPEN: { fr: "Ouvert", en: "Open" },
  SUBMITTED: { fr: "À solder", en: "To settle" },
  SETTLED: { fr: "Soldé", en: "Settled" },
  REJECTED: { fr: "Renvoyé", en: "Sent back" },
}[status] || null);

/* ════════════════════════ RENDER — PDF via the kit ═══════════════════════ */

/**
 * Render the statement PDF and store it in the vault under a STABLE ref.
 *
 * `renderPdfFromData` stamps a timestamped ref — right for a one-shot
 * contract, wrong here: a settled round re-renders in place, and two hundred
 * downloads must be two hundred reads of ONE row, not two hundred rows. The
 * template.service seam (resolveCfg + watermarkFor) and the pdf seam
 * (renderAndStore) are both used, so the letterhead, the sandbox watermark
 * rule and the content-hash discipline are the documents module's own, not
 * re-derived here.
 *
 * `entityRef`: `reconciliation_statement:<reconId>:rev<N>` when a
 * reconciliation exists; a dossier-scoped draft ref when none does yet —
 * the draft preview is still a real PDF, it simply cannot be mistaken for a
 * settled one.
 *
 * Settled and signed (SIG-08): the signed file, made once under
 * `reconciliation_statement:<reconId>`, the name its signature goes by.
 */
async function statementPdf(client, { dossierId, actor = {}, language = null, origin = null, env = "live" }) {
  const data = await statementData(client, { dossierId });
  const signed = data.status === "SETTLED"
    ? await signedPaper().filed(client, { docType: DOC, recordId: data.reconciliation_id, actor, origin, env }) : null;
  if (signed) return signed;
  const tpl = registry.get(DOC);
  const { cfg, entity } = await templateSvc.resolveCfg(client, DOC, data.entity_id, null, { language });
  // G2 — the sandbox watermark rule is template.service's, not the caller's.
  cfg.watermark = k.watermarkFor(client, cfg.watermark);
  const html = tpl.build(data, cfg, entity, null);
  const stamp = Date.now();
  const entityRef = data.reconciliation_id
    ? `${DOC.toLowerCase()}:${data.reconciliation_id}:rev${data.revision}`
    : `${DOC.toLowerCase()}:${dossierId}:draft`;
  const key = `documents/${DOC}/${data.number}-${stamp}.pdf`;
  return pdf.renderAndStore(client, { html, key, entityRef, docType: DOC, actor });
}

/* ════════════════════════ RENDER — xlsx for the audit ════════════════════ */

/**
 * The same rows, tabulated for whoever reconciles against the ledger by hand.
 * Two sheets: the cover IS the statement (the spreadsheet service stamps the
 * generated-at and the brand), the data sheet carries one row per budget
 * line with the reason and the proofs — the three conditions of Q19 again.
 */
async function statementXlsx(client, { dossierId, registrationNumbers = false } = {}) {
  const data = await statementData(client, { dossierId });
  // The language of the PDF beside it, by the same answer (the one language the
  // company allows for these papers, else the Studio's, else the entity's): in
  // the entity's alone, an English reader got a French workbook. `registrationNumbers`
  // (PR-04) is the requester's MOD-01 view grant, resolved by the controller:
  // the xlsx cover is an export, so its RCCM/NIU lines obey the tax boundary.
  const { cfg } = await templateSvc.resolveCfg(client, DOC, data.entity_id, null, {});
  const language = cfg.language === "fr" ? "fr" : "en";
  const ctx = { ...(await spreadsheet.resolveContext(client, { entityId: data.entity_id, registrationNumbers })), language };
  const fr = language === "fr";
  const H = (f, e) => (fr ? f : e);

  const lines = {
    name: fr ? "Rapprochement" : "Reconciliation",
    columns: [
      { key: "line", header: H("Ligne", "Line") },
      { key: "budget_ttc", header: H("Budget (TTC)", "Budget (VAT Included)"), format: "money", currency: data.currency },
      { key: "disbursed", header: H("Décaissé", "Disbursed"), format: "money", currency: data.currency },
      { key: "actual_ttc", header: H("Réel (TTC)", "Actual (VAT Included)"), format: "money", currency: data.currency },
      { key: "variance", header: H("Écart", "Variance"), format: "money", currency: data.currency },
      { key: "spent_on", header: H("Dépensé le", "Spent on"), format: "date" },
      { key: "reason", header: H("Raison de l'écart", "Variance reason"), width: 42 },
      { key: "proofs", header: H("Justificatifs", "Proof documents"), width: 42 },
    ],
    rows: data.lines.map((l) => ({
      line: [l.item_code ? `${l.item_code} · ` : "", l.label].join(""),
      budget_ttc: l.budget_ttc,
      disbursed: l.disbursed,
      actual_ttc: l.actual_ttc,
      variance: l.variance,
      spent_on: l.spent_on || null,
      reason: l.variance_reason || "",
      proofs: l.proofs.join("; "),
    })),
    totals: {
      line: "Total",
      budget_ttc: data.totals.budget_ttc,
      disbursed: data.totals.disbursed,
      actual_ttc: data.totals.actual_ttc,
      variance: data.totals.variance,
    },
  };

  const proofs = {
    name: fr ? "Justificatifs" : "Proofs",
    columns: [
      { key: "line", header: H("Ligne", "Line") },
      { key: "document", header: H("Document", "Document") },
      { key: "uploaded_by", header: H("Déposé par", "Uploaded by") },
      { key: "uploaded_at", header: H("Déposé le", "Uploaded on"), format: "date" },
      { key: "status", header: H("Statut", "Status") },
    ],
    rows: data.lines.flatMap((l) =>
      l.documents.map((d) => ({
        line: [l.item_code ? `${l.item_code} · ` : "", l.label].join(""),
        document: d.label,
        uploaded_by: d.uploaded_by || "",
        uploaded_at: d.uploaded_at || null,
        status: PROOF_STATUS[d.doc_status] ? H(PROOF_STATUS[d.doc_status].fr, PROOF_STATUS[d.doc_status].en) : "",
      })),
    ),
  };

  const summary = {
    name: fr ? "Synthèse" : "Summary",
    columns: [
      { key: "label", header: H("Intitulé", "Item") },
      { key: "value", header: H("Valeur", "Value") },
    ],
    rows: [
      { label: H("Dossier", "File"), value: data.dossier_ref || "" },
      { label: H("Client", "Client"), value: data.party.name },
      { label: H("Service", "Service"), value: fr ? (data.service.fr || "") : (data.service.en || "") },
      { label: H("Statut", "Status"), value: data.status_words ? H(data.status_words.fr, data.status_words.en) : data.status },
      { label: H("Révision", "Revision"), value: String(data.revision) },
      { label: H("Écart", "Variance"), value: String(data.totals.variance) },
      { label: H("Rendu", "Handed back"), value: String(data.totals.returned) },
      { label: H("Reste à justifier", "Still to account for"), value: String(data.totals.outstanding) },
      ...(data.totals.spent_above_cash > 0 ? [{ label: H("Dépensé au-delà des espèces remises, payé par l'agent", "Spent above the cash given, paid by the officer"), value: String(data.totals.spent_above_cash) }] : []),
      ...(data.totals.spent_unpaid > 0 ? [{ label: H("Non comptabilisé : aucune demande de décaissement ne le couvre", "Not in the books: no payment request covers it"), value: String(data.totals.spent_unpaid) }] : []),
    ],
  };

  const buffer = await spreadsheet.buildWorkbook({
    context: ctx,
    cover: true,
    sheets: [summary, lines, proofs],
  });
  return { buffer, filenameBase: data.number, context: ctx };
}

/* ═══════════════ GOOD FAITH CONSEQUENCE — after the commit ═══════════════ */

/**
 * The render that belongs to a settlement. Called AFTER the settle commit —
 * two hundred download-button clicks must not be able to roll back a
 * committed 581=0, and a hiccup in the paper must not undo the posting
 * (CLASS G, ERROR_HANDLING: post-commit best-effort, warn loudly, carry on).
 *
 * `require`ing the statement module lazily inside settle keeps the module
 * graph one-way (statement→service), and lets the settlement tests mock this
 * module without puppeteer ever being touched.
 */
async function statementForSettlement(client, { dossierId, actor = {}, origin = null, env = "live" }) {
  const doc = await statementPdf(client, { dossierId, actor, origin, env });
  // The SETTLED row exists by now; bindSettlementStatement only fills a NULL
  // — two settlements of the same revision can't both win a ref the history
  // has already taken (write-once, see the repo's comment).
  const sheet = await service.sheetFor(client, { dossierId });
  if (sheet.reconciliation_id === null || sheet.reconciliation_id === undefined) return doc;
  await repo.bindSettlementStatement(client, {
    reconciliationId: sheet.reconciliation_id,
    revision: sheet.revision,
    docId: doc.doc_id,
  });
  return doc;
}

/* ═══════════════════════════ SEND — Smart Comms (Q19) ════════════════════ */

/**
 * Post the statement to the file's Smart Comms conversation, with the PDF
 * attached by VAULT ID — the attachment is a pointer, not a copy, because
 * the vault is the master and a second byte-identical copy is not a second
 * document, it is the same document with two desks.
 *
 * Channel choice (owner answer Q19): prefer the dossier channel — the
 * statement announces the closed conversation to whoever follows the file —
 * and let the sender pick a DIRECT message instead. This function resolves
 * exactly one destination and says which it used.
 */
async function sendStatement(client, { dossierId, actor, ip, note, target = "channel", userId = null }) {
  // Chat is real in both modes (smartcomm/smartcomm.env.js), and a TEST
  // statement is a TEST document: real colleagues must not receive practice
  // paperwork, and the real chat cannot point at a file in the TEST vault.
  // Said before anything is rendered, so a refused send leaves nothing behind.
  if (isSandboxClient(client)) {
    throw new AppError("COMMS_LIVE_ONLY", "In TEST, a statement is not posted in Smart Comms: its conversations are real in both modes", 409);
  }
  const header = await repo.forDossier(client, dossierId);
  if (!header) throw new AppError("NOT_FOUND", "Nothing has been recorded on this file yet", 404);
  const dossierHead = await repo.dossierHeader(client, dossierId);

  // Render — reuses the settled render when one is on the record, mints
  // otherwise. The vault is the source of the attachment either way.
  const sheet = await service.sheetFor(client, { dossierId });
  const settled = settledRound(sheet);
  const doc = settled && settled.statement_doc_id
    ? { doc_id: settled.statement_doc_id }
    : await statementPdf(client, { dossierId, actor });

  // ── Destination ────────────────────────────────────────────────────────
  let channel = null;
  if (target === "direct") {
    if (!userId) throw new AppError("VALIDATION_ERROR", "user_id is required for a direct message", 422);
    channel = await smartcomm.createChannel(client, {
      // member_ids lists the OTHER member(s) — the actor is enrolled as OWNER
      // by createChannel itself, and the DIRECT dedupe triggers on exactly one.
      data: { kind: "DIRECT", member_ids: [userId] },
      actor,
    });
  } else {
    channel = await smartcomm.findDossierChannel(client, { dossierId });
    if (!channel) {
      const dossier = await repo.dossierHeader(client, dossierId);
      channel = await smartcomm.createChannel(client, {
        data: { kind: "DOSSIER", dossier_id: dossierId, name: `${dossier ? dossier.ref : "File"}: reconciliation`, member_ids: [actor.user_id].filter(Boolean) },
        actor,
      });
    }
  }

  const body = note && note.trim()
    ? note.trim()
    : `Reconciliation statement ${dataNumber(dossierHead, sheet)}: ${(wordsFor(sheet.status) || { en: String(sheet.status) }).en.toLowerCase()}.`;
  const message = await smartcomm.postMessage(client, {
    groupId: channel.group_id || channel.comms_group_id,
    body,
    attachments: [{
      attachment_kind: "VAULT",
      vault_id: doc.doc_id,
      filename: `${dataNumber(dossierHead, sheet)}.pdf`,
      content_type: "application/pdf",
    }],
    actor,
  });

  await emitEvent(client, {
    eventTypeKey: events.STATEMENT_SENT, moduleKey: MODULE,
    actorUserId: actor.user_id || null,
    entityRef: ref(header.reconciliation_id),
    payload: {
      dossier_ref: dataNumber(dossierHead, sheet),
      doc_id: doc.doc_id, group_id: channel.group_id || channel.comms_group_id,
      amount_xaf: inFrancs(sheet.totals.actual_ttc, sheet.exchange_rate_to_xaf, await decimalsOf(client, "XAF")),
    },
  });
  await audit(client, {
    actorUserId: actor.user_id || null, action: events.STATEMENT_SENT, moduleKey: MODULE,
    entityRef: ref(header.reconciliation_id),
    after: { doc_id: doc.doc_id, group_id: channel.group_id || channel.comms_group_id, target },
    ip,
  });

  return {
    doc_id: doc.doc_id,
    group: channel,
    message_id: message.message_id || message.comms_message_id,
    message,
    target,
  };
}

const dataNumber = (dossierHead, sheet) =>
  `REC-${(dossierHead && dossierHead.ref) || "file"}-r${(sheet && sheet.revision) || 1}`;

module.exports = {
  statementData, record, statementPdf, statementXlsx, statementForSettlement, sendStatement,
};
