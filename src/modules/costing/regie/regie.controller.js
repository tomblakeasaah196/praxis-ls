// search:none — régie advances are worked from the Régie register by period and holder, and their cash requests are found by number.
"use strict";
const service = require("./regie.service");
const { asyncHandler, AppError } = require("../../../utils/errors");
const { readUpload } = require("../../../shared/http/upload.middleware");
const { sendList } = require("../../../shared/http/paged");
const actor = (req) => req.user || { user_id: null };
const holder = (req) => (req.user && req.user.user_id) || null;

module.exports = {
  list: asyncHandler(async (req, res) => sendList(res, await req.tenantDb((c) => service.list(c, req.query)))),

  watchlist: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.watchlist(c, req.query)) })),

  // Self-scoped: the holder id comes from the authenticated session, NOT from
  // req.query, so this endpoint cannot be aimed at another holder's float.
  mine: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.mine(c, req.user && req.user.user_id, req.query)) })),

  // The holder's own advance (TRX-73). The holder is ALWAYS the session's
  // user; the service refuses, as not found, an advance that is not theirs.
  mineCashBoxes: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.cashBoxes(c)) })),
  mineGet: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.mineGet(c, holder(req), req.params.id)) })),
  mineProof: asyncHandler(async (req, res) => {
    const r = await req.tenantDb((c) => service.mineProof(c, holder(req), {
      advanceId: req.params.id, dossierId: (req.body && req.body.dossier_id) || null,
      file: readUpload(req), slug: req.tenant && req.tenant.slug, actor: actor(req),
    }));
    res.status(201).json({ data: r });
  }),
  // A receipt or returned cash the holder declares (15570). Posts nothing.
  mineClaim: asyncHandler(async (req, res) => {
    const b = req.body;
    const r = await req.tenantDb((c) => service.mineClaim(c, holder(req), {
      advanceId: req.params.id, kind: b.kind, amount: b.amount, dossierId: b.dossier_id || null,
      proofVaultId: b.proof_vault_id || null, treasuryAccountId: b.treasury_account_id || null,
      memo: b.memo || null, actor: actor(req), ip: req.ip,
    }));
    res.status(201).json({ data: r });
  }),
  // Finance's decision on a declaration (15570).
  confirmClaim: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.confirmClaim(c, {
      claimId: req.params.claimId, entryDate: req.body.entry_date || null, accountAmount: req.body.account_amount ?? null,
      actor: actor(req), ip: req.ip,
    })) })),
  returnClaim: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.returnClaim(c, {
      claimId: req.params.claimId, reason: req.body.reason, actor: actor(req), ip: req.ip,
    })) })),

  get: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => service.get(c, req.params.id));
    if (!row) throw new AppError("NOT_FOUND", "Régie advance not found", 404);
    res.json({ data: row });
  }),

  retire: asyncHandler(async (req, res) => {
    const b = req.body;
    const r = await req.tenantDb((c) => service.retire(c, {
      advanceId: req.params.id, kind: b.kind, dossierId: b.dossier_id, amount: b.amount,
      proofVaultId: b.proof_vault_id, memo: b.memo, entityId: b.entity_id,
      entryDate: b.entry_date,
      actor: actor(req), ip: req.ip,
    }));
    res.status(201).json({ data: r });
  }),

  kpis: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.kpis(c, req.query)) })),

  returnCash: asyncHandler(async (req, res) => {
    const b = req.body;
    const r = await req.tenantDb((c) => service.returnCash(c, {
      advanceId: req.params.id, amount: b.amount, accountAmount: b.account_amount ?? null, treasuryAccountId: b.treasury_account_id,
      entryDate: b.entry_date, memo: b.memo, actor: actor(req), ip: req.ip,
    }));
    res.status(201).json({ data: r });
  }),

  query: asyncHandler(async (req, res) => {
    const r = await req.tenantDb((c) => service.query(c, {
      advanceId: req.params.id, reason: req.body.reason, actor: actor(req), ip: req.ip,
    }));
    res.json({ data: r });
  }),

  writeOff: asyncHandler(async (req, res) => {
    const b = req.body;
    const r = await req.tenantDb((c) => service.writeOff(c, {
      advanceId: req.params.id, amount: b.amount, memo: b.memo, entityId: b.entity_id,
      entryDate: b.entry_date,
      actor: actor(req), ip: req.ip,
    }));
    res.json({ data: r });
  }),

  unage: asyncHandler(async (req, res) => {
    const b = req.body;
    const r = await req.tenantDb((c) => service.unage(c, {
      advanceId: req.params.id, reason: b.reason, entryDate: b.entry_date,
      actor: actor(req), ip: req.ip,
    }));
    res.json({ data: r });
  }),

  ageDue: asyncHandler(async (req, res) => {
    const b = req.body;
    const r = await req.tenantDb((c) => service.ageDue(c, {
      entityId: b.entity_id, entryDate: b.entry_date,
      actor: actor(req), ip: req.ip,
    }));
    res.json({ data: r });
  }),
};
