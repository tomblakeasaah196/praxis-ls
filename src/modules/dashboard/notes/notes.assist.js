/**
 * What Praxis AI does to a note when its writer asks: Tidy Up, and turning
 * speech into text (owner decisions, 25/12/2026).
 *
 * WHO. Everyone, as the notebook itself. The company's Praxis AI switch and its
 * monthly budget still decide (`governance.canUseFeature`), and every call is in
 * the ledger as `my_notes`: tokens and cost, never a word of the note.
 *
 * NO CONNECTION IS HELD while a model works, which is seconds: the checks take
 * one, give it back, and what comes after takes its own.
 *
 * THE RECORDING IS NOT KEPT. It lives in this request, and only its words go
 * back.
 */
"use strict";

const { randomUUID } = require("node:crypto");
const { myNote } = require("@praxis/shared");
const { whichLanguage } = require("@praxis/shared/text/which-language");
const { AppError } = require("../../../utils/errors");
const { atomically } = require("../../../shared/db/tx");
const { capture } = require("../../../shared/observability/capture");
const { parseDataUrl } = require("../../../utils/data-url");
const { leaning } = require("../../smartcomm/smartcomm.cleanup.rules");
const { VENDORS } = require("../../smartcomm/smartcomm.cleanup.service");
const repo = require("./notes.repo");
const rules = require("./notes.tidy.rules");
const service = require("./notes.service");

const FEATURE = "my_notes";
/** The person is looking at their note while it is done. */
const TIDY_TIMEOUT_MS = 30_000;
const RETRY_WITHIN_MS = 20_000;

/** May Praxis AI be used now? Said as something the person can act on. */
async function assertAi(client, actor) {
  const governance = require("../../ai/governance/governance.service");
  const gate = await governance.canUseFeature(client, { userId: actor.user_id, featureKey: FEATURE });
  if (gate.budget_used_up) throw new AppError("AI_BUDGET_USED_UP", "This month's AI budget is used up. Your note is as you wrote it.", 403);
  if (!gate.allowed) throw new AppError("AI_UNAVAILABLE", "Praxis AI is not switched on for your company. Your note is as you wrote it.", 403);
}

/** Every call is paid for, whether or not its answer was used. */
async function meter(db, write) {
  try {
    await db(write);
  } catch (err) {
    // The person's note is not held up by the ledger, and a budget that stops
    // counting must not do it quietly.
    capture(err, { origin: "api", route: "my-notes/usage" });
  }
}

/* ── Tidy Up ─────────────────────────────────────────────────────────────── */

async function ask(note, calls) {
  const llm = require("../../../services/ai/llm.service");
  const lines = rules.linesOf(note.doc);
  const text = lines.map((l) => l.text).join("\n");
  const language = whichLanguage(text);
  const [first, second] = VENDORS[language || leaning(text)];
  const messages = [
    { role: "system", content: rules.systemPrompt(language) },
    { role: "user", content: rules.userPrompt({ title: note.title, lines }) },
  ];
  const call = async (vendor) => {
    const res = await llm.chat({ messages, responseFormat: { type: "json_object" }, temperature: 0, timeoutMs: TIDY_TIMEOUT_MS, ...vendor });
    calls.push(res);
    return res;
  };
  const answered = (res) => Boolean(res.provider) && !res.refusal && res.finishReason !== "refusal";
  // An answer that was cut off is half a note.
  const use = (res) => (res.finishReason === "length" ? null : rules.apply(note, res.text));

  const started = Date.now();
  const res = await call({ vendorName: first, fallbackVendor: second });
  if (!answered(res)) throw new AppError("AI_UNAVAILABLE", "Tidy Up is not answering just now. Your note is as you wrote it.", 503);
  const found = use(res);
  if (found || Date.now() - started > RETRY_WITHIN_MS) return found;
  const again = await call({ vendorName: res.provider === first ? second : first, singleVendor: true });
  return answered(again) ? use(again) : null;
}

/**
 * The note corrected and put in order, in its place, with what was typed kept
 * for 30 days.
 * @param {(fn: (client: object) => Promise<any>) => Promise<any>} o.db  a live-schema connection, per call
 * @param {() => void} [o.release]  gives the request's own connection back
 */
async function tidyUp({ noteId, baseRev, actor, db, release = () => {} }) {
  const userId = actor.user_id;
  const note = await db(async (c) => {
    const found = await service.get(c, { userId, noteId });
    if (found.deleted_at || found.rev !== baseRev) throw service.changed();
    const lines = rules.linesOf(found.doc);
    if (!lines.length) throw new AppError("NOTE_BLANK", "There is nothing to tidy yet. Write something first.", 422);
    if (lines.reduce((n, l) => n + l.text.length + 1, 0) > rules.MAX_CHARS) {
      throw new AppError("NOTE_TOO_LONG", "This note is too long to tidy in one go. Split it in two, then tidy each one.", 422);
    }
    await assertAi(c, actor);
    return found;
  });
  release();

  const calls = [];
  let tidied;
  try {
    tidied = await ask(note, calls);
  } finally {
    if (calls.length) {
      const { recordUsage } = require("../../../services/ai/orchestrator.service");
      await meter(db, async (c) => {
        for (const res of calls) {
          if (!res.provider && !(res.spent || []).length) continue;
          await recordUsage(c, { user: actor, conversationId: null, res, feature: FEATURE, callType: "note_tidy" });
        }
      });
    }
  }
  if (!tidied) throw new AppError("TIDY_UP_FAILED", "Praxis AI could not put this note in order. Your note is as you wrote it.", 422);
  if (tidied.changed) {
    const words = { title: tidied.title, doc: tidied.doc };
    const written = await db((c) => repo.tidy(c, userId, noteId, { ...words, ...myNote.digest(words) }, note.rev));
    // Written in meanwhile, on another device: those words win.
    if (!written) throw service.changed();
  }
  return { changed: tidied.changed, note: await db((c) => service.get(c, { userId, noteId })) };
}

const keepTidy = (client, { userId, noteId }) => repo.settleTidy(client, userId, noteId, { putBack: false });

/**
 * "Put Mine Back": the note as it was typed. What was written after the tidy
 * is not thrown away with it: that version stays as a second note.
 */
async function putBack(client, { userId, noteId }) {
  return atomically(client, async () => {
    const now = await repo.originalOf(client, userId, noteId);
    if (!now) throw new AppError("NOTE_ORIGINAL_GONE", "What you typed before Tidy Up is no longer kept. It is kept for 30 days.", 404);
    let copyId = null;
    if (now.rev !== now.tidy_rev) {
      const words = { title: now.title, doc: now.doc };
      copyId = randomUUID();
      await repo.insert(client, userId, copyId, { ...words, ...myNote.digest(words), links: now.links });
    }
    const typed = { title: String(now.tidy_original.title || ""), doc: myNote.cleanDoc(now.tidy_original.doc) };
    await repo.update(client, userId, noteId, { ...typed, ...myNote.digest(typed) }, now.rev);
    await repo.settleTidy(client, userId, noteId, { putBack: true });
    return { copy_id: copyId, note: await service.get(client, { userId, noteId }) };
  });
}

/* ── speech ──────────────────────────────────────────────────────────────── */

async function transcribe({ audioDataUrl, actor, db, release = () => {} }) {
  const parsed = parseDataUrl(audioDataUrl);
  if (!parsed || !/^audio\//.test(parsed.mimeType)) throw new AppError("BAD_AUDIO", "This recording could not be read. Record it again.", 422);
  if (!parsed.buffer.length) throw new AppError("EMPTY_AUDIO", "Nothing was recorded. Try again, closer to the microphone.", 422);
  await db((c) => assertAi(c, actor));
  release();

  const started = Date.now();
  let failure = null;
  try {
    const out = await require("../../../services/ai/transcription.service").transcribe({ audio: parsed.buffer, mimeType: parsed.mimeType });
    return { text: String((out && out.text) || "").trim() };
  } catch (err) {
    failure = err;
    throw new AppError(
      "TRANSCRIPTION_UNAVAILABLE",
      /not configured/i.test((err && err.message) || "")
        ? "Speaking is not set up for your company yet. Type instead, or ask an administrator to set it up."
        : "This recording could not be turned into text. Try again, or type instead.",
      502,
    );
  } finally {
    const governance = require("../../ai/governance/governance.service");
    await meter(db, (c) =>
      governance.recordUsage(c, {
        userId: actor.user_id,
        featureKey: FEATURE,
        provider: "groq",
        callType: "voice.transcribe",
        inputTokens: 0,
        outputTokens: 0,
        latencyMs: Date.now() - started,
        wasSuccessful: !failure,
        errorCode: failure ? "TRANSCRIPTION_FAILED" : null,
      }));
  }
}

module.exports = { FEATURE, tidyUp, keepTidy, putBack, transcribe };
