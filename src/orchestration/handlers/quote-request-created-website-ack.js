/**
 * quote_request.created → the website visitor is told we have their request
 * (end-to-end test 17/12/2026, row E2E-16): the reference, what happens next,
 * from the entity the request is filed under, in the language the website was
 * read in. Only WEBSITE requests; a request staff typed has nobody waiting.
 *
 * IDEMPOTENT: client-mail.acknowledgeRequest looks for its own mail in the
 * send log before sending, so a second delivery sends nothing.
 */
"use strict";

const { acknowledgeRequest } = require("../../modules/commercial/quotation_public/client-mail");

module.exports = {
  eventKey: "quote_request.created",
  handlerKey: "quote_request.created:website-ack",
  feature: null,
  async run(client, event) {
    const ref = String(event.entity_ref || "");
    if (!ref.startsWith("quote_request:")) return { skipped: "no request ref" };
    return acknowledgeRequest(client, { quoteRequestId: ref.slice("quote_request:".length) });
  },
};
