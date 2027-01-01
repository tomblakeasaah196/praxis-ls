"use strict";
/**
 * The GET of a record whose paper is approved after the fact: a trip, a repair,
 * goods in, a stock count (SIG-08). Its page is the record AND the place its
 * approver answers, so it carries both:
 *
 *   paper     where the approval of its paper stands, or null when it needs none
 *             (`fact-papers.standing`: OPEN, WAITING, REFUSED, APPROVED, UNSENT).
 *   approval  while it waits: whose turn it is and whether the reader may answer
 *             (`withApproval`), what `<WorksheetActions approval>` takes.
 *
 *   get: pageOf(service.read, "WORK_ORDER", "Work order"),
 *
 * The route in front keeps its own permission: this reads, and decides nothing.
 */
const { asyncHandler, AppError } = require("../../utils/errors");
const { refOf } = require("../../services/signatures/paper-rules");

async function withPaper(req, row, docType, id) {
  // Required here: both modules reach back into the ones this is called from.
  const factPapers = require("../../modules/vault/document_signature/fact-papers");
  const { withApproval } = require("../../modules/workflow/pending-approval");
  const paper = await req.tenantDb((c) => factPapers.standing(c, docType, id));
  return withApproval(req, { ...row, paper }, refOf(docType, id), Boolean(paper) && paper.state === "WAITING");
}

/** The controller's `get`: the record as its page shows it, or a 404 that names it. */
const pageOf = (read, docType, label) => asyncHandler(async (req, res) => {
  const row = await req.tenantDb((c) => read(c, req.params.id));
  if (!row) throw new AppError("NOT_FOUND", `${label} not found`, 404);
  res.json({ data: docType ? await withPaper(req, row, docType, req.params.id) : row });
});

module.exports = { withPaper, pageOf };
