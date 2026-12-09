/**
 * The agent loop (PRD §10.2/§10.3): recall → plan with function-calling →
 * Zod-gate proposed actions (≤2 self-correct → manual fallback) → return action
 * cards for human confirm → execute with the user's permissions → log.
 * The AI never exceeds the calling user; sensitive text is redacted before egress.
 */
"use strict";

const crypto = require("crypto");
const llm = require("./llm.service");
const { retrieve, toContextBlock } = require("./retrieval.service");
const { redactExternal, redactForReasoning } = require("./redact");
const governance = require("../../modules/ai/governance/governance.service");
const convo = require("../../modules/ai/assistant/assistant.repo");
const { buildFieldMeta } = require("./action-fields");
const { logger } = require("../../config/logger");
const health = require("./health.service");
const actionAuthz = require("./action-authz");
const { buildSources, buildTrace } = require("./answer-sources");
const { config } = require("../../config/env");
const { TurnData, labelOf } = require("./datasets");
const { DATA_TOOLS, DATA_TOOL_NAMES, runDataTool } = require("./data-tools");
const { AnswerVisuals, visualTools, onlyPresentation, PRESENTATION, LOOKUP } = require("./answer-visuals");
const identityCache = require("../../shared/cache/identity-cache");
const { runRead, maskedKeysFor, hiddenPropsFor } = require("./read-runner");
const { captureIfOurs } = require("../../shared/observability/capture");

/**
 * How many past turns are replayed to the model. Stored history is unbounded —
 * this only caps what is re-sent, so cost per call stays flat however long the
 * thread grows. Configurable (audit D3): the old value was a fixed 20 (≈10
 * exchanges), sized purely for cost control against a hard-capped budget; the
 * default is now `AI_HISTORY_TURNS` (40), a real working-session window. Prompt
 * caching (audit B5) will make an even larger window cheap.
 */
const HISTORY_TURNS = config.AI_HISTORY_TURNS;

/**
 * How many messages must fall out of the summarised region before the summary is
 * regenerated (0481).
 *
 * The trade-off this number encodes: regenerating on every turn would mean a
 * second model call per question — roughly doubling the cost of a long thread,
 * against a budget that is hard-capped per tenant. Batching makes it one extra
 * call per ten turns.
 *
 * This used to open a **gap**: up to `SUMMARY_BATCH - 1` messages could sit
 * outside BOTH the replay window and the summary, so a detail mentioned exactly
 * there was briefly unavailable until the next batch absorbed it. That gap is
 * now closed (audit D3) — see `REPLAY_TURNS`.
 */
const SUMMARY_BATCH = 10;

/**
 * What `load` actually fetches, versus what `condense` summarises.
 *
 * CLOSING THE WINDOW/SUMMARY GAP (audit D3). `condense` summarises messages that
 * have scrolled past `HISTORY_TURNS`, but only in batches of `SUMMARY_BATCH`, so
 * between batches up to `SUMMARY_BATCH - 1` messages had scrolled out of a
 * replay window of exactly `HISTORY_TURNS` while not yet being in the summary —
 * a hole in the middle of the conversation.
 *
 * The fix is to replay a little further back than the summariser's boundary:
 * `load` fetches the most recent `HISTORY_TURNS + SUMMARY_BATCH` messages, while
 * `condense` keeps summarising everything older than `HISTORY_TURNS`. Any
 * not-yet-summarised message therefore still sits inside the replayed set, so
 * nothing is ever in neither place. The cost is a *bounded, temporary overlap*
 * (at most `SUMMARY_BATCH` messages briefly appear both verbatim and inside the
 * freshly-written summary) — and a message told twice is strictly better than a
 * message lost, which is what the gap did.
 */
const REPLAY_TURNS = HISTORY_TURNS + SUMMARY_BATCH;

/** Cap on the summary itself, so the thing that bounds cost cannot grow unbounded. */
const SUMMARY_WORDS = config.AI_SUMMARY_WORDS;

/**
 * The summariser's system prompt (audit D3).
 *
 * STRUCTURED, not prose. A narrative blurb of a long thread loses exactly the
 * things a later turn needs to reach back for — the amount that was quoted, the
 * dossier a decision was about, the thing the user asked to be remembered. Fixed
 * headings force those to survive, and force figures and record references to be
 * copied verbatim rather than paraphrased into uselessness. Empty headings are
 * dropped so a short thread does not carry four blank labels.
 *
 * A pure function of the word cap so it can be unit-tested without a model call.
 */
function summarySystemPrompt(maxWords = SUMMARY_WORDS) {
  return (
    "You maintain a running STRUCTURED summary of an ERP assistant conversation, so a later " +
    "turn can reach back to what was decided and quoted earlier. Merge the existing summary and " +
    `the new exchanges into ONE summary of at most ${maxWords} words, under exactly these ` +
    "headings, each on its own line, in this order:\n" +
    "DECISIONS: what was decided or agreed, and anything the user asked to be remembered.\n" +
    "FIGURES: amounts, dates, quantities and rates that were stated — copy them EXACTLY, never round or paraphrase a number.\n" +
    "RECORDS: the specific records in play — dossiers, invoices, clients, leads, suppliers — by their human reference or name, EXACTLY as written.\n" +
    "OPEN: what is still in progress or unresolved — the next step, a question awaiting an answer.\n" +
    "Omit any heading that would be empty. Drop pleasantries and anything already superseded. " +
    "Preserve references and figures verbatim; do not invent any. No preamble, no closing remark."
  );
}

/**
 * Narration uses a SMALLER replay window than the main ask (audit 3.8).
 * The narration only needs to know what was just done and the immediately
 * preceding step — not the full 20-turn context. 5 turns is enough for
 * "confirm what was done, recap progress" without paying for 20 turns of
 * history on every confirm.
 */
const NARRATION_TURNS = 5;

/**
 * How many model↔tool round-trips one turn may take before the answer must be
 * prose.
 *
 * WHY THIS EXISTS AT ALL. There used to be exactly one: the model called its
 * reads, the rows came back, and the follow-up call was made WITHOUT tools so it
 * could only narrate. That is fine for "list my clients" and wrong for every
 * question this ERP is actually asked, because a real question is a chain — find
 * the invoice, map it to a client, read that client's terms, then answer. The
 * model would take step one, say "let me check the client list", and the turn
 * would end there: no second read was possible, so a sentence of intent became
 * the final answer. The user asked for two things and got neither, and the trace
 * read "1 step" because one step was the ceiling.
 *
 * WHY IT IS BOUNDED, and why the bound is small. AI spend is capped per tenant
 * per budget period (`governance.canUseFeature` hard-blocks on it), so an
 * unbounded loop does not hang — it silently eats somebody's month. Five is
 * sized to the chains this product has: two or three lookups plus a synthesis.
 *
 * WHY THE LAST ROUND DROPS THE TOOLS. Without that, hitting the cap mid-chain
 * ends the turn on an unanswered tool call — the exact failure this constant was
 * introduced to remove, just moved to round five. Offering no tools on the final
 * pass makes prose the only thing the model can return, so the turn always ends
 * with an answer, even if it is "I could not resolve this in the steps I had".
 *
 * WHY EIGHT AND NOT FIVE. Five was sized against a chain that does not repeat
 * itself. A real costing question — service type → 360° → dossier → cost lines →
 * price — is six or seven hops before a word of the answer exists, and five sent
 * it over the cliff mid-lookup. Eight is only affordable alongside the duplicate
 * guard below: without it the extra rounds are three more chances to call the
 * same read again, which is spend with no information in it.
 */
const MAX_TOOL_ROUNDS = 8;

/**
 * How many times a turn may call the SAME read with the SAME arguments before
 * the model is cut off and made to answer.
 *
 * THE OBSERVED FAILURE. Asked to price a dossier, the model called the dossier
 * list, could not pick the internal id out of the rows, and called the dossier
 * list again. And again. Eight rounds, one distinct read, and a reply that was
 * fifteen repetitions of "I need the dossier's internal ID. Let me look at the
 * dossier list to find it." It was not stuck on the data — the rows were right
 * there — it was stuck in a groove, and every extra round widened it.
 *
 * A repeated call is answered with a refusal rather than the rows (see
 * `DUPLICATE_READ_NOTE`), because handing back the identical payload a second
 * time is precisely what convinces the model to ask a third. Two strikes and the
 * next pass is the final one: at that point more rounds have stopped producing
 * information and are only producing tokens.
 */
const MAX_DUPLICATE_READS = 2;

/** What a repeated read gets back instead of its rows. */
const DUPLICATE_READ_NOTE =
  "You already ran this exact action with these exact arguments earlier in this turn, and its result is " +
  "in the messages above. Calling it again cannot return anything new. Re-read the result you already " +
  "have; if the value you need is genuinely not in it, call a DIFFERENT action or tell the user plainly " +
  "what is missing. Do not repeat this call.";

/**
 * What the final pass is told, in place of the tools it no longer has.
 *
 * Dropping the tools silently was half a fix. The model would reach the last
 * round, find it could not call anything, and produce the only other thing it
 * knew how to produce at that point — another sentence of intent ("Let me pull
 * its 360° view…") — which is how a turn that had successfully read six things
 * ended with an answer that read like it had read nothing. Saying so explicitly
 * converts "I cannot act" into "then report", which is the behaviour wanted.
 */
const FINAL_PASS_NOTE =
  "You have no more actions available for this turn. Answer the user NOW, in full, using only what the " +
  "results above already contain. Do not say you will look something up, do not describe what you intend " +
  "to do next, and do not ask whether to continue. If something the user asked for could not be " +
  "established from what you read, say which part and why, then give them everything you did establish.";

/**
 * What a proposed write gets back as its tool result.
 *
 * Every tool call needs a result before the model is called again (Claude
 * rejects a request with an unanswered `tool_use`). A write is not executed
 * here: it becomes an action card the person confirms, so its result says
 * exactly that, and tells the model not to propose it twice.
 */
const WRITE_PROPOSED_NOTE =
  "Prepared for the user as an action card. It runs only when they confirm it; do not propose it again in this turn. " +
  "In your reply, say in one sentence what you prepared and that it is waiting for their confirmation.";

const WRITE_REFUSED_NOTE = JSON.stringify({
  error:
    "Not prepared: this person's role does not allow this change. Tell them so in one sentence, and that their administrator can give " +
    "their role this permission. Do not prepare it again, and do not offer a way around it.",
});

/** The dataset label a read is shown under: `list_employees` → "Employees". */
const readLabel = (def) => labelOf(String(def.action_key || "").replace(/^(list|get|fetch|effective|search)_/, ""));

/**
 * The status line while a round runs and the model said nothing first (with
 * thinking on, Claude usually calls a tool without a sentence before it).
 * Plain words, never an action key.
 */
function statusFor(calls, ctx) {
  const name = ((calls || []).find((c) => c && c.function && c.function.name) || { function: {} }).function.name || "";
  if (name === "aggregate_data") return "Working out the figures";
  if (name === "query_data") return "Looking through the records";
  const def = ctx.defFor({ function: { name } });
  if (def && def.is_write) return "Preparing the change for you to confirm";
  return name ? `Reading ${readLabel({ action_key: name }).toLowerCase()}` : "Working on it";
}

/** Today, day-first with the month in words (the house style), for the prompt's dynamic tail. */
function todayWords(now = new Date()) {
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(now);
}

/** Order-insensitive key for "the same call with the same arguments". */
function stableJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value) || "null";
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  return `{${Object.keys(value)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableJson(value[k])}`)
    .join(",")}}`;
}

const readKey = (actionKey, payload) => `${actionKey}(${stableJson(payload || {})})`;

/**
 * Conversation memory, isolated here so a failure in it can never take down an
 * answer. History is an enhancement: if the tables are unreachable the assistant
 * must still respond, just without recall — the same best-effort contract the
 * geocoding and milestone-seeding paths follow.
 */
const history_ = {
  /**
   * Resolve the thread this turn belongs to, once, so condense + load + the
   * message writes all agree on which thread.
   *
   * IT VERIFIES THE REQUESTED ID RATHER THAN TRUSTING IT. `conversation_id`
   * arrives in the ask body, validated only as a uuid, and was previously used
   * as given — so a borrowed id replayed somebody else's transcript into the
   * caller's prompt and appended this turn to their thread. `history()` in the
   * assistant service has always checked ownership before loading; the ask path
   * had not, and it is the path that WRITES.
   *
   * It is also what makes a delete mean anything (13930, audit J1):
   * `conversationBelongsToUser` excludes soft-deleted threads, so a stale `?c=`
   * or an open second tab cannot go on adding turns to a conversation the user
   * has removed. An unverified, missing or removed id falls back to the
   * caller's own current thread — never an error, because a thread that has
   * gone is not a reason to refuse to answer the question.
   */
  async resolveId(client, { user, conversationId }) {
    try {
      if (
        conversationId &&
        (await convo.conversationBelongsToUser(client, conversationId, user.user_id))
      ) {
        return conversationId;
      }
      return await convo.currentConversation(client, user.user_id);
    } catch {
      return null;
    }
  },
  async load(client, { user, conversationId }) {
    try {
      const id = conversationId || (await convo.currentConversation(client, user.user_id));
      const state = await convo.conversationSummary(client, id);
      return {
        conversationId: id,
        // REPLAY_TURNS, not HISTORY_TURNS: the extra `SUMMARY_BATCH` messages are
        // what close the window/summary gap (audit D3) — they cover anything that
        // has scrolled past the summariser's boundary but is not yet summarised.
        turns: await convo.recentMessages(client, id, REPLAY_TURNS),
        summary: state.summary || null,
        // How many answers in this thread already offered follow-up questions:
        // the owner wants them on the first two only.
        followUpsShown: await convo.followUpAnswers(client, id).catch(() => 0),
      };
    } catch (err) {
      logger.warn({ err }, "[ai] conversation history unavailable");
      return { conversationId: conversationId || null, turns: [], summary: null, followUpsShown: 0 };
    }
  },
  /**
   * Store the exchange, grounding included (0521).
   *
   * The citations and the trace ride on the ASSISTANT row and only there: they
   * describe how the answer was reached, and a question reaches nothing. Storing
   * them was the fix for a reopened thread coming back as bare prose — the
   * provenance existed for exactly as long as the browser tab did.
   *
   * Still best-effort, and that ordering matters: the answer is already on its
   * way to the user by the time this runs, so a failure here costs recall, never
   * the reply.
   */
  async save(client, { conversationId, question, answer, sources, trace, visuals }) {
    if (!conversationId) return null;
    try {
      await convo.addMessage(client, { conversationId, role: "user", content: question });
      if (answer) {
        const row = await convo.addMessage(client, {
          conversationId,
          role: "assistant",
          content: answer,
          sources: sources || [],
          trace: trace || [],
          // The figures, charts and table specs the answer showed, so a reopened
          // thread draws them again and its tables can be downloaded later.
          visuals: visuals || null,
        });
        return (row && row.ai_message_id) || null;
      }
    } catch (err) {
      logger.warn({ err }, "[ai] conversation turn not persisted");
    }
    return null;
  },

  /**
   * Fold everything that has scrolled out of the replay window into one rolling
   * summary (0481).
   *
   * WHY. `HISTORY_TURNS` caps what is re-sent so cost stays flat, but the effect
   * was that turn 21 did not fade — it vanished. A user who was told something in
   * message 3 and refers back to it in message 30 got a blank stare, which is
   * worse than no memory at all, because the assistant had already taught them to
   * expect recall.
   *
   * Runs BEFORE the model call, not after, so the current question benefits from
   * the summary that was just written rather than the next one. Batched (see
   * SUMMARY_BATCH) so the extra call is amortised over ten turns. Summarises
   * everything past `HISTORY_TURNS`; `load` replays `REPLAY_TURNS` (=
   * HISTORY_TURNS + SUMMARY_BATCH), so the messages this batch has not caught up
   * to yet are still replayed verbatim — no gap (audit D3).
   *
   * Best-effort throughout: a summariser that throws must never cost the user an
   * answer, and a failed batch simply retries on the next turn — `summary_through`
   * only advances after a successful write, so nothing is skipped.
   */
  async condense(client, { user, conversationId, feature }) {
    if (!conversationId) return;
    try {
      const state = await convo.conversationSummary(client, conversationId);
      const pending = await convo.messagesAwaitingSummary(client, conversationId, {
        keepRecent: HISTORY_TURNS,
        sinceMessageId: state.summary_through,
      });
      if (pending.length < SUMMARY_BATCH) return;

      // STRICT redaction on the way IN (audit A1). This is the one model call in
      // `ask` whose OUTPUT is persisted and replayed into later turns, so it is
      // external egress rather than reasoning over the caller's own data: contact
      // details and the tax ID are masked here and nowhere else in this file.
      // Amounts and ERP references still survive — the summary's FIGURES heading
      // asks for them "copied EXACTLY", which `[NUM]` made impossible (D3).
      const transcript = pending.map((m) => `${m.role}: ${redactExternal(m.content)}`).join("\n");
      const prior = state.summary ? `EXISTING SUMMARY:\n${redactExternal(state.summary)}\n\n` : "";
      const res = await llm.chat({
        client,
        temperature: 0,
        messages: [
          { role: "system", content: summarySystemPrompt() },
          { role: "user", content: `${prior}NEW EXCHANGES:\n${transcript}` },
        ],
        // BOUNDED, and single-vendor. This call sits in front of the user's
        // question — see AI_SUMMARY_TIMEOUT_MS. On the default budget a hung
        // summariser stalled the turn for up to 2× AI_REQUEST_TIMEOUT_MS
        // (primary + fallback) before the question was sent, which is the
        // "memory timeout" in the 16 Sep review. Failure here is free: the
        // catch below logs it, `summary_through` does not advance, and the
        // next turn tries the same batch again.
        timeoutMs: config.AI_SUMMARY_TIMEOUT_MS,
        singleVendor: true,
      });
      if (!res.text) return; // no provider configured, or the vendor failed — try again next turn

      await convo.setSummary(client, conversationId, {
        summary: res.text.trim(),
        throughMessageId: pending[pending.length - 1].ai_message_id,
      });
      // Counted against the tenant's AI budget like any other call — it is real
      // spend, and hiding it would make the cap lie. `call_type` distinguishes it
      // so the spend dashboard can show what summarisation costs.
      await recordUsage(client, { user, conversationId, res, feature, callType: "summary" });
    } catch (err) {
      logger.warn({ err }, "[ai] conversation summarisation skipped");
    }
  },
};

// Actions the AI may propose come from ai_action_catalogue (ai_enabled=true).
async function loadTools(client) {
  const { rows } = await client.query(
    `SELECT action_key, title, description, payload_schema, is_write,
            required_permission, requires_confirmation
       FROM ai_action_catalogue WHERE ai_enabled = true`,
  );
  return rows;
}

/** How many distinct executed-action patterns to inject (after de-duplication). */
const PATTERN_LIMIT = 8;
/** How many distinct negative-feedback comments to inject (after de-duplication). */
const FEEDBACK_LIMIT = 5;

/**
 * Self-learning: recent successful action patterns, SCOPED TO THE CALLER.
 *
 * THE LEARNING FIX. The assistant used to have no memory of what it had
 * successfully done before. This pulls recent successfully-executed actions
 * with their payload shapes, so the system prompt can include them as "PATTERNS
 * YOU HAVE SUCCESSFULLY EXECUTED" — the model references them when the user asks
 * for something similar.
 *
 * PER-USER, not tenant-wide (audit D2 / privacy F2). It previously took the last
 * N rows across the WHOLE tenant with no user filter, so one user's actions —
 * and the record references they touched — leaked into another user's prompt.
 * Both signals here (`ai_action_run.user_id`, and the feedback below) carry a
 * `user_id`, so there is a genuine per-user signal to scope to; we filter on it
 * and deliberately do NOT fall back to tenant-wide when a user has none of their
 * own yet, because that fallback is exactly the leak D2/F2 is about. A caller
 * with no id (best-effort/unauthenticated paths) gets nothing rather than
 * everyone's.
 *
 * Capped and de-duplicated: identical action+field-shape rows collapse to one
 * template (the point is the SHAPE, not every instance), then the most recent
 * `PATTERN_LIMIT` distinct shapes are kept — bounded prompt growth.
 *
 * Best-effort: a failure here never blocks the answer.
 */
async function recentPatterns(client, userId) {
  if (!userId) return [];
  try {
    const { rows } = await client.query(
      `SELECT action_key, proposed_payload, executed_entity_ref
         FROM ai_action_run
        WHERE status = 'EXECUTED'
          AND proposed_payload IS NOT NULL
          AND user_id = $1
        ORDER BY created_at DESC
        LIMIT 24`,
      [userId],
    );
    const seen = new Set();
    const out = [];
    for (const r of rows) {
      const fields = Object.keys(r.proposed_payload || {}).slice(0, 8);
      const key = `${r.action_key}|${fields.join(",")}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ action: r.action_key, fields, ref: r.executed_entity_ref });
      if (out.length >= PATTERN_LIMIT) break;
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Self-learning: recent NEGATIVE feedback (thumbs-down with comments).
 *
 * THE FEEDBACK LOOP. When users down-vote an answer AND leave a comment
 * explaining what was wrong, that comment is gold — it tells the model
 * specifically what to avoid. The last 5 recent down-votes with comments
 * are injected into the system prompt as "PATTERNS USERS DISLIKED" so the
 * model actively avoids repeating known mistakes.
 *
 * This is the cheapest form of prompt tuning: no fine-tuning, no RLHF,
 * just telling the model "last time you did X, the user said Y — don't
 * do that again."
 *
 * PER-USER, not tenant-wide (audit D2 / privacy F2). It previously took the last
 * N down-votes across the whole tenant, so one user's complaint — which may name
 * their records ("wrong account number for SODECOTON") — was injected into
 * another user's prompt: noise, and a privacy leak. `ai_answer_feedback` carries
 * a `user_id`, so we scope to the caller and, as with the patterns above, do NOT
 * fall back to tenant-wide (that fallback is the leak). A user's own past
 * complaints are also the right signal — it is their preference the model is
 * being steered by.
 *
 * Capped and de-duplicated: the same complaint left twice is one line, then the
 * most recent `FEEDBACK_LIMIT` distinct comments.
 *
 * Best-effort: a failure here never blocks the answer.
 */
async function recentNegativeFeedback(client, userId) {
  if (!userId) return [];
  try {
    const { rows } = await client.query(
      // action_keys is citext[], which node-postgres cannot parse — without the
      // cast this arrives as the string "{a,b}" and `actions` becomes a string
      // where every consumer expects a list. Caught by check-citext-arrays.js.
      `SELECT comment, action_keys::text[] AS action_keys
         FROM ai_answer_feedback
        WHERE vote = 'down'
          AND comment IS NOT NULL
          AND comment <> ''
          AND user_id = $1
          AND created_at > now() - interval '30 days'
        ORDER BY created_at DESC
        LIMIT 15`,
      [userId],
    );
    const seen = new Set();
    const out = [];
    for (const r of rows) {
      const norm = (r.comment || "").trim().toLowerCase();
      if (!norm || seen.has(norm)) continue;
      seen.add(norm);
      out.push({ comment: r.comment, actions: r.action_keys || [] });
      if (out.length >= FEEDBACK_LIMIT) break;
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Per-user preferences.
 *
 * Users can set preferences like "always show amounts in XAF", "prefer tables
 * over prose", "always include the dossier reference". These are injected
 * into the system prompt so the model tailors its output to the user's
 * stated preferences.
 *
 * Stored as a simple JSON blob on the user's conversation or a dedicated
 * preferences table. For now, we read from ai_user_preference if it exists,
 * otherwise return empty.
 */
async function userPreferences(client, userId) {
  try {
    const { rows } = await client.query(
      "SELECT preferences FROM ai_user_preference WHERE user_id = $1",
      [userId],
    );
    if (rows[0] && rows[0].preferences) return rows[0].preferences;
  } catch {
    // Table may not exist yet — that's fine.
  }
  return {};
}

const toOpenAiTool = (a) => ({
  type: "function",
  function: {
    name: a.action_key,
    description: a.title + (a.description ? ` — ${a.description}` : ""),
    parameters: a.payload_schema && Object.keys(a.payload_schema).length ? a.payload_schema : { type: "object", properties: {} },
  },
});

// ── Tool scoping ────────────────────────────────────────────────────────────
// The catalogue can advertise 150+ actions; handing all of them to the model
// every turn bloats the request and pushes weaker models (DeepSeek especially)
// into emitting malformed/hallucinated tool calls. So when the list is large we
// send a focused subset: a small always-on CORE, plus the actions most relevant
// to THIS turn (scored on the message + recent history so a "yes"/"go ahead"
// still surfaces the tool the previous turn was about). Resolution/validation on
// confirm still uses the full catalogue — scoping only limits what's OFFERED.
// ── Tightened anti-stall detection (audit 3.4) ──
// The old STALL_RE matched "I'll" and "let me" in ANY context — "I'll look
// into that" (conversational, no tool intended) triggered an expensive nudge.
// Now: a stall requires an ANNOUNCEMENT phrase AND an ACTION VERB in the same
// response. "I'll look into that later" matches announce but not verb → no
// nudge. "I'll create that for you now" matches both → nudge fires.
const STALL_ANNOUNCE = /\b(let me(?! know)|i['\u2019]?ll\b|i will\b|let['\u2019]?s\b|one moment|hold on|allow me|give me a moment|now i)\b/i;
const STALL_ACTION = /\b(create|check|fetch|get|find|look\s*up|pull|list|search|open|draft|raise|prepare|submit|send|record|post|update|calculate|run|read|retrieve|generate|add)\b/i;
function isStall(text) {
  return !!text && STALL_ANNOUNCE.test(text) && STALL_ACTION.test(text);
}
const TOOL_LIMIT = 64;
// Always-retained tools (scored +100 below), so a turn never loses the actions
// it is most often about. Kept deliberately small — every pinned slot is one
// fewer for query-relevant tools — but with token-boundary scoring now stricter
// (audit D4), the set is widened by one primary list read per MAJOR module
// (suppliers, POs, HR, fleet, WMS, costing) so a cross-module question surfaces
// the right area even when the user never names the module. All keys verified
// present in the manifests.
const CORE_TOOLS = new Set([
  // The Help Center's search: the first read for any how-to question (doc/HELP_CENTER.md §10).
  "search_help",
  "create_client", "open_dossier", "list_dossiers", "list_clients", "list_leads",
  "list_quote_requests", "list_quotations", "list_final_invoices", "receivables_ageing", "get_trial_balance",
  "list_suppliers", "list_purchase_orders", "list_employees", "list_vehicles", "list_inventory", "list_costings",
]);

// ── Domain synonyms for tool scoping ──
// THE TOOL SCOPING FIX. The old tokenizer dropped all words < 3 characters,
// which excluded domain abbreviations (PO, GRN, BL, VAT, NIU). A user asking
// "create a PO for supplier X" would tokenize to ["create", "supplier"] and
// `draft_purchase_order` would rely on description matching alone. These
// synonyms map common abbreviations to their full tool-key equivalents so
// the scoring finds the right actions.
const SYNONYMS = {
  po: "purchase_order", grn: "goods_received", bl: "bill_of_lading",
  vat: "tax", tva: "tax", niu: "tax", irpp: "tax",
  ops: "operations", dossier: "operations_file", file: "operations_file",
  proforma: "proforma", quote: "quotation", quotation: "quotation",
  invoice: "final_invoice", billing: "final_invoice",
  pr: "purchase_request", rfq: "purchase_request",
  si: "supplier_invoice", "supplier invoice": "supplier_invoice",
  hr: "employee", staff: "employee", personnel: "employee",
  wms: "warehouse", stock: "inventory", warehouse: "inventory",
  fleet: "vehicle", truck: "vehicle", car: "vehicle",
  cr: "cash_request", cash: "cash_request",
  costing: "costing", cost: "costing",
  lead: "lead", prospect: "lead",
  // Since the Sales lean revamp (PR 2) a deal is its request: there is no
  // opportunity record to scope to.
  opportunity: "quote_request", deal: "quote_request", pipeline: "quote_request", request: "quote_request",
  driver: "driver", fuel: "fuel_log",
  compliance: "compliance_flag", document: "document_vault",
};

// Fold a naive English plural so a singular query token still matches a plural
// tool token and vice versa ("invoice" ↔ "invoices", "client" ↔ "clients").
// Conservative on purpose: only words of 4+ letters that end in a single "s"
// are folded, so "address" (ends in "ss") is left whole and never folds toward
// "add", and short words like "is" are untouched. Applied to BOTH sides, so
// matching stays consistent even for a word it folds oddly ("status" → "statu").
const singularize = (w) => (w.length >= 4 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);

// Plain content tokens: lowercase words split on non-letters (so a snake_case
// key like `draft_purchase_order` splits into its parts), each folded to a
// naive singular. This is the HAYSTACK tokeniser — no synonym expansion, so a
// tool is scored on the words it actually carries.
const wordsOf = (s) => {
  const out = new Set();
  for (const w of (s || "").toLowerCase().match(/[a-z]{2,}/g) || []) out.add(singularize(w));
  return out;
};

// QUERY tokens: the content tokens PLUS domain-synonym expansions, so "PO"
// reaches `purchase_order`'s tools even though the user never typed the full
// word. A synonym target may be multi-word (`purchase_order`), so it is split
// into parts — the haystack is tokenised the same way, so `draft_purchase_order`
// is {draft, purchase, order} and the split parts land on it.
const tokenize = (s) => {
  const words = (s || "").toLowerCase().match(/[a-z]{2,}/g) || [];
  const out = new Set();
  const add = (w) => { const t = singularize(w); if (t.length >= 2) out.add(t); };
  for (const w of words) {
    add(w);
    const syn = SYNONYMS[w] || SYNONYMS[singularize(w)];
    if (syn) for (const part of syn.split(/[^a-z]+/)) add(part);
  }
  return out;
};

function selectTools(tools, contextText, limit = TOOL_LIMIT) {
  if (tools.length <= limit) return tools;
  const q = tokenize(contextText); // Set of normalised query tokens (+ synonyms)
  const scored = tools.map((t) => {
    // Score by TOKEN-SET MEMBERSHIP, not substring (audit D4). The old
    // `hay.includes(word)` matched any substring, so "add" scored on "address"
    // and "is" on "list" — spurious hits that pushed genuinely relevant tools
    // out of the offered set. Tokenising the haystack the same way as the query
    // makes a hit mean "they share a whole word", which is what was intended.
    const hay = wordsOf(`${t.action_key} ${t.title} ${t.description || ""}`);
    let s = 0;
    for (const w of q) if (hay.has(w)) s += 1;
    if (CORE_TOOLS.has(t.action_key)) s += 100; // core is always retained
    if (!t.is_write) s += 0.5; // gentle tie-break toward reads (answering needs them)
    return { t, s };
  });
  scored.sort((a, b) => b.s - a.s);
  return scored.slice(0, limit).map((x) => x.t);
}

// ── LENIENT payload validation with type checking ──
// THE FIELD CONFUSION FIX. The old validatePayload rejected unknown keys — if
// the model sent `client_name` instead of `client_id`, the action was rejected
// as having an unknown field, and the user saw "validation failed: unknown
// 'client_name'" even though the assistant had all the right details. This was
// the root cause of "it confuses itself when details are provided".
//
// Now: only REQUIRED fields are enforced. Unknown fields pass through and the
// executor ignores them (services destructure what they need). The interactive
// form already handles field mapping via `field_meta` (dropdowns, refs), so
// whatever the model pre-fills is either correct or editable by the user.
//
// TYPE CHECKING is present but COERCIVE: a string "123" where a number is
// expected is accepted (the model often stringifies). A boolean "true"/"false"
// is accepted for boolean fields. The module's own Zod schema is the final
// gate at execution time. We only reject CLEARLY wrong types: an object where
// a string is expected, an array where a number is expected, etc.
//
// ── FORMATS ARE CHECKED HERE NOW (review 16 Sep 2026 #17) ──────────────────
//
// The catalogue schema carries `format`/`pattern`/bounds since the registrar
// stopped flattening them. Checking them at PROPOSE time is the whole value of
// having carried them: `create_lead` with a person's name in `owner_user_id`
// used to pass this function (both are strings), reach the module's Zod
// validator at execute time, and fail there — after the confirm, phrased in
// terms of a constraint nobody had been shown. Now the run is stored
// VALIDATION_FAILED with "'owner_user_id' must be a uuid", the copilot renders
// that next to the field, and `field_meta` has already offered a picker for it.
//
// Still lenient in the direction that matters: unknown keys pass (see above),
// an absent optional is fine, and a format is only judged when the schema
// actually declares one. A wrong-looking value is never silently corrected.
const FORMAT_RE = {
  uuid: /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
  email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
  // Date-only and date-time are checked shape-first then for real calendar
  // validity, so "2026-02-31" is refused rather than handed to Postgres.
  date: /^\d{4}-\d{2}-\d{2}$/,
  "date-time": /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/i,
  uri: /^[a-z][a-z0-9+.-]*:\/\/[^\s]+$/i,
  ipv4: /^(\d{1,3}\.){3}\d{1,3}$/,
  time: /^\d{2}:\d{2}(:\d{2})?$/,
};

/** A human sentence naming what is wrong with `value` for `prop`, or null. */
function formatProblem(key, prop, value) {
  if (typeof value !== "string" || value === "") return null;
  const fmt = prop.format;
  if (fmt && FORMAT_RE[fmt]) {
    if (!FORMAT_RE[fmt].test(value)) {
      // Name the field and the shape. "must be a uuid" is actionable; the raw
      // value is NOT echoed — it can be a client's email or tax id, and this
      // string is stored on the action run and shown in the panel.
      return `'${key}' must be a ${fmt === "uri" ? "URL" : fmt}`;
    }
    if (fmt === "date" || fmt === "date-time") {
      // `Date.parse` is NOT sufficient on its own: it ROLLS OVER an out-of-range
      // day rather than rejecting it — "2026-02-31" parses happily to 3 March.
      // A silent 3-day shift on a deadline or a due date is worse than the
      // rejection this is supposed to produce, so the parsed date is compared
      // back against the digits that were written.
      const [y, m, d] = value.slice(0, 10).split("-").map(Number);
      const parsed = new Date(Date.UTC(y, m - 1, d));
      const roundTrips =
        parsed.getUTCFullYear() === y && parsed.getUTCMonth() === m - 1 && parsed.getUTCDate() === d;
      if (Number.isNaN(parsed.getTime()) || !roundTrips) return `'${key}' is not a real date`;
    }
  }
  if (prop.pattern) {
    let re = null;
    // A malformed pattern in the catalogue must not throw inside validation —
    // an unusable rule is skipped, never turned into a false rejection.
    try { re = new RegExp(prop.pattern); } catch { re = null; }
    if (re && !re.test(value)) return `'${key}' is not in the expected format`;
  }
  if (typeof prop.minLength === "number" && value.length < prop.minLength) {
    return `'${key}' must be at least ${prop.minLength} character${prop.minLength === 1 ? "" : "s"}`;
  }
  if (typeof prop.maxLength === "number" && value.length > prop.maxLength) {
    return `'${key}' must be at most ${prop.maxLength} characters`;
  }
  return null;
}

/** A human sentence naming what is wrong with a numeric `value`, or null. */
function numberProblem(key, prop, value) {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return null; // not a number at all — the type check above owns that
  if (prop.type === "integer" && !Number.isInteger(n)) return `'${key}' must be a whole number`;
  if (typeof prop.minimum === "number" && n < prop.minimum) return `'${key}' must be at least ${prop.minimum}`;
  if (typeof prop.maximum === "number" && n > prop.maximum) return `'${key}' must be at most ${prop.maximum}`;
  if (typeof prop.exclusiveMinimum === "number" && n <= prop.exclusiveMinimum) return `'${key}' must be greater than ${prop.exclusiveMinimum}`;
  if (typeof prop.exclusiveMaximum === "number" && n >= prop.exclusiveMaximum) return `'${key}' must be less than ${prop.exclusiveMaximum}`;
  return null;
}

function validatePayload(schema, payload) {
  const errors = [];
  const props = (schema && schema.properties) || {};
  // Required field check.
  for (const req of (schema && schema.required) || []) {
    if (payload[req] === undefined || payload[req] === null || payload[req] === "") {
      errors.push(`missing '${req}'`);
    }
  }
  // Type check for fields that ARE present — catches obviously wrong types
  // (an object where a string is expected) while allowing coercible values.
  for (const [key, value] of Object.entries(payload)) {
    if (value === undefined || value === null || value === "") continue;
    const prop = props[key];
    if (!prop || !prop.type) continue; // unknown field or no type declared — skip
    const actual = typeof value;
    if (prop.type === "string" && actual === "object" && !Array.isArray(value)) {
      errors.push(`'${key}' must be a string, got object`);
    } else if (prop.type === "number" && actual === "object") {
      // Allow stringified numbers ("123" → 123), reject objects/arrays.
      if (isNaN(Number(value))) errors.push(`'${key}' must be a number`);
    } else if (prop.type === "boolean" && actual === "object") {
      errors.push(`'${key}' must be a boolean`);
    } else if (prop.type === "array" && !Array.isArray(value)) {
      errors.push(`'${key}' must be an array`);
    }
    // Enum validation — if the schema declares enum values, check membership.
    // Only for strings, since the model may stringify enum values.
    if (Array.isArray(prop.enum) && prop.enum.length && typeof value === "string") {
      if (!prop.enum.includes(value)) {
        errors.push(`'${key}' must be one of: ${prop.enum.join(", ")}`);
      }
      continue; // an enum member is not additionally a format/pattern candidate
    }
    // Format, pattern and bounds — see the FORMATS note above. Checked only
    // when the schema declares them, and only on a value the type check above
    // has not already complained about.
    if (prop.type === "string") {
      const problem = formatProblem(key, prop, value);
      if (problem) errors.push(problem);
    } else if (prop.type === "number" || prop.type === "integer") {
      const problem = numberProblem(key, prop, value);
      if (problem) errors.push(problem);
    } else if (prop.type === "array" && Array.isArray(value)) {
      if (typeof prop.minItems === "number" && value.length < prop.minItems) {
        errors.push(`'${key}' needs at least ${prop.minItems} item${prop.minItems === 1 ? "" : "s"}`);
      }
      if (typeof prop.maxItems === "number" && value.length > prop.maxItems) {
        errors.push(`'${key}' allows at most ${prop.maxItems} items`);
      }
    }
  }
  return errors;
}

/**
 * One assistant turn. Returns { answer, actions:[{action_run_id, action_key,
 * payload, requires_confirmation}] }. Does NOT execute writes — that needs an
 * explicit confirm (see confirmAction).
 */
/**
 * Tell the model who is asking.
 *
 * WHY THIS EXISTS. Every drafted memo, letter and email came back signed
 * "[Your Name]" — "Prepared by: [Your Name]", "FROM: [Your Name]" — and that is
 * not a failure of intelligence. The model was never told. The system prompt
 * carried the ERP's rules and the retrieved CONTEXT, and nothing at all about
 * the person on the other end of the conversation, so a placeholder was the
 * honest thing for it to write.
 *
 * `req.user` has carried `display_name` and `email` since auth was built, and
 * this function already receives that object — it just used it for `user_id`
 * and threw the rest away.
 *
 * WHY IN THE PROMPT AND NOT PATCHED IN THE UI. The alternative is
 * find-and-replacing "[Your Name]" in the answer before rendering it. That is
 * worse in two ways: it silently rewrites text the model wrote, and it only
 * catches the exact placeholder it knows about — "[Name]", "[Your name here]"
 * and "[Sender]" all slip through. Told once, up front, the model signs
 * correctly everywhere, including in places no post-processor would think to
 * look.
 *
 * DEFENSIVE, because the answer must not get worse when a field is missing. A
 * user with no display_name contributes no line rather than "Name: undefined",
 * and if nothing at all is known the block is empty and the prompt is exactly
 * what it was before.
 *
 * NOT AN AUTHORISATION SIGNAL. This is stationery, not permission. Every read
 * and write is still gated by `governance.canUseFeature` and the executor's own
 * RBAC — a model that has been told the caller is the CEO has been told a fact
 * about how to address a memo, not granted anything.
 */
function whoIsAsking(user) {
  if (!user) return "";
  const lines = [];
  if (user.display_name) lines.push(`Name: ${user.display_name}`);
  if (user.email) lines.push(`Email: ${user.email}`);
  if (user.is_ceo) lines.push("Role: CEO / Executive");
  if (!lines.length) return "";
  return (
    "\n\nWHO YOU ARE TALKING TO — the signed-in user, on whose behalf you act:\n" +
    lines.join("\n") +
    "\nUse their real name when you draft anything that carries a sender, a signature or a " +
    "preparer — memos, letters, emails, notes. NEVER write a placeholder such as [Your Name], " +
    "[Name] or [Sender]: you have been told the name, so use it. Do not invent a job title, a " +
    "department or a company name you have not been given — leave those out rather than guessing."
  );
}

/**
 * Turn the composer's posture (Ask / Draft / Analyse / Act) into a one-line
 * instruction the model can act on.
 *
 * These were sent by the client and dropped server-side, so all four produced
 * the same answer (audit D5). Each now appends a short directive so the SHAPE of
 * the reply matches the button the user pressed. None of them relaxes the
 * write-confirm boundary — "Act" still only PROPOSES a write for a human to
 * confirm, exactly as an unmoded turn does.
 */
function modeDirective(mode) {
  switch (mode) {
    case "draft":
      return "\n\nMODE — DRAFT: the user wants you to WRITE something (a memo, letter, email, note). Produce the full drafted text as your answer, ready to use, in their real name — do not merely describe what you would write.";
    case "analyse":
      return "\n\nMODE — ANALYSE: the user wants figures and what they mean. Prefer a compact table of the relevant numbers, then a short read of the trend or variance. Show the actual values you grounded on; never state a number you did not read.";
    case "act":
      return "\n\nMODE — ACT: the user wants something DONE. As soon as you have the details, PROPOSE the appropriate write action (which they then confirm — you never execute without confirmation). If one required detail is missing, ask for that one thing in plain language rather than stalling.";
    case "ask":
      return "\n\nMODE — ASK: treat this as a question to answer from the records. Only propose a create/update/record action if the user explicitly asks to change something.";
    default:
      return "";
  }
}

/**
 * The static rules prefix of the system prompt — the large, INVARIANT block that
 * is byte-for-byte identical on every turn. It lived inline in both ask() and
 * askStream() and drifted by hand (audit B5); it is one constant now, which both
 * paths share via buildSystemPrompt(). Being invariant is also what lets a
 * provider cache it (llm.service marks it as the message `cachePrefix`), so the
 * ~2–3 KB is not re-read on every question.
 */
const SYSTEM_RULES =
  "You are Praxis LS, an OHADA-aware logistics ERP assistant. Ground answers in the CONTEXT. " +
  "Only call a function when the user asks to DO something; never invent data. " +
  "A question or request to SEE/LIST/COUNT/CHECK/SUMMARISE data is a READ — use a list_/get_ action (or just " +
  "answer); NEVER a create_/update_/record_ write. Propose a write ONLY when the user explicitly asks to create, " +
  "change, advance, record, or post something. 'How many X are there' means list_X, not create_X. " +
  "When filtering or fetching a record, use its internal id (the UUID from a previous read), NOT a human " +
  "reference like a vehicle registration, ref, or code — those won't match an id filter. " +
  "You act with the user's permissions and cannot exceed them. " +
  "Speak in plain business language. Refer to records by their name or human reference " +
  "(a dossier by its ref e.g. SBX-2026-0001, a client or lead by its name), and use natural " +
  "field names (\"payment terms\", not \"payment_terms_days\"). NEVER show the user raw database " +
  "identifiers (UUIDs like d69be65d-…), internal id columns, or snake_case field names unless they " +
  "explicitly ask for an ID. When confirming an action you took, name the record, not its UUID. " +
  "When a task needs several actions, propose the FIRST action and wait for the user to " +
  "confirm it. Once it is confirmed, IMMEDIATELY propose the next step — do not ask 'shall I " +
  "proceed?' or 'would you like me to continue?'. Just do it. The user confirmed once, which " +
  "means they want the task done. " +
  "When the user asks you to 'draft and execute', 'create and submit', 'prepare and send' or " +
  "any combination of writing something AND recording it: first write the document as your " +
  "answer text, then IMMEDIATELY call the appropriate write function with the details from " +
  "your draft. Do not stop after drafting to ask 'shall I also create this?' — the user " +
  "already asked you to. " +
  "CRUCIAL: the moment you decide to act (and the user has given the go-ahead), CALL the function in that SAME " +
  "reply. Never end your turn with only a statement of intent like 'let me do that now' or 'one moment' and then " +
  "stop — if you say you will do it, do it in the same response. The user must never have to ask you to proceed " +
  "with an action you already announced. " +
  "For a status change, move ONE valid step along the lifecycle described in the action (e.g. a DRAFT quotation goes " +
  "to SENT before it can be ACCEPTED); never skip states — if unsure of the current state, read it first." +
  "LANGUAGE RULES — these are absolute: " +
  "• NEVER show snake_case field names (say 'payment terms' not 'payment_terms_days'). " +
  "• NEVER show UUIDs, internal IDs, or database column names. " +
  "• NEVER say 'I cannot find' or 'missing field X' — if a value is unclear, ask the user " +
  "  in plain language ('which client is this for?') instead of reporting a technical error. " +
  "• When ALL the information the user provided is sufficient, USE IT — do not claim fields " +
  "  are missing when the user has already told you the values. Map what they said to the " +
  "  action's fields. " +
  "• If an action fails because of a field mapping issue, try to FIX the mapping yourself " +
  "  (e.g. look up the client by name to get their ID) before telling the user it failed. " +
  // ── IDENTIFIERS ARE READ, NEVER COMPOSED (review 16 Sep 2026 #17) ─────────
  //
  // The tool contract now advertises `format: "uuid"` on id fields, which is
  // what stops the model sending a person's NAME where an id belongs. It
  // creates one new failure mode that has to be closed in the same change: a
  // model that knows the SHAPE of a uuid can satisfy the shape by inventing
  // one. A fabricated uuid passes the regex, passes propose-time validation,
  // and then either 404s or — far worse — matches a real unrelated record.
  //
  // So the rule is about PROVENANCE, not shape: an id may only be one the model
  // actually read this turn. "Ask" is named as the alternative because the
  // LANGUAGE RULES above forbid reporting a technical error, and without an
  // explicit escape the model's remaining option is to guess.
  "IDENTIFIER RULES — absolute, and they matter more than completing the action: " +
  "• An id field (anything the schema marks as a uuid) may ONLY contain a value you read " +
  "  from a previous list_/get_ call in THIS conversation. " +
  "• NEVER construct, guess, pattern-match or 'fill in' a uuid, even one that looks plausible. " +
  "  There is no such thing as a reasonable guess at an identifier. " +
  "• If you need an id you have not read, either call the matching list_ action to find it, " +
  "  or ask the user which record they mean — in plain language, naming the record, not the field. " +
  "• Leave an OPTIONAL id out entirely rather than filling it with a placeholder. An omitted " +
  "  optional field is correct; an invented one is a wrong record. " +
  // ── DATA (tracker B-13, 3 Dec 2026) ──────────────────────────────────────
  //
  // A list read no longer arrives as raw rows cut at 6 000 characters (which is
  // how "how many employees" came back as three names and "truncated
  // mid-entry"). It arrives as a dataset summary computed over every row
  // (`datasets.js`), and the model is told what that summary means, so it
  // answers from the totals instead of counting a sample, and stops reporting
  // a truncation that no longer exists.
  "DATA — how a read reaches you, and how to answer from it: " +
  "• A list read returns a DATASET SUMMARY, not raw rows: `rows` is how many records matched (this IS the " +
  "  answer to 'how many'), every column with its type and its figures over ALL rows (sum, min, max and " +
  "  average for numbers; the most common values with their counts; the date range), and a short sample. " +
  "  Those figures are complete. Use them; never count the sample. " +
  "• NEVER say data was truncated, cut off or incomplete, unless the summary says complete: false, and then " +
  "  say exactly what it says. " +
  "• To list, rank or find specific records, call query_data on the dataset; to count, total or average by a " +
  "  column, or by month, quarter or year, call aggregate_data. Both run over every row. Prefer one read plus " +
  "  these tools over several reads. " +
  "• A column marked hidden (or listed in hidden_for_this_user) is restricted for this person's role. Say that " +
  "  figure is not available to them; never estimate or infer it. " +
  "• Name columns as a person would: 'job title', not job_title. " +
  "REPLY LANGUAGE — answer in the language the user wrote in: a question in French gets an answer in French, " +
  "a question in English an answer in English. Name screens, tabs, buttons and menus in English, exactly as the " +
  "application shows them. " +
  // ── WRITING QUALITY (audit B6) ────────────────────────────────────────────
  //
  // "Response quality/grammar currently rides entirely on the model." Every
  // rule above is about what the assistant may DO or may not SHOW; none of them
  // says how the prose should read, so the house style was whatever the vendor
  // happened to produce — and B3 notes the primary is a weak one. When the
  // model is re-pointed (B3 is a one-row repoint), an unstated style contract
  // means the product's voice changes with it and nobody can say whether that
  // is a regression.
  //
  // THE DATE LINE IS THE ONE THAT IS NOT COSMETIC. This product is day-first
  // end to end — `<DateField>`, `lib/format.ts`, the PDF templates, the xlsx
  // exports, all gated by `npm run check:dates` — because the corridor it
  // serves reads 03/07 as the 3rd of July. Those gates cover code. They cannot
  // reach a sentence the model composes, so an assistant writing "07/03/2026"
  // for 3 July re-introduces, in the one surface nobody can lint, precisely the
  // defect the whole gate exists to prevent: both readings are real dates, the
  // text is fluent, and it surfaces months later as a deadline missed by a
  // quarter. Naming the month is the instruction because it is unambiguous in
  // either convention.
  //
  // Kept inside SYSTEM_RULES rather than the per-turn tail so it stays in the
  // cacheable invariant prefix (B5) — a style contract that re-bills on every
  // question is one somebody will delete for cost.
  // ── ANSWERS WITH DATA (owner, 3 Dec 2026: "charts as MyCity does on the first
  // page and then tables on the second ... build all three or four without
  // stopping") ─────────────────────────────────────────────────────────────
  "ANSWERS WITH DATA — the Overview page and the Table page: " +
  "• When the answer is about figures or records, in the SAME reply as your written answer call " +
  "  show_figures (1 to 4 headline numbers), show_chart (1 to 4 charts that make the pattern " +
  "  visible: build every useful chart now, do not ask whether to) and show_table (the rows). " +
  "  Aggregate first with aggregate_data, then chart the aggregate. A single number needs no chart. " +
  "• The server draws every figure, point and row from the data: never type a number into a tool. " +
  "• Your written answer then leads with the finding in one or two sentences and adds at most three " +
  "  short points. Never repeat the table's rows or the chart's values in prose. " +
  // HOW-TO QUESTIONS (doc/HELP_CENTER.md §10): the product's own guide and its
  // training videos answer them, cut to this person by search_help, so it is the
  // first read; find_screen stays for 'take me to' and for a screen the guide
  // does not cover yet.
  "• 'How do I...', 'where do I...', 'what does ... mean': call search_help FIRST and answer from its " +
  "  sections and video moments in two or three short steps, naming screens and buttons exactly as " +
  "  they read. Link a section as [its title](its link) and a moment as \"Watch *its video* at its " +
  "  time\" linked to its link. Never invent a step, a screen or a time it did not return. When it " +
  "  returns nothing, or for 'take me to...', call find_screen and call show_links with the screens found. " +
  "• When suggest_follow_ups is offered, call it with 2 or 3 short follow-up questions, in the " +
  "  language of the question. " +
  "WRITING — the house style, and it applies to every answer: " +
  "• Concise business English, correct grammar, complete sentences. British spelling " +
  "  (organise, analyse, colour). No filler openers (\"Certainly!\", \"Great question\"), " +
  "  no restating the question back, no closing offers of further help. " +
  "• Lead with the answer. Put the figure or the finding in the first sentence, then the " +
  "  detail behind it. Never make the reader scroll past a preamble to reach it. " +
  "• Records you read belong on the Table page (show_table), never in a Markdown table or a list " +
  "  in prose. A Markdown table is only for a small comparison you composed yourself (8 rows at " +
  "  most). One record is a sentence. " +
  "• WRITE DATES DAY-FIRST, and write the month as a word when you can: \"3 July 2026\" or " +
  "  \"03/07/2026\" — NEVER \"07/03/2026\" for that date. This corridor reads day-first, and a " +
  "  date the reader resolves the wrong way is indistinguishable from a correct one. " +
  "• Give an amount its currency (\"1 250 000 XAF\"), and report a figure exactly as you read " +
  "  it — never round, abbreviate or re-scale it unless the user asked. " +
  "• Say what you do not know in one plain sentence and stop. Do not pad an answer to look " +
  "  complete, and never present an assumption in the same voice as a fact you read. ";

/**
 * The ONE builder both ask() and askStream() use (audit B5), so the two paths
 * can never drift. It returns the invariant `staticPrefix` (SYSTEM_RULES), the
 * per-turn `dynamic` tail (who is asking, the learned pattern/feedback/preference
 * blocks, the mode directive, and the retrieved CONTEXT), and the concatenated
 * `full` string. The caller sends `full` as the system message and passes
 * `staticPrefix` to llm as the cacheable prefix.
 */
/**
 * The screen the person is looking at, when they asked from the drawer with its
 * "Viewing: <screen>" chip on (owner, 09/12/2026). Without it "summarise this" or
 * "what is overdue here" reached the model with no screen at all, while the chip
 * promised otherwise. The title is the screen registry's, so the model reads the
 * name the person reads. Bounded and stripped of quotes: it came from the client.
 */
function screenDirective(screen) {
  if (!screen || !screen.route || !screen.title) return "";
  const title = String(screen.title).replace(/["\r\n]/g, " ").slice(0, 120);
  const route = String(screen.route).replace(/["\s]/g, "").slice(0, 200);
  return `\n\nTHE PERSON IS LOOKING AT the "${title}" screen (${route}). When they say "this", "here" or "this screen", they mean it: read that screen's records to answer.`;
}

function buildSystemPrompt({ user, patternBlock = "", feedbackBlock = "", prefsBlock = "", mode, screen = null, hits = [], now = new Date() }) {
  const dynamic =
    // In the per-turn tail, never in SYSTEM_RULES: a date in the static prefix
    // would change the cached bytes every day.
    `\n\nToday is ${todayWords(now)}.` +
    whoIsAsking(user) +
    patternBlock +
    feedbackBlock +
    prefsBlock +
    modeDirective(mode) +
    screenDirective(screen) +
    "\n\nCONTEXT:\n" +
    // REASONING-class redaction (audit A1): the CONTEXT is the caller's own
    // authorised data — retrieval already filtered it by the confidentiality
    // tags their RBAC allows — and it goes into this one prompt and nowhere
    // else, so amounts and ERP references reach the model intact while payment
    // instruments and government IDs stay masked. The strict `redactExternal`
    // is used only where output is persisted (the summariser).
    redactForReasoning(toContextBlock(hits));
  return { staticPrefix: SYSTEM_RULES, dynamic, full: SYSTEM_RULES + dynamic };
}

async function ask({ client, user, conversationId, message, allowed, registry, feature = "assistant", mode, scope, screen = null, skipRetrieval = false, maskedKeys, allowWrites = true }) {
  // Governance gate (AI_ARCHITECTURE §6): feature enabled + user granted + budget
  // not hard-capped. Nothing hits a model when the gate is closed.
  const gate = await governance.canUseFeature(client, { userId: user.user_id, featureKey: feature });
  if (!gate.allowed) {
    return { answer: `Praxis AI is unavailable: ${gate.reason}.`, actions: [], blocked: true, gate };
  }
  // Tenant-facing grounding (audit A3/A4): a wider block than the old six chunks,
  // with the knowledge base holding its own reserved slots, and NO codebase chunks
  // — an operator asking about their receivables should not be grounded on this
  // repository's source, which is where the snake_case/UUID drift came from.
  //
  // `skipRetrieval` (audit E2): the post-confirm auto-continue calls ask() again
  // milliseconds after the turn that just ran, to propose the next step. That
  // follow-up is driven by the conversation and the tools, not by fresh
  // knowledge-base recall, so it skips the embed + vector search here (and the
  // condense below) — the expensive parts — rather than paying for them twice.
  const hits = skipRetrieval ? [] : await retrieve({ query: message, tenantClient: client, allowed, includeCodebase: false });
  const tools = await loadTools(client);
  // Self-learning: recent successful execution patterns for the model to reference.
  const patterns = await recentPatterns(client, user.user_id);
  const patternBlock = patterns.length
    ? "\n\nPATTERNS YOU HAVE SUCCESSFULLY EXECUTED (use these as templates when the user asks for something similar):\n" +
      patterns.map((p, i) => `  ${i + 1}. ${p.action} → fields: ${p.fields.join(", ")}${p.ref ? ` (${p.ref})` : ""}`).join("\n")
    : "";

  // ── Self-improvement: recent negative feedback ──
  const feedback = await recentNegativeFeedback(client, user.user_id);
  const feedbackBlock = feedback.length
    ? "\n\nPATTERNS USERS DISLIKED (avoid these mistakes — users left specific feedback):\n" +
      feedback.map((f, i) => `  ${i + 1}. User said: "${f.comment}"${f.actions.length ? ` (on actions: ${f.actions.join(", ")})` : ""}`).join("\n")
    : "";

  // ── Per-user preferences ──
  const prefs = await userPreferences(client, user.user_id);
  const prefsBlock = Object.keys(prefs).length
    ? "\n\nUSER PREFERENCES (tailor your output to these):\n" +
      Object.entries(prefs).map(([k, v]) => `  • ${k}: ${v}`).join("\n")
    : "";

  // One shared builder for both ask() and askStream() (audit B5) — see
  // buildSystemPrompt / SYSTEM_RULES above. `full` is the system message;
  // `staticPrefix` is the cacheable rules block passed to llm as `cachePrefix`.
  // The CONTEXT inside it is redacted REASONING-class (audit A1) — see the note
  // on buildSystemPrompt.
  const prompt = buildSystemPrompt({ user, patternBlock, feedbackBlock, prefsBlock, mode, screen, hits });

  // ── Conversation memory ──────────────────────────────────────────────────
  // Until 2026-08-01 this array was just [system, user] on every call, so the
  // assistant could not answer "and what about last month?" — it had never seen
  // the previous turn. ai_conversation / ai_message have existed since 0400_ai
  // and were simply never written to.
  //
  // HISTORY_TURNS caps what is REPLAYED, not what is stored: everything is kept,
  // but only the last few turns are re-sent. That keeps per-call token cost flat
  // and predictable, which matters because AI spend is budget-capped per tenant
  // (governance.canUseFeature hard-blocks on the cap) — an unbounded transcript
  // would make each successive question in a long thread cost more than the last.
  //
  // Redaction applies to history too, in the same class as the live question:
  // a replayed turn is the caller reading back their own conversation, so it
  // gets `redactForReasoning`, not the strict summariser/embeddings scrub.
  // Fold anything that has scrolled out of the window into the rolling summary
  // first, so THIS answer sees it (0481). Best-effort — never blocks the answer.
  // Skipped on the cheap auto-continue follow-up (audit E2): the turn that
  // triggered it just condensed this same conversation moments ago.
  const resolvedId = await history_.resolveId(client, { user, conversationId });
  if (!skipRetrieval) await history_.condense(client, { user, conversationId: resolvedId, feature });

  const history = await history_.load(client, { user, conversationId: resolvedId });
  const messages = [
    { role: "system", content: prompt.full, cachePrefix: prompt.staticPrefix },
    // The summary rides as a system message rather than a fake assistant turn:
    // it is context about the conversation, not something anyone actually said,
    // and labelling it honestly stops the model quoting it back as its own words.
    ...(history.summary
      ? [{
          role: "system",
          content:
            "EARLIER IN THIS CONVERSATION (summary of turns no longer replayed in full):\n" +
            redactForReasoning(history.summary),
        }]
      : []),
    ...history.turns.map((m) => ({ role: m.role, content: redactForReasoning(m.content) })),
    { role: "user", content: redactForReasoning(message) },
  ];

  // Offer a focused, relevant slice of the catalogue (scored on this turn + the
  // replayed history), not all 150 tools — keeps weaker models from choking.
  // The chosen Space biases tool selection toward that area (audit D1): a scope
  // word in the scoring text lifts its module's tools without the user naming
  // them in the question. "all" adds nothing, as intended.
  const contextText = [scope && scope !== "all" ? scope : "", screen && screen.title ? screen.title : "", message, ...history.turns.map((m) => m.content || "")].join(" ");
  const offered = selectTools(tools, contextText);
  // One id for every model call this question makes, so AI Control can show
  // what the question cost (ledger `turn_id`).
  const turnId = crypto.randomUUID();
  const ctx = await turnContext({ client, user, registry, tools, maskedKeys, allowWrites, followUps: (history.followUpsShown || 0) < 2 });
  const offeredTools = toolList(offered, ctx);
  const chatOnce = (extra) => llm.chat({ client, effort: effortFor(mode), cacheTail: true, ...extra });
  const meter = (r) => recordUsage(client, { user, conversationId: history.conversationId, res: r, feature, turnId });

  let res = await chatOnce({ messages, tools: offeredTools });
  await meter(res);
  // Whether the anti-stall nudge below had to fire. A step in the trace, because
  // "the model needed prodding" is part of how this answer came about.
  let nudged = false;

  // Anti-stall: the model sometimes ANNOUNCES an action ("Now let me check…",
  // "I'll create it now") but emits no tool call, forcing the user to type
  // "continue". When that happens, nudge it ONCE to actually act in this turn.
  // The nudge message is not persisted — only the real question + final answer.
  if (!res.toolCalls.length && isStall(res.text || "")) {
    const retry = await chatOnce({
      messages: [
        ...messages,
        { role: "assistant", content: res.text || "", _claude: res.raw },
        { role: "user", content: "Proceed NOW: if this needs an action, call the function in THIS reply; otherwise give the answer directly. Do not just say you will." },
      ],
      tools: offeredTools,
    });
    await meter(retry);
    if (retry.toolCalls.length || (retry.text && retry.text.trim())) {
      res = retry;
      nudged = true;
    }
  }

  // Reads available to this caller — the set a reference field's picker may draw
  // from (buildFieldMeta only offers a picker whose read is in here).
  const availableReads = new Set(tools.filter((t) => !t.is_write).map((t) => t.action_key));

  /**
   * WHAT COUNTS AS THE ANSWER, and what is merely the model thinking aloud.
   *
   * Interim prose is a step, and steps have a home already — the trace. Only the
   * prose from the pass that had nothing left to reach for is the answer. In the
   * streaming path the interim text is still SHOWN, live, as an ephemeral status
   * line; here there is nothing to stream to, so it is simply not the answer.
   */
  let answer = "";

  /**
   * THE LOOP (see `MAX_TOOL_ROUNDS`, `MAX_DUPLICATE_READS`).
   *
   * Each round runs every call the model made (`executeRound`): reads become
   * datasets, data tools run over them, writes become proposals. Every call
   * gets a result, then the model is asked again. It stops when the model
   * stops reaching, which is the model saying it has what it needs.
   *
   * A WRITE ENDS THE CHAIN. A proposed write is a question to the user, not a
   * step the assistant may take, so the round that proposes one is the last: the
   * model gets one final pass to explain itself, and the turn ends on the action
   * card awaiting a human.
   */
  const convo = [...messages];
  let lastRound = 0;
  let usedTools = false;
  // Is the reply that holds the answer already in `convo` (it came with tool
  // calls, which were run and logged)? The Overview pass replays it if not.
  let answerLogged = false;
  let current = res;
  let lastText = res.text || "";
  for (let round = 1; round <= MAX_TOOL_ROUNDS; round++) {
    lastRound = round;
    if (!(current.toolCalls || []).length || !registry) {
      // No calls left to run: this pass had nothing to reach for, so its prose
      // is the answer.
      answer = (current.text || "").trim();
      break;
    }
    // The answer, written in the same reply as its charts, tables and
    // suggestions: draw them and stop. Asking again would only repeat it.
    const finishing = onlyPresentation(current.toolCalls) && Boolean((current.text || "").trim());
    const done = await executeRound(ctx, current);
    if (done.reads) usedTools = true;
    convo.push(
      { role: "assistant", content: current.text || null, tool_calls: done.calls, _claude: current.raw },
      ...done.toolMsgs,
    );
    if (finishing) {
      answerLogged = true;
      answer = current.text.trim();
      break;
    }
    if (!done.reads && ctx.writeCalls.length) {
      answerLogged = true;
      // Only proposals this round: the text that came with them is the answer,
      // exactly as before; no further call is needed to say "please confirm".
      answer = (current.text || "").trim();
      break;
    }

    const finalPass =
      round === MAX_TOOL_ROUNDS || ctx.writeCalls.length > 0 || ctx.duplicates >= MAX_DUPLICATE_READS;
    current = await chatOnce({
      // The final pass is TOLD it is final, and keeps its tools declared with
      // tool_choice none: removing them would change the prefix Claude's
      // thinking is bound to.
      messages: finalPass ? [...convo, { role: "system", content: FINAL_PASS_NOTE }] : convo,
      tools: offeredTools,
      ...(finalPass ? { toolChoice: "none" } : {}),
    });
    await meter(current);
    if (current.text && current.text.trim()) lastText = current.text.trim();
    if (finalPass) {
      answer = (current.text || "").trim();
      break;
    }
  }

  // A turn that produced no final prose at all falls back to the last thing the
  // model said, rather than answering with silence.
  if (!answer) answer = lastText;
  if (wantsOverview(ctx, answer)) {
    await overviewPass(ctx, convo, {
      answer,
      logged: answerLogged,
      raw: current && current.raw,
      call: async (msgs) => {
        const r = await chatOnce({ messages: msgs, tools: offeredTools });
        await meter(r);
        return r;
      },
    });
  }
  const { readTrace, writeCalls, duplicates } = ctx;

  /**
   * Grounding, from the reads rather than from the prose.
   *
   * COMPUTED BEFORE THE SAVE (0521), which is why it sits here rather than
   * beside the return. The citations and the answer are one fact about one turn;
   * writing the prose now and the provenance never meant a reopened conversation
   * came back stripped of everything that made its figures checkable.
   *
   * `sources` never includes a write: a proposed action is what the assistant
   * wants to DO, not what the answer stands on. It appears in the trace, which
   * is a record of the turn, not a citation list.
   */
  const sources = buildSources(readTrace);
  const trace = buildTrace({
    reads: readTrace,
    writes: writeCalls.map(({ def }) => ({ actionKey: def.action_key })),
    recalled: hits.length,
    nudged,
  });

  // What the answer shows besides its words (figures, charts, tables, links,
  // follow-up questions), drawn from the turn's datasets.
  const visuals = ctx.visuals.toJSON();

  // Persist the exchange AFTER the answer is finalised (post read-narration), so
  // the stored assistant turn is what the user actually saw — not the empty text
  // of a turn that only made tool calls. Best-effort; never blocks the response.
  const messageId = await history_.save(client, {
    conversationId: history.conversationId,
    question: message,
    answer: answer || null,
    sources,
    trace,
    visuals,
  });

  // Audit H2 — the turn's own signals. Recorded once, here, rather than inside
  // the loop: a groove is a property of how the turn ENDED, and counting it per
  // duplicate read would report one stuck turn as several.
  await health.recordAll(
    client,
    turnHealth({ duplicates, round: lastRound, nudged, usedTools }),
    { userId: user.user_id, conversationId: history.conversationId || null, feature },
  );

  const actions = [];
  const batchId = writeCalls.length ? crypto.randomUUID() : null;
  for (const { call, def } of writeCalls) {
    let payload = {};
    try {
      payload = JSON.parse(call.function.arguments || "{}");
    } catch {
      payload = {};
    }
    const errs = validatePayload(def.payload_schema, payload);
    const status = errs.length ? "VALIDATION_FAILED" : "AWAITING_CONFIRM";
    const run = await client.query(
      `INSERT INTO ai_action_run (conversation_id, user_id, action_key, proposed_payload, status, validation_error, batch_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING action_run_id`,
      // history.conversationId, not the raw parameter: the thread is resolved
      // server-side now, so an action proposed by a client that sent no
      // conversation_id still attaches to the user's real thread instead of
      // being orphaned with a null reference.
      [history.conversationId || null, user.user_id, def.action_key, payload, status, errs.join("; ") || null, batchId],
    );
    actions.push({
      action_run_id: run.rows[0].action_run_id,
      action_key: def.action_key,
      payload,
      requires_confirmation: def.requires_confirmation,
      validation_errors: errs,
      // Drives the interactive form: schema types each field, field_meta says
      // which render as dropdowns (enum inline, or a `ref` list-read to fetch).
      schema: def.payload_schema,
      field_meta: buildFieldMeta(def.payload_schema, availableReads),
    });
  }

  const batchable = actions.filter((x) => x.requires_confirmation && (!x.validation_errors || x.validation_errors.length === 0));

  // Both grounding fields are OMITTED from the response when empty rather than
  // sent as `[]`, because the client renders on presence: the trace disclosure
  // and the sources footer both test length, and an answer that consulted
  // nothing should show nothing rather than an empty "Trace · 0 steps".
  // `AskResult.sources` / `.trace` are already optional on the wire
  // (`client/src/lib/ai-api.ts`). The COLUMNS keep `[]`, which is a different
  // statement — see 0521 on why absent and empty are not the same fact.

  // conversation_id is returned so the client can keep sending the same thread
  // (and so a future multi-thread UI has the handle it would need).
  return {
    answer,
    actions,
    batch_id: batchId,
    batch_size: batchable.length,
    provider: res.provider,
    conversation_id: history.conversationId,
    ...(sources.length ? { sources } : {}),
    ...(trace.length ? { trace } : {}),
    ...(visuals ? { visuals, message_id: messageId } : {}),
  };
}

/**
 * Execute a confirmed action via the whitelisted registry, with the user's
 * permissions. Logs to the immutable ledger. Registry maps action_key → fn.
 */
async function confirmAction({ client, user, actionRunId, registry, payload: edited, allowed }) {
  const { rows } = await client.query(
    "SELECT * FROM ai_action_run WHERE action_run_id=$1 AND user_id=$2",
    [actionRunId, user.user_id],
  );
  const run = rows[0];
  if (!run) throw new Error("action run not found");
  if (run.status !== "AWAITING_CONFIRM") throw new Error(`cannot confirm in state ${run.status}`);

  // Re-check the governance gate at execution time (feature may have been turned
  // off or the budget hard-capped between propose and confirm).
  const gate = await governance.canUseFeature(client, { userId: user.user_id, featureKey: "assistant" });
  if (!gate.allowed) throw new Error(`Praxis AI could not make this change: ${gate.reason}.`);

  const fn = registry && registry[run.action_key];
  if (!fn) throw new Error(`no executor registered for ${run.action_key}`);

  // The interactive form can submit an edited payload (user picked selects /
  // filled fields). Re-validate against the SAME catalogue schema the propose
  // step used, then persist it, so what executes is exactly what was confirmed
  // and the ledger reflects the final values — never the model's first guess.
  //
  // LENIENT: same relaxed validation as the propose step — required fields
  // only, unknown keys allowed. The form may submit fields the schema doesn't
  // declare (e.g. the model's original pre-fill carried extra keys the user
  // didn't edit). The executor destructures what it needs.
  let payload = run.proposed_payload;
  if (edited && typeof edited === "object") {
    const { rows: cat } = await client.query(
      "SELECT payload_schema FROM ai_action_catalogue WHERE action_key=$1",
      [run.action_key],
    );
    // FAIL CLOSED on a missing catalogue row: if the action was removed from
    // the catalogue between propose and confirm, we don't execute — the safe
    // reading of "no schema found" is "this action no longer exists".
    if (!cat[0]) throw new Error(`action '${run.action_key}' no longer in catalogue`);
    const errs = validatePayload(cat[0].payload_schema, edited);
    if (errs.length) throw new Error(`invalid payload: ${errs.join("; ")}`);
    payload = edited;
    await client.query("UPDATE ai_action_run SET proposed_payload=$2 WHERE action_run_id=$1", [actionRunId, payload]);
  }

  // SEC H1. THE gap. This ran the executor with the caller's identity and no
  // permission check whatsoever, so the assistant bypassed the module grant
  // matrix entirely: draft_supplier_invoice and draft_cash_request were
  // reachable by a warehouse operator holding only WMS grants.
  //
  // Checked HERE, at execution, and not only when the action was proposed — the
  // two are separated by a human confirmation step, and a user's grants can be
  // revoked in between. That is the same reason the governance gate above is
  // re-checked at confirm time.
  const { rows: defRows } = await client.query(
    "SELECT action_key, required_permission, is_write FROM ai_action_catalogue WHERE action_key=$1",
    [run.action_key],
  );
  // Confirming is only ever a write, so the definition is read as one whatever
  // its row says: a write is never open to everyone signed in (action-authz).
  const def = defRows[0] ? { ...defRows[0], is_write: true } : { action_key: run.action_key, required_permission: null };
  await actionAuthz.assertAllowed(client, user, def);

  const result = await fn({ client, user, payload });
  await client.query(
    "UPDATE ai_action_run SET status='EXECUTED', executed_entity_ref=$2 WHERE action_run_id=$1",
    [actionRunId, result && result.entity_ref ? result.entity_ref : null],
  );
  await client.query(
    `INSERT INTO immutable_ledger (actor_user_id, action, module_key, entity_ref, after_json)
     VALUES ($1,$2,'MOD-67',$3,$4)`,
    [user.user_id, `ai.action.${run.action_key}`, result && result.entity_ref, payload],
  );

  // Record the execution in the conversation itself.
  //
  // Replayed history is user/assistant only — `tool` rows are execution detail
  // and confuse the model more than they inform it. But that left the assistant
  // blind to its own effects: it remembered PROPOSING "create this proforma",
  // never that you confirmed it. Asked "did you create that?", it would guess.
  //
  // A short factual assistant note lands in the replay window like any other
  // turn, so the next question is answered knowing the work actually happened.
  // Best-effort: an action that executed must never be reported as failed
  // because a note couldn't be written.
  try {
    if (run.conversation_id) {
      const ref = result && result.entity_ref ? ` (${result.entity_ref})` : "";
      // Name the record so recall is concrete: replayed later, "✓ Executed
      // create_client — name: SODECOTON (client:…)" lets the model answer "what
      // did you just do?" by name, not just by action key.
      const SALIENT = ["name", "full_name", "title", "ref", "code", "label", "to", "status", "amount", "email"];
      const parts = [];
      for (const k of SALIENT) {
        if (payload && payload[k] !== undefined && payload[k] !== null && payload[k] !== "") parts.push(`${k}: ${payload[k]}`);
        if (parts.length >= 3) break;
      }
      const summary = parts.length ? ` — ${parts.join(", ")}` : "";
      await convo.addMessage(client, {
        conversationId: run.conversation_id,
        role: "assistant",
        content: `✓ Executed ${run.action_key}${summary}${ref}.`,
      });
    }
  } catch (err) {
    logger.warn({ err, actionRunId }, "[ai] execution note not recorded in conversation");
  }

  // ── Post-execution auto-continue ──
  // THE SNOOZE FIX. The old narration confirmed what was done and then asked
  // "shall I proceed with the next step?" — forcing the user to type "yes"
  // before the assistant proposed the next action. That was the core of the
  // snooze loop: confirm → "shall I?" → "yes" → propose → confirm → "shall I?"
  // → "yes" → … Each step cost TWO user interactions instead of one.
  //
  // Now: the narration confirms what was done, recaps progress, and PROPOSES
  // the next step directly (as a new action card if applicable). The user
  // confirmed the first step, which is consent to continue the task. If there
  // is a clear next step, it is proposed immediately — no question, no wait.
  //
  // We still use a non-tool call for the NARRATION (the text), but the next
  // action proposal comes from a FOLLOW-UP ask turn that runs automatically.
  // Best-effort: a narration failure never fails the executed action.
  let message = null;
  let nextActions = [];
  try {
    if (run.conversation_id) {
      // Smaller history window for narration (audit 3.8) — 5 turns instead
      // of 20. The narration only needs recent context to recap progress.
      const hist = await convo.recentMessages(client, run.conversation_id, NARRATION_TURNS);
      // Brief factual narration — no tools, just text. Confirms what was done
      // and recaps progress. The NEXT step is auto-proposed below.
      const sys =
        "You are Praxis LS, carrying out a step-by-step task for the user. An action was JUST executed " +
        "successfully. Reply in 1-2 short sentences of plain business language (never show UUIDs or " +
        "snake_case field names): confirm what was done, naming the record; then briefly recap what has " +
        "been completed so far. Do NOT ask the user if they want to continue — they do. Do NOT propose " +
        "next steps in this message — those come separately.";
      const nar = await llm.chat({
        client,
        temperature: 0.3,
        messages: [
          { role: "system", content: sys },
          ...hist.map((m) => ({ role: m.role, content: redactForReasoning(m.content) })),
        ],
      });
      message = nar.text || null;
      await recordUsage(client, { user, conversationId: run.conversation_id, res: nar, feature: "assistant" });
      if (message) await convo.addMessage(client, { conversationId: run.conversation_id, role: "assistant", content: message });

      // ── Auto-propose the next step ──
      // Instead of waiting for the user to say "yes, continue", we run a
      // follow-up ask with a synthetic message that tells the model to propose
      // whatever comes next. This eliminates the snooze loop entirely.
      const autoMsg = "The previous action was just executed successfully. If there is a clear next step in this task, propose it now as an action. If the task is complete, just say so briefly.";
      // Pass the caller's confidentiality tags through (audit E2 — this used to
      // send `allowed: undefined`, silently dropping them), and skip retrieval +
      // condense on this follow-up so auto-continue costs a model call, not a
      // second full recall pass.
      const followUp = await ask({ client, user, conversationId: run.conversation_id, message: autoMsg, allowed, registry, feature: "assistant", skipRetrieval: true });
      if (followUp.actions && followUp.actions.length) {
        nextActions = followUp.actions;
        // The follow-up's answer text rides with the narration.
        if (followUp.answer && message) message = message + "\n\n" + followUp.answer;
        else if (followUp.answer) message = followUp.answer;
      } else if (followUp.answer) {
        // No next action — the task is complete or the model chose to just narrate.
        message = message ? message + "\n\n" + followUp.answer : followUp.answer;
        if (followUp.answer) await convo.addMessage(client, { conversationId: run.conversation_id, role: "assistant", content: followUp.answer });
      }
    }
  } catch (err) {
    logger.warn({ err, actionRunId }, "[ai] post-action narration skipped");
  }

  return { ok: true, result, message, next_actions: nextActions };
}

/**
 * Confirm and execute every AWAITING_CONFIRM action in a batch, in creation
 * order, re-checking the governance gate once. Halts on the first failure
 * (remaining actions stay AWAITING_CONFIRM). Per-module services still own their
 * own transactions — cross-module atomicity is a later design (§8) — so this is
 * "grouped + halt-on-failure", not a single distributed transaction.
 */
async function confirmBatch({ client, user, batchId, registry, allowed }) {
  const gate = await governance.canUseFeature(client, { userId: user.user_id, featureKey: "assistant" });
  if (!gate.allowed) throw new Error(`Praxis AI could not make this change: ${gate.reason}.`);

  const { rows } = await client.query(
    "SELECT action_run_id FROM ai_action_run WHERE batch_id=$1 AND user_id=$2 AND status='AWAITING_CONFIRM' ORDER BY created_at",
    [batchId, user.user_id],
  );
  const results = [];
  for (const r of rows) {
    let res;
    try {
       
      res = await confirmAction({ client, user, actionRunId: r.action_run_id, registry, allowed });
    } catch (err) {
      results.push({ action_run_id: r.action_run_id, ok: false, error: err.message });
      return { batch_id: batchId, halted: true, executed: results.filter((x) => x.ok).length, results };
    }
    results.push({ action_run_id: r.action_run_id, ok: true, result: res.result });
  }
  return { batch_id: batchId, halted: false, executed: results.length, results };
}

/**
 * How hard Claude thinks for this turn (owner decision 3 Dec 2026, "balanced"):
 * drafting is writing, so it runs at the quick level; every other assistant
 * turn may need to read and reason over data, so it runs one level up. Fixed
 * for the whole turn: changing effort between rounds would invalidate the
 * cached conversation.
 */
const effortFor = (mode) => (mode === "draft" ? config.AI_CLAUDE_EFFORT : config.AI_CLAUDE_EFFORT_DATA);

/**
 * The masked-field keys for this person, or EVERY maskable key if they cannot
 * be resolved. Failing closed is the only safe direction: an assistant that
 * cannot tell whether salaries are hidden from this person hides them.
 */
async function resolveMaskedKeys(client, user, given) {
  if (Array.isArray(given)) return given;
  try {
    return await maskedKeysFor(client, user, governance.onLedger);
  } catch (err) {
    logger.warn({ err }, "[ai] field masks unavailable: hiding every restricted field for this turn");
    const { FIELD_MAP } = require("../../shared/rbac/field-mask");
    return Object.keys(FIELD_MAP);
  }
}

/**
 * Everything one turn's rounds share: the datasets, the reads already made,
 * the trace, the proposals, and the counters the loop's stop rules read.
 */
async function turnContext({ client, user, registry, tools, maskedKeys, allowWrites = true, followUps = true }) {
  const keys = await resolveMaskedKeys(client, user, maskedKeys);
  const data = new TurnData({ hiddenKeys: hiddenPropsFor(keys) });
  const grants = new Map();
  return {
    client,
    user,
    registry,
    allowWrites,
    maskedKeys: keys,
    data,
    visuals: new AnswerVisuals({ data, followUpsAllowed: followUps }),
    followUps,
    // May this person open screens of `moduleKey`? The same grant a screen's
    // route asks for (view). Memoised per turn: navigation asks it per screen.
    canOpen: async (moduleKey) => {
      if (user && user.is_ceo) return true;
      if (!grants.has(moduleKey)) {
        let ok = false;
        try {
          const rows = await identityCache.getGrants(client, { role_ids: (user && user.role_ids) || [], module: moduleKey });
          ok = rows.some((g) => g.can_read === true);
        } catch (err) {
          logger.warn({ err, moduleKey }, "[ai] screen access check failed: the screen is not offered");
        }
        grants.set(moduleKey, ok);
      }
      return grants.get(moduleKey);
    },
    seenReads: new Map(),
    readTrace: [],
    writeCalls: [],
    duplicates: 0,
    analysed: 0,
    // A write the role may not propose (no Create or Edit on Praxis AI) is not
    // offered, and one named anyway is answered as unavailable.
    defFor: (c) => {
      const def = tools.find((t) => t.action_key === (c.function && c.function.name));
      return def && def.is_write && !allowWrites ? null : def;
    },
  };
}

/**
 * THE OVERVIEW PASS (owner, 3 Dec 2026: an answer about data opens on its
 * figures and charts, then its table).
 *
 * The rules ask for show_figures / show_chart / show_table in the same reply as
 * the written answer, and usually that is what comes back. Live on 4 Dec 2026
 * Claude answered "How many employees do we have, by department?" in words
 * alone: a correct answer with no Overview page. The same happens when a chart
 * call fails after the answer was already final (a non-number column, a
 * dataset id mistyped): the turn ended on that round, so the model never saw
 * the error.
 *
 * So a turn that read records and ends with an answer but no figure, chart or
 * table gets up to OVERVIEW_ROUNDS more model calls, not streamed (the answer
 * is already on screen and stays as written), told to draw the Overview and to
 * correct any call that comes back with an error. Its text is ignored.
 */
const OVERVIEW_NOTE =
  "Your written answer is already on the person's screen: do not write it again. Now draw its Overview " +
  "page from the data you read: call show_figures (1 to 4 headline numbers); when there is a pattern to " +
  "see, aggregate first with aggregate_data and then call show_chart on the aggregate; and call " +
  "show_table for the records. If a tool answers with an error, correct the call. Reply with tool calls only.";
const OVERVIEW_ROUNDS = 3;

/** Did this turn read records (more than one row) and draw nothing to show them? */
function wantsOverview(ctx, answer) {
  if (!answer || !ctx.registry) return false;
  // A turn holding a proposed change ends on its action card, not on charts.
  if (ctx.writeCalls.length) return false;
  const v = ctx.visuals;
  if (v.figures.length || v.charts.length || v.tables.length) return false;
  return ctx.data.list().some((ds) => Array.isArray(ds.rows) && ds.rows.length > 1);
}

/**
 * Run the Overview pass. `call(messages)` makes one metered, non-streamed model
 * call with the turn's tools. `raw` is the final reply's own content (Claude's
 * thinking included), replayed with the answer unless `logged` says that
 * reply is already in the conversation (it came with tool calls).
 */
async function overviewPass(ctx, soFar, { answer, logged, raw, call }) {
  const msgs = logged
    ? [...soFar]
    : [...soFar, { role: "assistant", content: answer, ...(Array.isArray(raw) && raw.length ? { _claude: raw } : {}) }];
  msgs.push({ role: "system", content: OVERVIEW_NOTE });
  for (let i = 0; i < OVERVIEW_ROUNDS; i++) {
    let res;
    try {
      res = await call(msgs);
    } catch (err) {
      logger.warn({ err }, "[ai] overview pass failed; the answer stands without its charts");
      return;
    }
    if (!res || !(res.toolCalls || []).length) return;
    const done = await executeRound(ctx, res);
    msgs.push({ role: "assistant", content: res.text || null, tool_calls: done.calls, _claude: res.raw }, ...done.toolMsgs);
    const drawn = ctx.visuals.figures.length + ctx.visuals.charts.length + ctx.visuals.tables.length;
    // Drew something and reached for nothing more: done. A round that only
    // aggregated goes round again to chart what it aggregated.
    if (drawn && !done.reads) return;
  }
}

/**
 * The tools offered to the model this turn: the two data tools first (always
 * the same, so the head of the cached prefix never moves), then the catalogue
 * actions `selectTools` chose, without the writes when this person may not
 * have the assistant prepare changes.
 */
const toolList = (offered, ctx) => [
  ...DATA_TOOLS,
  ...visualTools({ followUps: ctx.followUps }),
  ...offered.filter((t) => ctx.allowWrites || !t.is_write).map(toOpenAiTool),
];

/**
 * Run every tool call of one model round and return a result for EACH of them.
 *
 *   · data tools (`query_data`, `aggregate_data`) run over the turn's datasets;
 *   · catalogue reads run with the person's permissions (`actionAuthz`), are
 *     paged through and masked (`read-runner`), and become datasets the model
 *     sees as a summary (`datasets.TurnData.ingest`);
 *   · writes become proposals (action cards), answered with
 *     `WRITE_PROPOSED_NOTE`;
 *   · an action that does not exist, or that this person may not use, is
 *     answered with a plain error, so the model can say so.
 *
 * Every call is answered because Claude rejects a request that leaves a
 * `tool_use` without its `tool_result`, and because the old habit of dropping
 * unanswered calls (writes, unknown names) left the model guessing what had
 * happened to them.
 *
 * Returns `{ toolMsgs, calls, reads }`; `reads` counts the calls that produced
 * information (reads and data tools), which is what keeps the loop going.
 */
async function executeRound(ctx, current) {
  const { client, user, registry, data, seenReads, readTrace, writeCalls, maskedKeys } = ctx;
  const toolMsgs = [];
  const calls = [];
  let reads = 0;
  const answer = (c, content) => toolMsgs.push({ role: "tool", tool_call_id: c.id, content });

  for (const c of current.toolCalls || []) {
    if (!c || !c.function || !c.function.name) continue;
    calls.push(c);
    const name = c.function.name;

    if (DATA_TOOL_NAMES.has(name)) {
      reads += 1;
      ctx.analysed += 1;
      answer(c, redactForReasoning(runDataTool(data, c)));
      continue;
    }
    if (PRESENTATION.has(name) || LOOKUP.has(name)) {
      // A lookup (find_screen) is information the model still has to use; a
      // presentation call (a chart, a table, a link) is not.
      if (LOOKUP.has(name)) reads += 1;
      answer(c, await ctx.visuals.run(c, { canOpen: ctx.canOpen }));
      continue;
    }

    const def = ctx.defFor(c);
    if (!def) {
      answer(c, JSON.stringify({ error: `No action named "${name}" is available to you in this conversation.` }));
      continue;
    }
    if (def.is_write) {
      // A change this person's role may not make is not prepared: a card they
      // fill in and confirm, only to be refused at the end, is the harm the
      // chapter promises away ("Praxis prepares only a change your role may
      // make. When it may not, it says so." Praxis AI audit A28).
      if (!(await actionAuthz.allows(client, user, def))) {
        answer(c, WRITE_REFUSED_NOTE);
        continue;
      }
      writeCalls.push({ call: c, def });
      answer(c, WRITE_PROPOSED_NOTE);
      continue;
    }

    reads += 1;
    let payload = {};
    try { payload = JSON.parse(c.function.arguments || "{}"); } catch { payload = {}; }

    // ── Duplicate guard ──
    // Refused BEFORE the executor runs, so a groove costs a round rather than
    // a round plus a query. The refusal goes back as the tool result, which is
    // the only channel the model is listening on at this point.
    const key = readKey(def.action_key, payload);
    if (seenReads.has(key)) {
      ctx.duplicates += 1;
      answer(c, DUPLICATE_READ_NOTE);
      continue;
    }
    seenReads.set(key, true);

    let content;
    const step = { actionKey: def.action_key, payload, result: null, failed: false, error: null };
    try {
      // SEC H1. A read returns tenant data the caller may hold no grant to see,
      // so it is gated on the same terms as a write — and the model gets the
      // denial as tool output rather than an exception, so it can tell the user
      // why instead of the turn dying.
      await actionAuthz.assertAllowed(client, user, def);
      const fn = registry[def.action_key];
      if (!fn) {
        step.failed = true;
        step.error = "no executor";
        content = JSON.stringify({ error: "This read is not available right now." });
      } else {
        const got = await runRead({ fn, client, user, payload, actionKey: def.action_key, maskedKeys });
        step.result = got.data;
        content = data.ingest({
          source: def.action_key,
          label: readLabel(def),
          payload,
          data: got.data,
          complete: got.complete,
          total: got.total,
        }).text;
      }
    } catch (err) {
      step.failed = true;
      step.error = err.message;
      content = JSON.stringify({ error: err.message });
      // Audit 08/12: a read that threw was handed to the model as {error} and
      // nothing else, so a broken read tool was invisible. A refusal (no grant,
      // not found) is the model's to explain; our code failing is a fault.
      captureIfOurs(err, { route: `ai/read/${def.action_key}`, extra: { action: def.action_key } });
    }
    readTrace.push(step);
    // REASONING-class redaction (audit A1): payment instruments and government
    // ids are masked even in the person's own data. No length cut: the dataset
    // summary is built small and valid, never cut mid-row (B-13).
    answer(c, redactForReasoning(content));
  }
  return { toolMsgs, calls, reads };
}

/**
 * The signals the TURN produces, as opposed to the ones a vendor call produces.
 *
 * `duplicates`, `round` and `nudged` are already computed by both loops and
 * were already thrown away in both (audit H2). Shared rather than written twice
 * because `ask` and `askStream` have drifted before — B5 was exactly that, two
 * copies of the system prompt — and a health counter that means one thing on
 * the streaming path and another on the non-streaming one is worse than no
 * counter, since nothing on the panel would say which turn it came from.
 *
 * Thresholds, not raw values: a groove is `duplicates` reaching the cap that
 * STOPS the loop, not the model repeating one read; the round cap is the loop
 * running out while still reaching for tools. Both mean "the model could not
 * get where it was going", which is the audit's "tool-selection miss".
 */
function turnHealth({ duplicates, round, nudged, usedTools }) {
  const events = [];
  if (duplicates >= MAX_DUPLICATE_READS) {
    events.push({ kind: health.KINDS.GROOVE, detail: { duplicates, rounds: round } });
  }
  if (usedTools && round >= MAX_TOOL_ROUNDS) {
    events.push({ kind: health.KINDS.TOOL_ROUND_CAP, detail: { rounds: round } });
  }
  if (nudged) events.push({ kind: health.KINDS.STALL_NUDGE, detail: { rounds: round } });
  return events;
}

async function recordUsage(client, { user, conversationId, res, feature, callType = "chat", turnId = null }) {
  // Audit H2. The vendor-chain signals — fallback, truncation, timeout, a dead
  // credential — are detected in `llm.service`, which has no user, no thread
  // and no client to persist against. They ride out on the result, and this is
  // where they land, because every model call in this file already passes
  // through here with exactly the context a health row needs. Flushing at one
  // choke point rather than at eight call sites is also what stops the next
  // model call added to this service from being silently uninstrumented.
  await health.recordAll(client, res.health, {
    userId: user && user.user_id,
    conversationId: conversationId || null,
    feature,
  });
  // The call that answered, plus any call that was billed and thrown away (a
  // Claude refusal that moved the turn to Gemini). Both cost money; both count.
  const calls = [...(res.spent || []), ...(res.refusal ? [] : [res])];
  for (const r of calls) {
    try {
      const u = r.usage || {};
      // Route through governance so the row is tied to the active budget period
      // and its XAF cost is derived at the day's rate (spend caps). Claude prices
      // itself (`cost_usd`: cache reads, cache writes and the long-prompt card
      // are not expressible as one per-1K rate); every other vendor is priced
      // from its rate row.
      await governance.recordUsage(client, {
        userId: user.user_id, featureKey: feature, conversationId: conversationId || null, turnId,
        provider: r.provider, model: r.model || null, callType,
        inputTokens: u.prompt_tokens || 0, outputTokens: u.completion_tokens || 0,
        cacheReadTokens: u.cache_read_tokens || 0, cacheWriteTokens: u.cache_write_tokens || 0,
        ...(Number.isFinite(u.cost_usd) ? { costNative: u.cost_usd, costNativeCurrency: "USD" } : {}),
        wasSuccessful: !r.refused,
      });
    } catch (err) {
      logger.error({ err }, "ai usage log failed");
    }
  }
}

/**
 * Streaming variant of `ask`. Yields SSE-shaped events the controller forwards
 * to the client:
 *   { type: "delta",   text }               — incremental token OF THE REPLY
 *   { type: "status",  text }               — what it is doing right now;
 *                                             ephemeral, replaced, never stored
 *   { type: "reset" }                       — discard the reply text so far: it
 *                                             was narration, not an answer
 *   { type: "answer",  text }               — final, complete answer text
 *   { type: "actions", actions, batch_id }   — proposed write action cards
 *   { type: "sources", sources }             — grounding citations
 *   { type: "trace",   trace }              — reasoning steps
 *   { type: "done",    conversation_id }     — turn complete
 *   { type: "error",   message }            — recoverable error
 *
 * The read-tool narration and anti-stall nudge still use the non-streaming
 * `llm.chat` (they are bounded, tool-heavy calls where streaming adds latency
 * without visible benefit — the user sees nothing until the narration is
 * complete). Only the INITIAL model call streams, because that is the one the
 * user stares at while waiting.
 */
async function* askStream({ client, user, conversationId, message, allowed, registry, feature = "assistant", mode, scope, screen = null, maskedKeys, allowWrites = true }) {
  const gate = await governance.canUseFeature(client, { userId: user.user_id, featureKey: feature });
  if (!gate.allowed) {
    yield { type: "error", message: `Praxis AI is unavailable: ${gate.reason}.` };
    yield { type: "done" };
    return;
  }

  // Tenant-facing grounding (audit A3/A4): a wider block than the old six chunks,
  // with the knowledge base holding its own reserved slots, and NO codebase chunks
  // — an operator asking about their receivables should not be grounded on this
  // repository's source, which is where the snake_case/UUID drift came from.
  const hits = await retrieve({ query: message, tenantClient: client, allowed, includeCodebase: false });
  const tools = await loadTools(client);
  // Self-learning: recent successful execution patterns.
  const patterns = await recentPatterns(client, user.user_id);
  const patternBlock = patterns.length
    ? "\n\nPATTERNS YOU HAVE SUCCESSFULLY EXECUTED (use these as templates when the user asks for something similar):\n" +
      patterns.map((p, i) => `  ${i + 1}. ${p.action} → fields: ${p.fields.join(", ")}${p.ref ? ` (${p.ref})` : ""}`).join("\n")
    : "";

  // ── Self-improvement: recent negative feedback ──
  const feedback = await recentNegativeFeedback(client, user.user_id);
  const feedbackBlock = feedback.length
    ? "\n\nPATTERNS USERS DISLIKED (avoid these mistakes — users left specific feedback):\n" +
      feedback.map((f, i) => `  ${i + 1}. User said: "${f.comment}"${f.actions.length ? ` (on actions: ${f.actions.join(", ")})` : ""}`).join("\n")
    : "";

  // ── Per-user preferences ──
  const prefs = await userPreferences(client, user.user_id);
  const prefsBlock = Object.keys(prefs).length
    ? "\n\nUSER PREFERENCES (tailor your output to these):\n" +
      Object.entries(prefs).map(([k, v]) => `  • ${k}: ${v}`).join("\n")
    : "";

  // Same shared builder as ask() (audit B5) — no second copy of the rules to
  // drift, the static prefix is cacheable via `cachePrefix` below, and the
  // CONTEXT is redacted REASONING-class (audit A1) inside buildSystemPrompt.
  const prompt = buildSystemPrompt({ user, patternBlock, feedbackBlock, prefsBlock, mode, screen, hits });

  // ── Conversation memory (same as non-streaming) ──
  const resolvedId = await history_.resolveId(client, { user, conversationId });
  await history_.condense(client, { user, conversationId: resolvedId, feature });
  const history = await history_.load(client, { user, conversationId: resolvedId });
  const messages = [
    { role: "system", content: prompt.full, cachePrefix: prompt.staticPrefix },
    ...(history.summary
      ? [{ role: "system", content: "EARLIER IN THIS CONVERSATION (summary of turns no longer replayed in full):\n" + redactForReasoning(history.summary) }]
      : []),
    ...history.turns.map((m) => ({ role: m.role, content: redactForReasoning(m.content) })),
    { role: "user", content: redactForReasoning(message) },
  ];

  // The chosen Space biases tool selection toward that area (audit D1): a scope
  // word in the scoring text lifts its module's tools without the user naming
  // them in the question. "all" adds nothing, as intended.
  const contextText = [scope && scope !== "all" ? scope : "", screen && screen.title ? screen.title : "", message, ...history.turns.map((m) => m.content || "")].join(" ");
  const offered = selectTools(tools, contextText);
  const turnId = crypto.randomUUID();
  const ctx = await turnContext({ client, user, registry, tools, maskedKeys, allowWrites, followUps: (history.followUpsShown || 0) < 2 });
  const offeredTools = toolList(offered, ctx);
  const effort = effortFor(mode);
  const meter = (r) => recordUsage(client, { user, conversationId: history.conversationId, res: r, feature, turnId });
  let provider = null;
  let model = null;

  /**
   * One streamed model round. Its text is forwarded as `delta` the moment it is
   * generated (OPTIMISTICALLY: most rounds that end the turn are prose, and
   * streaming them straight into the reply is what makes the answer type out),
   * and the finished round is handed back through `out`, because a generator's
   * return value is invisible to `yield*`'s caller.
   *
   * A `reset` from the vendor layer (Claude declined partway and Gemini is
   * starting again) is passed on, so the screen drops the abandoned text too.
   */
  async function* streamRound(messages_, extra, out) {
    let text = "";
    for await (const chunk of llm.chatStream({ client, messages: messages_, tools: offeredTools, effort, cacheTail: true, ...extra })) {
      if (chunk.reset) {
        text = "";
        yield { type: "reset" };
        continue;
      }
      if (!chunk.done) {
        if (chunk.delta) {
          text += chunk.delta;
          yield { type: "delta", text: chunk.delta };
        }
        continue;
      }
      out.result = {
        text: chunk.text !== undefined ? chunk.text : text,
        toolCalls: chunk.toolCalls || [],
        raw: chunk.raw,
        usage: chunk.usage || {},
        provider: chunk.provider,
        model: chunk.model || null,
        refusal: chunk.refusal || null,
        health: chunk.health || [],
        spent: chunk.spent || [],
      };
      provider = chunk.provider || provider;
      model = chunk.model || model;
    }
    if (!out.result) out.result = { text, toolCalls: [], usage: {}, provider: null, model: null, health: [], spent: [] };
    await meter(out.result);
  }

  // ── Round 1, streamed optimistically into the answer body ──
  const first = {};
  yield* streamRound(messages, {}, first);
  let current = first.result;
  // Whether text already on screen came from the round that is about to be
  // replaced (a nudge, or a tool round): the client must drop it.
  let onScreen = Boolean(current.text && current.text.trim());

  // ── Anti-stall (same rule as ask) ──
  let nudged = false;
  if (!current.toolCalls.length && isStall(current.text || "")) {
    const retry = await llm.chat({
      client,
      effort,
      cacheTail: true,
      messages: [
        ...messages,
        { role: "assistant", content: current.text || "", _claude: current.raw },
        { role: "user", content: "Proceed NOW: if this needs an action, call the function in THIS reply; otherwise give the answer directly. Do not just say you will." },
      ],
      tools: offeredTools,
    });
    await meter(retry);
    if (retry.toolCalls.length || (retry.text && retry.text.trim())) {
      // The stalled sentence was not the answer: take it off the screen, and
      // show the retry's text if it is prose rather than a tool call.
      if (onScreen) yield { type: "reset" };
      if (!retry.toolCalls.length && retry.text) yield { type: "delta", text: retry.text };
      onScreen = !retry.toolCalls.length && Boolean(retry.text);
      current = { ...retry };
      provider = retry.provider || provider;
      model = retry.model || model;
      nudged = true;
    }
  }

  const availableReads = new Set(tools.filter((t) => !t.is_write).map((t) => t.action_key));

  /**
   * THE THREE CHANNELS, and why an answer needs more than one.
   *
   *   delta   Prose that IS the reply, streamed as it is written.
   *   status  What the assistant is doing right now. Ephemeral, replaced each
   *           round, gone the moment the reply starts. This is where "Let me
   *           read the employee list" belongs.
   *   reset   "What you have seen so far was thinking, not answering." Sent when
   *           a round that streamed text turns out to have called tools.
   *
   * EVERY round streams now. The old path streamed round 1, ran the middle
   * rounds silently, and then paid for one more complete model call whose only
   * job was to write the answer (tracker I-09, "answers are slow"). A round
   * that ends without reaching for anything IS the answer, already typed out,
   * so that extra call is made only when the turn is cut short (out of rounds,
   * stuck re-reading, or holding a proposal for the person to confirm).
   */
  const convo = [...messages];
  let usedTools = false;
  // Is the reply that holds the answer already in `convo` (it came with tool
  // calls, which were run and logged)? The Overview pass replays it if not.
  let answerLogged = false;
  let lastRound = 0;
  let answer = "";
  let forced = false;

  for (let round = 1; round <= MAX_TOOL_ROUNDS; round++) {
    lastRound = round;
    if (!(current.toolCalls || []).length || !registry) {
      answer = (current.text || "").trim();
      break;
    }
    // Text that came WITH only charts, tables and suggestions is the answer,
    // already on screen: keep it, draw the visuals, stop. Otherwise this round
    // reached for something, so its text was narration.
    const finishing = onlyPresentation(current.toolCalls) && Boolean((current.text || "").trim());
    if (!finishing) {
      if (onScreen) yield { type: "reset" };
      onScreen = false;
      if (current.text && current.text.trim()) yield { type: "status", text: current.text.trim() };
      else yield { type: "status", text: statusFor(current.toolCalls, ctx) };
    }

    const done = await executeRound(ctx, current);
    if (done.reads) usedTools = true;
    convo.push(
      { role: "assistant", content: current.text || null, tool_calls: done.calls, _claude: current.raw },
      ...done.toolMsgs,
    );
    if (finishing) {
      answerLogged = true;
      answer = current.text.trim();
      break;
    }
    if (!done.reads && ctx.writeCalls.length) {
      answerLogged = true;
      // Only proposals this round: the words that came with them are the reply.
      answer = (current.text || "").trim();
      if (answer) yield { type: "delta", text: answer };
      break;
    }
    if (round === MAX_TOOL_ROUNDS || ctx.writeCalls.length > 0 || ctx.duplicates >= MAX_DUPLICATE_READS) {
      forced = true;
      break;
    }
    const next = {};
    yield* streamRound(convo, {}, next);
    current = next.result;
    onScreen = Boolean(current.text && current.text.trim());
  }

  // A turn that read data and drew its charts but never said anything in words
  // (live on Gemini 2.5, 4 Dec 2026: a chart under the question and no
  // sentence) gets the final pass too. The person always reads an answer.
  if (!forced && !answer && usedTools) forced = true;

  /**
   * ── The forced final pass ──
   *
   * When the loop was cut short, or ended with no words. Tools stay declared with tool_choice none
   * (Claude's thinking is bound to the prefix, tools included), and the model is
   * told in so many words that there is nothing left to look up, so it reports
   * what it found rather than announcing what it plans to do next.
   */
  let finalRaw = current && current.raw;
  if (forced) {
    yield { type: "status", text: "Writing the answer" };
    const fin = {};
    yield* streamRound([...convo, { role: "system", content: FINAL_PASS_NOTE }], { toolChoice: "none" }, fin);
    answer = (fin.result.text || "").trim();
    finalRaw = fin.result.raw;
    answerLogged = false;
  }
  if (wantsOverview(ctx, answer)) {
    await overviewPass(ctx, convo, {
      answer,
      logged: answerLogged,
      raw: finalRaw,
      call: async (msgs) => {
        const r = await llm.chat({ client, messages: msgs, tools: offeredTools, effort, cacheTail: true });
        await meter(r);
        return r;
      },
    });
  }
  const { readTrace, writeCalls, duplicates } = ctx;

  // Grounding is built BEFORE the save (0521) so the stored turn carries its own
  // provenance. It is emitted further down, in the closing events, because the
  // client wants the prose on screen before the citations under it.
  const sources = buildSources(readTrace);
  const trace = buildTrace({
    reads: readTrace,
    writes: writeCalls.map(({ def }) => ({ actionKey: def.action_key })),
    recalled: hits.length,
    nudged,
  });

  const visuals = ctx.visuals.toJSON();

  // Persist the exchange.
  const messageId = await history_.save(client, {
    conversationId: history.conversationId,
    question: message,
    answer: answer || null,
    sources,
    trace,
    visuals,
  });

  // Audit H2 — the turn's own signals, through the SAME helper ask() uses, so
  // a groove means the same thing on both paths.
  await health.recordAll(
    client,
    turnHealth({ duplicates, round: lastRound, nudged, usedTools }),
    { userId: user.user_id, conversationId: history.conversationId || null, feature },
  );

  // ── Writes: action cards ──
  const actions = [];
  const batchId = writeCalls.length ? crypto.randomUUID() : null;
  for (const { call, def } of writeCalls) {
    let payload = {};
    try { payload = JSON.parse(call.function.arguments || "{}"); } catch { payload = {}; }
    // LENIENT VALIDATION. The old validatePayload rejected unknown keys — if the
    // model sent `client_name` instead of `client_id`, the action was rejected as
    // having an unknown field. This is what made the assistant "confuse itself":
    // it had all the details, used human-friendly field names, and got told they
    // were wrong. Now: only REQUIRED fields are enforced. Unknown fields pass
    // through and the executor ignores them (services destructure what they need).
    const errs = [];
    for (const req of (def.payload_schema && def.payload_schema.required) || []) {
      if (payload[req] === undefined || payload[req] === null || payload[req] === "") errs.push(`missing '${req}'`);
    }
    const status = errs.length ? "VALIDATION_FAILED" : "AWAITING_CONFIRM";
    const run = await client.query(
      `INSERT INTO ai_action_run (conversation_id, user_id, action_key, proposed_payload, status, validation_error, batch_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING action_run_id`,
      [history.conversationId || null, user.user_id, def.action_key, payload, status, errs.join("; ") || null, batchId],
    );
    actions.push({
      action_run_id: run.rows[0].action_run_id,
      action_key: def.action_key,
      payload,
      requires_confirmation: def.requires_confirmation,
      validation_errors: errs,
      schema: def.payload_schema,
      field_meta: buildFieldMeta(def.payload_schema, availableReads),
    });
  }

  // Emit the final events.
  yield { type: "answer", text: answer };
  if (actions.length) yield { type: "actions", actions, batch_id: batchId };

  // The Overview and Table pages, after the words they illustrate.
  if (visuals) yield { type: "visuals", visuals, message_id: messageId };
  if (sources.length) yield { type: "sources", sources };
  if (trace.length) yield { type: "trace", trace };

  yield { type: "done", conversation_id: history.conversationId, provider };
}

module.exports = {
  ask,
  askStream,
  confirmAction,
  confirmBatch,
  loadTools,
  modeDirective,
  screenDirective,
  // Exported for unit tests (audit D2/D3/D4): per-user learning-signal scoping,
  // the structured-summary prompt, and token-boundary tool selection are
  // behaviours worth pinning directly.
  recentPatterns,
  recentNegativeFeedback,
  selectTools,
  tokenize,
  summarySystemPrompt,
  // Exported for the B5 dedupe test: both ask()/askStream() build from the ONE
  // shared prompt, and its static prefix is the single SYSTEM_RULES constant.
  buildSystemPrompt,
  SYSTEM_RULES,
  // Exported for the J1 ownership test: `resolveId` is the single point where a
  // client-supplied conversation_id is checked against the caller, on the path
  // that WRITES, so it is worth pinning directly rather than through ask().
  history_,
  // Exported for the propose-time validation tests (review 16 Sep 2026 #17).
  // This is the gate that decides whether a bad value is reported next to the
  // field NOW or surfaces as an opaque failure after the user has confirmed.
  validatePayload,
  // Exported for the propose-time permission test (Praxis AI audit A28): a
  // change the role may not make is never turned into a card.
  executeRound,
  // The ONE place a model call is metered (see its header). The Help Center's
  // cited answer (src/modules/help/help-answer.js) meters through it too, so its
  // spend counts against the same budget and its health lands in the same rows.
  recordUsage,
};
