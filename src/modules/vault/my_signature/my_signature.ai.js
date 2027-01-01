"use strict";

const sigService = require("../document_signature/document_signature.service");
const { asks, oneOf } = require("../../../services/ai/read-facts");
const { appLanguage } = require("../../../shared/notifications/mail/language");

/**
 * AI catalogue for My Signature (14800).
 *
 * One read: the asking person's OWN signing history, by the actor the runtime
 * passes, never by an id in the payload, so the assistant can answer "what did
 * I sign last week" and nothing about anybody else.
 *
 * No writes, deliberately. Setting a signature or a seal needs a fresh proof
 * the assistant cannot give, and "That Wasn't Me" signs the person out
 * everywhere: a button they press, not a sentence the assistant interprets.
 */
module.exports = {
  entity: "signature_mark",
  module_key: "MOD-64",
  screens: ["/workspace/my-signature"],
  reads: [
    {
      key: "my_signing_history",
      service: async (client, args, actor) => sigService.historyFor(client, {
        userId: actor && actor.user_id,
        language: (args && args.lang) || await appLanguage(client, actor && actor.user_id),
        limit: Math.min(Number(args && args.limit) || 50, 200),
        offset: 0,
      }),
      schema: asks({ lang: oneOf(["fr", "en"], "The language of its words, the one their app is in when left out").optional() }),
      permission: { module: "MOD-64", action: "view" },
      describe: "The signatures the asking user made: document, type, time, status (valid, revoked, reported as not theirs), IP address and device.",
    },
  ],
  writes: [],
};
