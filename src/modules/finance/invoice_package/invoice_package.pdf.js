/**
 * The package a client receives: ONE PDF of the invoice, the list of its bills,
 * then each bill (BIL-05, owner decision, 28/12/2026).
 *
 * ── IN TWO STEPS ────────────────────────────────────────────────────────────
 *
 *   gather  reads the database: the invoice's sheet, the list, which files
 *   bind    opens the files, prints and joins. No connection is held meanwhile:
 *           twenty scans take seconds, and others need that connection.
 *
 * ── THE LIST SAYS WHICH PAGE ────────────────────────────────────────────────
 *
 * It stands before the bills, so its own length moves them. It is printed as if
 * it were one page, and again with the right numbers when it is longer.
 *
 * ── A BILL THAT DOES NOT OPEN STOPS IT ──────────────────────────────────────
 *
 * By name. So does a package too heavy to be of use to anybody, with the
 * heaviest documents named: Finance decides which one to leave out or scan again.
 */
"use strict";

const files = require("./invoice_package.files");
const rules = require("./invoice_package.rules");
const pdfWork = require("../../../services/pdf-work");
const { AppError } = require("../../../utils/errors");

// Read when used: the document engine reaches back into the modules.
const template = () => require("../../documents/template/template.service");
const kit = () => require("../../../services/documents/templates/kit");
const registry = () => require("../../../services/documents/templates/registry");

const DOC = "INVOICE_PACKAGE";
const MB = 1024 * 1024;
/** What its files may weigh together. Beyond, nobody's mail or phone takes it. */
const LIMITS = { bytes: 80 * MB };

const megabytes = (n) => `${(n / MB).toFixed(n < 10 * MB ? 1 : 0)} MB`;
const bareName = (b) => String(b.file_name || "").replace(/\.[a-z0-9]{2,5}$/i, "").trim() || "document";

/** What the list prints: the charges the client pays back, and any other whose bill was joined. */
function listOf(back, { inv, number, date }) {
  const numbers = new Map();
  const docs = [];
  const numbered = (b, charge) => {
    if (!numbers.has(b.doc_id)) {
      numbers.set(b.doc_id, numbers.size + 1);
      docs.push({ ...b, n: numbers.get(b.doc_id), charge });
    }
    return { n: numbers.get(b.doc_id), name: bareName(b), amount: b.amount, note: b.note };
  };
  const charges = back.charges.map((c) => {
    const label = { en: c.label_en, fr: c.label_fr };
    return {
      family: c.family, label, repaid: c.repaid, billed: c.billed, reason: c.state === "EXPLAINED" ? c.reason : null,
      bills: c.bills.filter((b) => b.included).map((b) => numbered(b, label)),
    };
  }).filter((c) => c.repaid || c.bills.length);
  const others = back.others.filter((b) => b.included).map((b) => numbered(b, { en: b.charge.label_en, fr: b.charge.label_fr }));
  return {
    docs,
    data: { number, date, party: { name: inv.client_name }, file_ref: inv.dossier_ref, currency: inv.currency, count: docs.length, charges, others },
  };
}

/**
 * Everything `bind` needs. `at` is what invoice_package.service.read answered:
 * the list printed is the one that was checked, not one read again since.
 */
async function gather(client, { at, language = null, origin = null, env = "live" }) {
  const { inv, back } = at;
  const sheet = await template().documentSheet(client, { docType: "FINAL_INVOICE", recordId: inv.invoice_id, origin, language, env });
  const { cfg, entity } = await template().resolveCfg(client, DOC, inv.entity_id, null, { language: sheet.language });
  cfg.watermark = kit().watermarkFor(client, "");
  const { docs, data } = listOf(back, { inv, number: inv.doc_number, date: inv.issued_on });
  return {
    sheet, cfg, entity, docs, data, language: cfg.language === "fr" ? "fr" : "en",
    filename: template().pdfFileName(DOC, { ...data, number: inv.doc_number || inv.dossier_ref || "" }, cfg.language),
  };
}

const SAID = {
  MISSING: (n) => `${n} is missing from the library`,
  UNREADABLE: (n) => `${n} is damaged and cannot be opened`,
  PROTECTED: (n) => `${n} is protected by a password`,
  UNSUPPORTED: (n) => `${n} is a kind of file that has no pages to join`,
};

async function openAll(docs, { slug }) {
  const opened = [];
  const wrong = [];
  let total = 0;
  for (const d of docs) {
    const file = d.state === "ON_FILE" ? await files.open(d, { slug }) : { state: "MISSING" };
    if (file.state !== "OK") {
      wrong.push({ code: `FILE_${file.state}`, doc_id: d.doc_id, file_name: d.file_name });
      continue;
    }
    total += file.buffer.length;
    opened.push({ ...d, ...file });
  }
  if (wrong.length) {
    const said = wrong.map((w) => SAID[w.code.slice(5)](w.file_name || "A document")).join("; ");
    throw new AppError("PACKAGE_FILE_UNREADABLE", `The package cannot be made: ${said}. Replace it or leave it out.`, 422, { blockers: wrong });
  }
  if (total > LIMITS.bytes) {
    const heaviest = [...opened].sort((a, b) => b.buffer.length - a.buffer.length).slice(0, 3);
    throw new AppError(
      "PACKAGE_TOO_LARGE",
      `These documents weigh ${megabytes(total)} together, more than the ${megabytes(LIMITS.bytes)} a package can be. The heaviest: ${heaviest.map((d) => `${d.file_name || "a document"} (${megabytes(d.buffer.length)})`).join(", ")}. Leave one out, or upload a lighter scan.`,
      413,
      { bytes: total, limit: LIMITS.bytes, documents: heaviest.map((d) => ({ doc_id: d.doc_id, file_name: d.file_name, bytes: d.buffer.length })) },
    );
  }
  return opened;
}

/** The list with the pages each bill stands on, as a PDF. */
async function printList(plan, opened, before) {
  const tpl = registry().get(DOC);
  let own = 1;
  for (let turn = 0; ; turn += 1) {
    const at = new Map();
    let next = before + own + 1;
    for (const d of opened) {
      at.set(d.n, { from: next, to: next + d.pages - 1 });
      next += d.pages;
    }
    const placed = (list) => list.map((b) => ({ ...b, ...at.get(b.n) }));
    const data = { ...plan.data, charges: plan.data.charges.map((c) => ({ ...c, bills: placed(c.bills) })), others: placed(plan.data.others) };
    const buffer = await require("../../../services/pdf.service").renderHtml(tpl.build(data, plan.cfg, plan.entity, null));
    const pages = await pdfWork.pagesIn(buffer, "pdf");
    // Two numbers written differently can move a line to another page once, not for ever.
    if (pages === own || turn === 3) return buffer;
    own = pages;
  }
}

async function make(plan, { slug = null } = {}) {
  const fr = plan.language === "fr";
  const opened = await openAll(plan.docs, { slug });
  const invoice = await template().sheetPdf(plan.sheet);
  const number = plan.data.number || (fr ? "Facture" : "Invoice");
  const title = `${fr ? "Facture" : "Invoice"} ${plan.data.number || ""}`.trim();
  const parts = [{ file: invoice, kind: "pdf", title }];
  if (plan.data.charges.length || plan.data.others.length) {
    const list = await printList(plan, opened, await pdfWork.pagesIn(invoice, "pdf"));
    parts.push({ file: list, kind: "pdf", title: fr ? "Justificatifs" : "Supporting Bills" });
  }
  for (const d of opened) {
    const charge = d.charge[fr ? "fr" : "en"] || bareName(d);
    parts.push({ file: d.buffer, kind: d.kind, title: `${d.n}. ${charge}`, under: true, strip: `${number}  ·  ${d.n}. ${charge}` });
  }
  const out = await pdfWork.joined({ title, author: (plan.entity && plan.entity.legal_name) || "", language: plan.language, parts });
  return { pdf: out.pdf, pages: out.pages, filename: plan.filename };
}

/** One at a time: each holds every scan of a package in memory. */
let turn = Promise.resolve();
function bind(plan, how) {
  const mine = turn.then(() => make(plan, how));
  turn = mine.catch(() => { /* @silent:teardown whoever asked for it is told; the next one only waits for the end */ });
  return mine;
}

/** The documents a package holds, for the record of what was sent. */
const documentsIn = (plan) => plan.docs.map((d) => ({ doc_id: d.doc_id, n: d.n, name: bareName(d), file_name: d.file_name, label: d.charge.en || null, label_fr: d.charge.fr || null, amount: d.amount, content_hash: d.content_hash }));

module.exports = { gather, bind, listOf, documentsIn, LIMITS, DOC, megabytes, sum: rules.sum };
