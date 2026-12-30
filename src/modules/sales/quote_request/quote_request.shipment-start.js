/**
 * The client's shipment answers at acceptance (end-to-end test 17/12/2026,
 * row E2E-37; owner answer 12; migration 15580).
 *
 * On the quotation link, after signing, the client may say when the cargo is
 * ready and who to call at pickup and at delivery. Every answer is optional
 * and the file opens whether or not they give any.
 *
 * ── TWO ORDERS, ONE RESULT ──────────────────────────────────────────────────
 *
 * The file is opened by the win, which runs from the outbox a moment after
 * the acceptance; the answers come from the page a moment after that, or
 * before it. So the answers are kept on the REQUEST (`shipment_start`), and:
 *
 *   answers first   the win copies them onto the file as it opens it
 *                   (`applyToFile`, called from quote_request.win.js);
 *   file first      `save` finds the file on the request and writes them now.
 *
 * Either way the file ends with the same five values, and a second delivery
 * of either step writes the same values again.
 */
"use strict";

const { shipmentStart } = require("@praxis/shared");
const { audit } = require("../../../shared/events/emit");
const { logger } = require("../../../config/logger");

/** The answers as the file's columns: only the ones given. */
function columnsOf(answers) {
  const out = {};
  for (const k of shipmentStart.FIELDS) {
    const v = answers ? answers[k] : undefined;
    if (v !== undefined && v !== null && v !== "") out[k] = v;
  }
  return out;
}

/** Write the answers onto an open file. Returns the columns written. `outsider`: the client is giving them now. */
async function applyToFile(client, { dossierId, answers, actor = {}, outsider = false }) {
  const cols = columnsOf(answers);
  if (!dossierId || !Object.keys(cols).length) return {};
  const fileRepo = require("../../operations/operations_file/operations_file.repo");
  await fileRepo.update(client, dossierId, cols);
  await audit(client, {
    actorUserId: actor.user_id || null, outsider, action: "dossier.shipment_start", moduleKey: "MOD-29",
    entityRef: `dossier:${dossierId}`, after: cols,
  });
  return cols;
}

/**
 * Keep the client's answers on the request, and on its file when the file is
 * already open. `answers` has been parsed by @praxis/shared shipmentStart.
 */
async function save(client, { quoteRequestId, answers, actor = {} }) {
  const cols = columnsOf(answers);
  if (!quoteRequestId || !Object.keys(cols).length) return { saved: false, on_file: false };
  const kept = { ...cols, answered_at: new Date().toISOString() };
  const { rows } = await client.query(
    `UPDATE quote_request SET shipment_start = $2::jsonb, updated_at = now()
      WHERE quote_request_id = $1 RETURNING dossier_id`,
    [quoteRequestId, JSON.stringify(kept)],
  );
  const dossierId = rows[0] ? rows[0].dossier_id : null;
  if (!dossierId) return { saved: Boolean(rows[0]), on_file: false };
  try {
    await applyToFile(client, { dossierId, answers: cols, actor, outsider: !actor.user_id });
    return { saved: true, on_file: true };
  } catch (err) {
    // The answers stay on the request, where the file's panel can still be
    // filled from them; the client is never told their answers failed.
    logger.warn({ err, quoteRequestId, dossierId }, "[quote-request] shipment answers kept on the request, not yet on the file");
    return { saved: true, on_file: false };
  }
}

module.exports = { save, applyToFile, columnsOf };
