/**
 * One supplier invoice as its own page shows it (APP-51), and the answer only
 * that page gives: refusing one that was sent for approval with no chain.
 */
"use strict";
const service = require("./supplier_invoice.service");
const repo = require("./supplier_invoice.repo");
const events = require("./supplier_invoice.events");
const { DRAFTS } = require("./supplier_invoice.rules");
const decisions = require("../../../services/workflow/decisions");
const { refusalOf } = require("../../../services/workflow/refusal");
const { assertNoPendingChain } = require("../../../services/workflow/pending-guard");
const { lockForPost } = require("../../../services/documents/lock-document");
const { atomically } = require("../../../shared/db/tx");
const { audit } = require("../../../shared/events/emit");
const { AppError } = require("../../../utils/errors");

const ref = (id) => "supplier_invoice:" + id;

/**
 * The invoice with its lines, and what its list says of it: what it comes to
 * before it is posted, what it still owes, its order. `standing` is where one
 * not posted yet is with its approval (the list calls it `approval`, which on a
 * page is whose turn it is), and `refusal` why it came back.
 */
async function get(client, id) {
  const bill = await service.get(client, id);
  if (!bill) return null;
  const [{ approval: standing = null, ...listed }] = await service.list(client, { supplier_invoice_id: id, limit: 1 });
  const back = DRAFTS.includes(bill.status) && standing && !standing.waiting;
  return { ...listed, ...bill, standing, refusal: back ? await refusalOf(client, ref(id)) : null };
}

/**
 * Refused by whoever may post it, when no chain decides: a draft again, with the
 * reason, to be corrected and sent again. It could only be posted before, so the
 * request stayed on their list whatever they thought of it.
 */
const refuse = (client, { supplierInvoiceId: id, reason, actor = {} }) => atomically(client, async () => {
  const because = String(reason || "").trim();
  if (!because) throw new AppError("REASON_REQUIRED", "Say why this invoice is refused.", 422, { reason: ["required"] });
  const bill = await lockForPost(client, "supplier_invoice", id, DRAFTS, "This invoice has already been posted.");
  await assertNoPendingChain(client, ref(id), { viaChain: false, what: "supplier invoice" });
  const closed = await decisions.settle(client, ref(id), { approved: false, actor, note: because });
  if (!closed) throw new AppError("NOT_WAITING", "Nobody asked for the approval of this invoice.", 422);
  const updated = await repo.update(client, id, { status: "DRAFT" });
  await audit(client, {
    actorUserId: actor.user_id || null, action: events.REJECTED, moduleKey: events.MODULE, entityRef: ref(id),
    before: { status: bill.status }, after: { status: "DRAFT", reason: because },
  });
  return updated;
});

module.exports = { get, refuse };
