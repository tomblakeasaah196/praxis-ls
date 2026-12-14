/**
 * The party-level action handlers shared by both masters: the 360° dossier, the
 * manual block/unblock, the verification gate, the Smart Copy conversion, the
 * non-blocking dedup check, the governed merge (§5.2), the sensitive-field
 * maker-checker approve/reject (§8), the masked-bank reveal audit (§3.5) and the
 * copy-from-origin clone (§6). Built per kind and re-exported from each master's
 * controller so the routes read `controller.merge` etc.
 */
"use strict";
const party360 = require("../party-360.service");
const lifecycle = require("../party-lifecycle.service");
const dedup = require("./dedup.service");
const merge = require("../party_merge/party_merge.service");
const changeRequest = require("./change-request.service");
const { canSeeFinancials, maskBank } = require("./confidential");
const { audit } = require("../../../shared/events/emit");
const { asyncHandler, AppError } = require("../../../utils/errors");

const actorOf = (req) => req.user || { user_id: null };

/** The register's `approve` grant, for a decision with no chain behind it. */
async function assertApproveGrant(req, moduleKey) {
  if (req.user && req.user.is_ceo) return;
  const identityCache = require("../../../shared/cache/identity-cache");
  const grants = await req.identityDb((c) => identityCache.getGrants(c, { role_ids: (req.user && req.user.role_ids) || [], module: moduleKey }));
  if (!grants.some((g) => g.can_approve === true)) {
    throw new AppError("PERMISSION_DENIED", "This approval is for someone else to decide.", 403);
  }
}
const opposite = (kind) => (kind === "client" ? "supplier" : "client");
const MODULE_KEY = { client: "MOD-03", supplier: "MOD-04" };

function makeDecide(kind) {
  return async function decideChange(req, action) {
    const actor = actorOf(req);
    const crid = req.params.crid;
    // The request must be this record's, whichever path decides it.
    const task = await req.tenantDb(async (c) => {
      const { rows } = await c.query("SELECT party_kind, party_id FROM party_change_request WHERE change_request_id = $1", [crid]);
      if (!rows[0] || rows[0].party_kind !== kind || String(rows[0].party_id) !== String(req.params.id)) {
        throw new AppError("NOT_FOUND", "Change request not found", 404);
      }
      return changeRequest.pendingTask(c, crid);
    });
    if (task && task.workflow_id) {
      const { assertMayDecide } = require("../../workflow/approval-permission");
      const { approvalActor } = require("../../workflow/workflow.controller");
      const workflow = require("../../workflow/workflow.service");
      await assertMayDecide(req, task.approval_task_id);
      const decider = await approvalActor(req);
      return req.tenantDb((c) => workflow.actApproval(c, {
        approvalTaskId: task.approval_task_id, action, note: req.body && req.body.note,
        ceoOverride: !!(req.body && req.body.ceo_override === true), actor: decider,
      }));
    }
    await assertApproveGrant(req, (changeRequest.KIND[kind] || {}).moduleKey);
    return req.tenantDb((c) => (action === "approve"
      ? changeRequest.approve(c, { kind, partyId: req.params.id, changeRequestId: crid, actor })
      : changeRequest.reject(c, { kind, partyId: req.params.id, changeRequestId: crid, note: req.body && req.body.note, actor })));
  };
}

/** Who is reading, for the Pending Approval card's per-row answers. */
const viewerOf = (req) => (req.user ? { user_id: req.user.user_id, role_ids: req.user.role_ids || [], is_ceo: req.user.is_ceo === true } : null);

function build(kind) {
  const decideChange = makeDecide(kind);
  const dossier = kind === "client" ? party360.clientDossier : party360.supplierDossier;
  return {
    dossier: asyncHandler(async (req, res) => {
      const canSee = await canSeeFinancials(req);
      res.json({ data: await req.tenantDb((c) => dossier(c, { partyId: req.params.id, canSeeFinancials: canSee, viewer: viewerOf(req) })) });
    }),
    // Invoice-level aging drill-down for the 360's Aging cards (receivables for
    // a client, payables for a supplier) — ?bucket=current|d1_30|d31_60|d61_90|d90_plus.
    agingDetail: asyncHandler(async (req, res) =>
      res.json({ data: await req.tenantDb((c) => party360.agingDetail(c, { kind, partyId: req.params.id, bucket: req.query.bucket, asOf: req.query.as_of })) })),
    // Block, Unblock and Verify (D1): anyone with the register's `edit` grant
    // raises them; in LIVE the register's approval chain decides (202), in
    // TEST they apply at once. The checks that would refuse the change run
    // when it is RAISED too, so nobody waits on an approval that cannot apply.
    block: asyncHandler(async (req, res) => {
      const actor = actorOf(req);
      const partyId = req.params.id;
      if (changeRequest.isGoverned(req.env)) {
        const data = await req.tenantDb((c) => changeRequest.raise(c, { kind, partyId, changeType: "BLOCK", payload: { reason: req.body.reason }, reason: req.body.reason, actor }));
        return res.status(data && data.pending ? 202 : 200).json({ data });
      }
      return res.json({ data: await req.tenantDb((c) => lifecycle.block(c, { kind, partyId, reason: req.body.reason, actor })) });
    }),
    unblock: asyncHandler(async (req, res) => {
      const actor = actorOf(req);
      const partyId = req.params.id;
      if (changeRequest.isGoverned(req.env)) {
        const data = await req.tenantDb((c) => changeRequest.raise(c, { kind, partyId, changeType: "UNBLOCK", actor }));
        return res.status(data && data.pending ? 202 : 200).json({ data });
      }
      return res.json({ data: await req.tenantDb((c) => lifecycle.unblock(c, { kind, partyId, actor })) });
    }),
    verify: asyncHandler(async (req, res) => {
      const actor = actorOf(req);
      const partyId = req.params.id;
      if (changeRequest.isGoverned(req.env)) {
        const data = await req.tenantDb(async (c) => {
          await lifecycle.assertVerifiable(c, { kind, partyId });
          return changeRequest.raise(c, { kind, partyId, changeType: "VERIFY", actor });
        });
        return res.status(data && data.pending ? 202 : 200).json({ data });
      }
      return res.json({ data: await req.tenantDb((c) => lifecycle.verify(c, { kind, partyId, actor })) });
    }),
    // Converts FROM the opposite kind: /clients/convert-from-supplier/:id reads a
    // supplier id and returns a draft client (Hard Rule 2).
    convert: asyncHandler(async (req, res) =>
      res.status(201).json({ data: await req.tenantDb((c) => lifecycle.convert(c, { fromKind: opposite(kind), sourceId: req.params.id, actor: actorOf(req) })) })),
    // Copy chosen sections from this converted party's linked origin (§6).
    cloneFromOrigin: asyncHandler(async (req, res) =>
      res.json({ data: await req.tenantDb((c) => lifecycle.cloneFromOrigin(c, { kind, targetId: req.params.id, sections: req.body.sections, actor: actorOf(req) })) })),

    // Non-blocking duplicate detection (§5.1). `excludeId` (the record being
    // edited) is dropped so the 360 does not flag a party as its own duplicate.
    dedupeCheck: asyncHandler(async (req, res) =>
      res.json({ data: await req.tenantDb((c) => dedup.findDuplicates(c, { kind, input: req.body, excludeId: req.body.exclude_id || null })) })),

    // Governed merge (§5.2). CEO/Admin (`approve`) at the route. In LIVE the
    // merge is written as a PENDING change request that a SECOND authorizer
    // approves (maker-checker); in TEST/sandbox it runs directly.
    mergePreview: asyncHandler(async (req, res) =>
      res.json({ data: await req.tenantDb((c) => merge.mergePreview(c, { kind, survivorId: req.body.survivor_id, loserId: req.body.loser_id })) })),
    merge: asyncHandler(async (req, res) => {
      const actor = actorOf(req);
      const { survivor_id: survivorId, loser_id: loserId } = req.body;
      if (changeRequest.isGoverned(req.env)) {
        const data = await req.tenantDb(async (c) => {
          await merge.mergePreview(c, { kind, survivorId, loserId });
          // The reason names both records (audit A-04), never two ids.
          return changeRequest.raise(c, { kind, partyId: survivorId, changeType: "MERGE", payload: { survivor_id: survivorId, loser_id: loserId }, actor });
        });
        return res.status(data && data.pending ? 202 : 200).json({ data });
      }
      const data = await req.tenantDb((c) => merge.merge(c, { kind, survivorId, loserId, actor }));
      return res.json({ data });
    }),

    // A decision from the 360's Pending Approval card (D1). A request on the
    // register's chain is decided THROUGH the chain, exactly as Control ·
    // Approvals decides it: the step's role (or the approve grant), never the
    // requester, the next step opened or the change applied. A request whose
    // chain was deleted is decided on the record, with the approve grant.
    approveChange: asyncHandler(async (req, res) => res.json({ data: await decideChange(req, "approve") })),
    rejectChange: asyncHandler(async (req, res) => res.json({ data: await decideChange(req, "reject") })),

    // Masked-bank reveal (§3.5) — finance/CEO only; the reveal is audited on the
    // immutable ledger (who / when / which account) and returns the unmasked
    // number for that ONE account, never the whole list.
    revealBank: asyncHandler(async (req, res) => {
      const canSee = await canSeeFinancials(req);
      if (!canSee) throw new AppError("FORBIDDEN", "You do not have finance visibility to reveal bank details.", 403);
      const data = await req.tenantDb(async (c) => {
        const { rows } = await c.query(
          `SELECT bank_account_id, ${kind}_id AS party_id, beneficiary_name, bank_name, account_number, iban, swift_bic
             FROM ${kind}_bank_account WHERE bank_account_id = $1`,
          [req.params.bankId],
        );
        const row = rows[0];
        if (!row || String(row.party_id) !== String(req.params.id)) throw new AppError("NOT_FOUND", "Bank account not found", 404);
        await audit(c, {
          actorUserId: actorOf(req).user_id || null, action: `${kind}.bank_revealed`, moduleKey: MODULE_KEY[kind],
          entityRef: `${kind}:${req.params.id}`, isSensitive: true,
          metadata: { bank_account_id: row.bank_account_id, bank_name: row.bank_name || null },
        });
        return { bank_account_id: row.bank_account_id, account_number: row.account_number, iban: row.iban, swift_bic: row.swift_bic, revealed: true };
      });
      res.json({ data });
    }),
  };
}

module.exports = {
  viewerOf, build, maskBank, assertApproveGrant, makeDecide };
