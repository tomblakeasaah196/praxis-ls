/**
 * Clean Up and Send, the server half (owner decisions, 24 and 25/12/2026).
 *
 * The composer hands over a finished message; this returns it with its accents,
 * spelling, grammar and clumsy words corrected, in the language it was written
 * in. It does not send: the composer posts the text it gets back through the
 * ordinary send, so ordering, retry, mentions and notifications are the ones
 * every message has. What the model is asked, and how its answer is repaired
 * and checked, are in smartcomm.cleanup.rules.js.
 *
 * A CORRECTION IS NEVER PAID FOR AND THROWN AWAY. The answer comes back with
 * `check`: empty, and it is in `text`, for the composer to send; not empty, and
 * it is in `draft`, which waits in the box with what to look at. Two names, so
 * nothing that only sends `text` can send a doubtful one. A second model is
 * asked only when the first gave back something that is not a correction.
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
 * The pair the mail assistant uses (MAIL_VENDOR in assist.service, where the
 * reason is written down), in the order that corrected best when both were tried
 * on the live server (25/12/2026): Gemini in French, Claude in English, where
 * Gemini left "call them latter" and "don't arrive yet" as they were.
 */
const VENDORS = Object.freeze({ fr: ["gemini", "anthropic"], en: ["anthropic", "gemini"], null: ["gemini", "anthropic"] });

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

/**
 * The message corrected: `{ text, check }`, or null when no model gave back a
 * correction of it. Every call lands in `calls`.
 */
async function correct(text, people, calls) {
  const llm = require("../../services/ai/llm.service");
  const language = whichLanguage(text);
  // Too short to be sure of is still enough to choose who is asked first.
  const [first, second] = VENDORS[language || rules.leaning(text)];
  const messages = [
    { role: "system", content: rules.systemPrompt(language) },
    { role: "user", content: rules.userPrompt(text) },
  ];
  const ask = async (vendor) => {
    const res = await llm.chat({ messages, responseFormat: { type: "json_object" }, temperature: 0, timeoutMs: CALL_TIMEOUT_MS, ...vendor });
    calls.push(res);
    return res;
  };
  // Half an answer reads like a whole one, and would lose the end of the message.
  const read = (res) => (res.finishReason === "length" ? null : rules.review(text, res.text, people));
  const answered = (res) => Boolean(res.provider) && !res.refusal && res.finishReason !== "refusal";
  const sure = (found) => found && !found.check.some((c) => c.kind === "meaning");

  const started = Date.now();
  const res = await ask({ vendorName: first, fallbackVendor: second });
  // No provider answered, or every one declined: there is nobody else to ask.
  if (!answered(res)) return { unavailable: true };
  const found = read(res);
  if (sure(found) || Date.now() - started > RETRY_WITHIN_MS) return found;
  // The other one, and only that one: asking the same model again is paying for the same answer.
  const again = await ask({ vendorName: res.provider === first ? second : first, singleVendor: true });
  const better = answered(again) ? read(again) : null;
  return sure(better) ? better : found || better;
}

/**
 * @param {object} o
 * @param {(fn: (client: object) => Promise<any>) => Promise<any>} o.db  a live-schema connection, per call
 * @param {() => void} [o.release]  gives the request's own connection back
 * @returns {Promise<{ text: string|null, draft: string|null, changed: boolean, check: { kind: string, value?: string, added?: true }[] }>}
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
  if (result && result.unavailable) {
    throw new AppError("AI_UNAVAILABLE", "The clean-up is not answering just now. Your message was not sent.", 503);
  }
  // What happened, and never what was said: a private conversation does not go in the log.
  const facts = { length: original.length, answers: calls.map((c) => ({ provider: c.provider, model: c.model, finish: c.finishReason })) };
  if (!result) {
    logger.warn(facts, "chat clean-up: no answer was a correction of the message");
    throw new AppError("CLEAN_UP_FAILED", "The clean-up did not give back a correction of this message. Your message was not sent.", 422);
  }
  const { text: corrected, check } = result;
  const changed = corrected !== original;
  if (!check.length) return { text: corrected, draft: null, changed, check };
  logger.info({ ...facts, check: check.map((c) => c.kind) }, "chat clean-up: left in the box to be looked at");
  return { text: null, draft: corrected, changed, check };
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
