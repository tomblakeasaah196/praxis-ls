/**
 * Clean Up and Send, the server half (owner decisions, 24/12/2026).
 *
 * The composer hands over a finished message; this returns it with its accents,
 * spelling, grammar and clumsy words corrected, in the language it was written
 * in. It does not send: the composer posts the text it gets back through the
 * ordinary send, so ordering, retry, mentions and notifications are the ones
 * every message has. What the model is asked and what its answer must pass are
 * in smartcomm.cleanup.rules.js.
 *
 * WHO. Anyone who may write in the conversation: `create` on Chat, and a member
 * of it. The company's Praxis AI switch and its monthly budget still decide
 * (`governance.canUseFeature`), and every call is in the ledger as
 * `chat_cleanup`.
 *
 * NOTHING IS KEPT. The message is not stored or logged here, before or after:
 * the ledger holds tokens and cost, never words.
 *
 * NO CONNECTION IS HELD while the model writes. This is pressed by everyone,
 * all day, and an organisation has ten connections: the checks take one, give
 * it back, and the ledger takes its own afterwards.
 */
"use strict";

const { AppError } = require("../../utils/errors");
const { logger } = require("../../config/logger");
const { whichLanguage } = require("@praxis/shared/text/which-language");
const rules = require("./smartcomm.cleanup.rules");
const repo = require("./smartcomm.repo");
const service = require("./smartcomm.service");

const FEATURE = "chat_cleanup";

/**
 * The same models, in the same order, as the mail assistant (MAIL_VENDOR in
 * assist.service, where the reason is written down): the words go out under a
 * person's name, and Gemini then Claude is the pair the tenant judged good
 * enough for that in French and in English.
 */
const VENDORS = Object.freeze({ vendorName: "gemini", fallbackVendor: "anthropic" });

/** Somebody is waiting with the message in front of them. */
const CALL_TIMEOUT_MS = 12_000;
/** A second try is only made while there is still time for the person to wait for it. */
const RETRY_WITHIN_MS = 10_000;

/** May this person clean up here, now? And who is in the conversation. */
async function prepare(client, { groupId, actor }) {
  await service.assertMember(client, groupId, actor.user_id);
  const governance = require("../ai/governance/governance.service");
  const gate = await governance.canUseFeature(client, { userId: actor.user_id, featureKey: FEATURE });
  if (gate.budget_used_up) {
    throw new AppError("AI_BUDGET_USED_UP", "This month's AI budget is used up. Your message was not sent.", 403);
  }
  if (!gate.allowed) {
    throw new AppError("AI_UNAVAILABLE", "Praxis AI is not available to you in this conversation. Your message was not sent.", 403);
  }
  // Their names are what an @mention is recognised by, and what must come back
  // from the model unchanged.
  return repo.mentionPeople(client, groupId);
}

/** One or two calls to the model: `{ text }` ready to send, or `{ problem }`. Every call lands in `calls`. */
async function correct(text, people, calls) {
  const llm = require("../../services/ai/llm.service");
  const system = rules.systemPrompt(whichLanguage(text));
  const started = Date.now();
  let verdict = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (attempt && Date.now() - started > RETRY_WITHIN_MS) break;
    const res = await llm.chat({
      messages: [
        { role: "system", content: verdict ? `${system}\n\n${rules.RETRY[verdict.problem]}` : system },
        { role: "user", content: rules.userPrompt(text) },
      ],
      temperature: 0,
      timeoutMs: CALL_TIMEOUT_MS,
      ...VENDORS,
    });
    calls.push(res);
    // No provider answered, or every one declined. A second try would be the
    // same wait for the same silence.
    if (!res.provider || res.refusal || res.finishReason === "refusal") return { problem: "unavailable" };
    verdict = rules.review(text, res.text, people);
    if (verdict.text) return verdict;
  }
  return verdict;
}

/**
 * @param {object} o
 * @param {(fn: (client: object) => Promise<any>) => Promise<any>} o.db  a live-schema connection, per call
 * @param {() => void} [o.release]  gives the request's own connection back
 * @returns {Promise<{ text: string, changed: boolean }>}
 */
async function cleanUp({ groupId, text, actor, db, release = () => {} }) {
  const original = String(text).replace(/\r\n?/g, "\n").trim();
  const people = await db((c) => prepare(c, { groupId, actor }));
  release();

  const calls = [];
  let result;
  try {
    result = await correct(original, people, calls);
  } finally {
    await meter(db, actor, calls);
  }
  if (result.problem === "unavailable") {
    throw new AppError("AI_UNAVAILABLE", "The clean-up is not answering just now. Your message was not sent.", 503);
  }
  if (result.problem) {
    // Why, and never what: a private conversation does not go in the log.
    logger.warn({ problem: result.problem, length: original.length }, "chat clean-up refused: the answer was not a safe correction");
    throw new AppError("CLEAN_UP_UNSAFE", "The clean-up could not correct this message without changing what it says. Your message was not sent.", 422);
  }
  return { text: result.text, changed: result.text !== original };
}

/** Every call is paid for, whether or not its answer was used. */
async function meter(db, actor, calls) {
  if (!calls.length) return;
  const { recordUsage } = require("../../services/ai/orchestrator.service");
  try {
    await db(async (c) => {
      for (const res of calls) {
        if (!res.provider && !(res.spent || []).length) continue;
        await recordUsage(c, { user: actor, conversationId: null, res, feature: FEATURE, callType: "chat_cleanup" });
      }
    });
  } catch (err) {
    // The person's message is not held up by the ledger, and a budget that
    // stops counting must not do it quietly.
    logger.error({ err }, "chat clean-up: usage was NOT metered");
  }
}

module.exports = { cleanUp, FEATURE, VENDORS };
