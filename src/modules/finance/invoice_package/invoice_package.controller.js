// search:none — found through its invoice (final_invoice.search.js), whose page it is a tab of.
/** The supporting bills of a final invoice (MOD-51): what the page asks for. */
"use strict";
const service = require("./invoice_package.service");
const sending = require("./invoice_package.send");
const { sendContext } = require("../../operations/_shared/paper-request");
const { readUpload } = require("../../../shared/http/upload.middleware");
const { sendPdf } = require("../../../shared/http/send-pdf");
const { withApproval } = require("../../workflow/pending-approval");
const { asyncHandler, AppError } = require("../../../utils/errors");

const actor = (req) => req.user || { user_id: null };
const slugOf = (req) => (req.tenant && req.tenant.slug) || null;
const at = (req) => ({ invoiceId: req.params.id, actor: actor(req), ip: req.ip, slug: slugOf(req) });
const isId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A change, and the bills as they stand after it. */
const change = (work) => asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => work(c, req)) }));

/** The request's own way to the database, and how it gives its connection back while a PDF is made. */
const run = (req) => (fn) => req.tenantDb(fn);
const release = (req) => () => req.releaseDb && req.releaseDb();

module.exports = {
  fileReady: change((c, req) => service.fileReady(c, { dossierId: req.query.dossier_id })),
  get: asyncHandler(async (req, res) => {
    const pack = await req.tenantDb((c) => service.view(c, { invoiceId: req.params.id }));
    // Whose turn it is once the bills are approved on their own. With the invoice, the invoice says it.
    res.json({ data: await withApproval(req, pack, `invoice_package:${req.params.id}`, pack.stage === "PENDING") });
  }),
  check: change((c, req) => service.check(c, { invoiceId: req.params.id, slug: slugOf(req) })),
  documents: change((c, req) => service.documents(c, { invoiceId: req.params.id })),

  addBill: change((c, req) => service.addBill(c, { ...at(req), itemId: req.body.dictionary_item_id, docId: req.body.doc_id, amount: req.body.amount ?? null, note: req.body.note || null })),
  uploadBill: asyncHandler(async (req, res) => {
    const file = readUpload(req);
    if (!file) throw new AppError("BAD_FILE", "Choose the bill to upload.", 400);
    const b = req.body;
    res.status(201).json({ data: await req.tenantDb((c) => service.uploadBill(c, { ...at(req), itemId: b.dictionary_item_id, amount: b.amount ?? null, note: b.note || null, file })) });
  }),
  changeBill: change((c, req) => {
    const { dictionary_item_id: itemId, ...patch } = req.body;
    return service.changeBill(c, { ...at(req), itemId, docId: req.params.docId, patch });
  }),
  removeBill: change((c, req) => service.removeBill(c, { ...at(req), itemId: req.query.dictionary_item_id, docId: req.params.docId })),
  giveReason: change((c, req) => service.giveReason(c, { ...at(req), itemId: req.body.dictionary_item_id, reason: req.body.reason })),
  submit: change((c, req) => service.submit(c, at(req))),
  withdraw: change((c, req) => service.withdraw(c, at(req))),

  /** The package as it would leave today. */
  preview: asyncHandler(async (req, res) => {
    const { origin, env, slug } = await sendContext(req);
    const language = ["en", "fr"].includes(String(req.query.lang || "")) ? req.query.lang : null;
    const made = await sending.preview(run(req), { invoiceId: req.params.id, language, origin, env, slug, release: release(req) });
    await sendPdf(req, res, { pdf: made.pdf, filename: made.filename });
  }),
  sendDefaults: asyncHandler(async (req, res) => {
    const how = await sendContext(req);
    res.json({ data: await req.tenantDb((c) => sending.defaults(c, { invoiceId: req.params.id, ...how })) });
  }),
  conversations: asyncHandler(async (req, res) => {
    const how = await sendContext(req);
    res.json({ data: await req.tenantDb((c) => sending.conversations(c, { invoiceId: req.params.id, q: req.query.q, mailbox: req.query.mailbox || null, ...how })) });
  }),
  send: asyncHandler(async (req, res) => {
    const how = await sendContext(req);
    res.json({ data: await sending.send(run(req), { invoiceId: req.params.id, input: req.body, ...how, release: release(req) }) });
  }),
  /** The exact file a client was sent. */
  sentFile: asyncHandler(async (req, res) => {
    if (!isId.test(req.params.sendId)) throw new AppError("NOT_FOUND", "That file is not available", 404);
    const { buffer, filename } = await req.tenantDb((c) => sending.sentFile(c, { invoiceId: req.params.id, sendId: req.params.sendId }));
    await sendPdf(req, res, { pdf: buffer, filename, inline: false });
  }),
};
