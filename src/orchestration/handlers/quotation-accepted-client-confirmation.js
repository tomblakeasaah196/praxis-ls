/**
 * quotation.accepted → the client receives the signed quotation and the next
 * steps (end-to-end test 17/12/2026, row E2E-16), from the entity on the
 * quotation, in the quotation's language.
 *
 * Beside `quotation.accepted:win-request`, not inside it: a mail server that
 * is down must not hold up the win and the file, and a win that cannot open
 * the file must not stop the client being thanked.
 *
 * IDEMPOTENT: client-mail.confirmAcceptance looks for its own mail in the send
 * log before sending, so a second delivery sends nothing.
 */
"use strict";

const { confirmAcceptance } = require("../../modules/commercial/quotation_public/client-mail");

module.exports = {
  eventKey: "quotation.accepted",
  handlerKey: "quotation.accepted:client-confirmation",
  feature: null,
  async run(client, event) {
    const ref = String(event.entity_ref || "");
    if (!ref.startsWith("quotation:")) return { skipped: "no quotation ref" };
    return confirmAcceptance(client, { quotationId: ref.slice("quotation:".length) });
  },
};
