"use strict";

/**
 * MOD-30 events.
 *
 * `transit_order.created` is kept: it only ever means a draft was saved. The
 * lifecycle states added in 10692 get their own event each, so a chain can wait
 * for the moment that matters to it: SIGNED is the authorisation, LODGED is the
 * filing, and what every seeded declaration stage waits for (10693, 15757).
 */
module.exports = {
  MODULE: "MOD-30",
  CREATED: "transit_order.created",
  UPDATED: "transit_order.updated",
  // Send for Approval, and Send to Client (15754). MAIL_FAILED is the audit
  // trail's: the order went nowhere, and the page says so.
  SUBMITTED: "transit_order.submitted",
  SENT: "transit_order.sent",
  MAIL_FAILED: "transit_order.mail_failed",
  ISSUED: "transit_order.issued",
  // Opened again to be corrected, and the client declining to sign it (15900).
  UNLOCKED: "transit_order.unlocked",
  REFUSED: "transit_order.refused",
  SIGNED: "transit_order.signed",
  LODGED: "transit_order.lodged",
  CANCELLED: "transit_order.cancelled",
  ARCHIVED: "transit_order.archived",
};
