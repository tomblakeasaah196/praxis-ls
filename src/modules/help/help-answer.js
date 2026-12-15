"use strict";
/**
 * The cited answer (doc/HELP_CENTER.md §8.4), and what AI adds to Help for a
 * tenant at this moment.
 *
 *   aiFor(client, key)                  { ask, meaning }: Ask and the meaning search
 *   answer(q, reader, { client, user }) { answer: { sentences, sources } | null }
 *
 * WHO GETS ASK (JBS Praxis, 07/12/2026, decision 23). Every signed-in reader,
 * whether or not their role holds Praxis AI (MOD-78): "Praxis AI may be off for a
 * user but the ask should always be on. It helps them. Unless they are out of
 * budget." So the gate is the organisation's, never the person's: the tenant's
 * Praxis AI switch and this month's budget (`governance.canUseFeature`), the
 * same switch that turns the meaning search on (decision 24). AI off, or the
 * budget used up: no Ask, no meaning, and the words answer alone.
 *
 * WHAT IS SENT. The best six results the reader may read (sections and tasks,
 * with the text they keep; video moments, with the lines from that second),
 * numbered, and the question. One instruction: at most three sentences, one
 * per line, each ending with the numbers of the results it stands on, naming
 * screens and buttons as the results do, using only the results. A number
 * outside the results refuses the whole answer; so does a reply that cites
 * nothing, says NONE, or does not arrive within fifteen seconds. Then there is
 * no card and the results stand alone. Nothing of that is an error.
 *
 * WHAT IS KEPT. Nothing a person typed (§8.5): the question goes to the model
 * and nowhere else, never into a log line. The AI ledger records the call's
 * tokens and cost under feature `help`, never its words.
 */
const engine = require("@praxis/shared/guide");
const { help: shared } = require("@praxis/shared");
const { logger } = require("../../config/logger");
const service = require("./help.service");
const manifests = require("./help-video.manifests");

/** Fifteen seconds at most for the answer (§8.4). */
const ANSWER_TIMEOUT_MS = 15 * 1000;
const MAX_SOURCES = 6;
const MAX_SENTENCES = 3;
/** The most characters of one section's or task's text sent as a source. */
const SOURCE_CHARS = 1200;
/** What AI adds is read per tenant and kept this long: search asks it on every keystroke. */
const AI_TTL_MS = 30 * 1000;

const OFF = Object.freeze({ ask: false, meaning: false });
const aiCache = new Map();

// Required where used: the governance service and the orchestrator pull in the
// whole AI layer, which the words search must never need.
const governance = () => require("../ai/governance/governance.service");
const embeddings = () => require("../../services/ai/embeddings.service");

/**
 * Ask and the meaning search, for this tenant now. Any failure is OFF: Help
 * without AI is the whole of Help, never a broken page.
 *
 * @param {object} client  a tenant client (feature_state, the budget)
 * @param {string} [key]   the tenant and environment, for the short cache
 */
async function aiFor(client, key) {
  const hit = key && aiCache.get(key);
  if (hit && Date.now() - hit.at < AI_TTL_MS) return hit.value;
  let value = OFF;
  try {
    const gate = await governance().canUseFeature(client, { featureKey: "help" });
    if (gate && gate.allowed) value = { ask: true, meaning: Boolean(await embeddings().currentModel(null)) };
  } catch (err) {
    // taxonomy: degraded-optional: AI unknown is AI off for Help; the guide and the words still answer.
    logger.warn({ err }, "[help] AI state unreadable: Help answers without Ask or the meaning search");
  }
  if (key) aiCache.set(key, { at: Date.now(), value });
  return value;
}

/** Test seam. */
function forgetAi() {
  aiCache.clear();
}

/* ── the sources ───────────────────────────────────────────────────────── */

/** The plain text of some blocks, as a reader keeps them: steps numbered, tasks titled. */
function textOf(blocks, out = []) {
  for (const b of blocks || []) {
    if (b.kind === "para") out.push(engine.plain(b.inlines));
    else if (b.kind === "heading") out.push(`${b.title}:`);
    else if (b.kind === "note") out.push(b.paras.map(engine.plain).join(" "));
    else if (b.kind === "table") b.rows.forEach((r) => out.push(r.cells.map(engine.plain).join(" | ")));
    else if (b.kind === "list") b.items.forEach((it) => { out.push(`- ${engine.plain(it.inlines)}`); textOf(it.blocks, out); });
    else if (b.kind === "steps") b.items.forEach((it) => { out.push(`${it.n}. ${engine.plain(it.inlines)}`); textOf(it.blocks, out); });
    else if (b.kind === "task") { out.push(`${b.title}:`); textOf(b.blocks, out); }
  }
  return out;
}

/** A section or task's text as THIS reader keeps it (cut, steps renumbered). */
function partText(result, reader) {
  const ch = service.chapter(result.chapter, reader);
  if (!ch) return "";
  for (const s of ch.sections) {
    if (s.id === result.id) return textOf(s.blocks).join("\n");
    for (const b of s.blocks) if (b.kind === "task" && b.id === result.id) return textOf(b.blocks).join("\n");
  }
  return "";
}

const clipText = (s, n) => (s.length > n ? `${s.slice(0, n - 1).replace(/\s+\S*$/, "")}…` : s);

/** The lines of a moment: the one at its second and the two after it, in its language. */
function momentLines(m) {
  const manifest = manifests.get(m.slug);
  if (!manifest) return m.line;
  const i = manifest.cues.findIndex((c) => c.start === m.at);
  if (i < 0) return m.line;
  return manifest.cues.slice(i, i + 3).map((c) => c[m.lang]).join(" ");
}

/**
 * The best six the reader may read: sections and tasks first (four at most when
 * there are moments), then moments, each side filling what the other leaves.
 */
function pickSources(found, reader) {
  const moments = found.moments.slice(0, 2);
  const parts = found.results.slice(0, MAX_SOURCES - moments.length);
  const more = found.moments.slice(2, 2 + Math.max(0, MAX_SOURCES - parts.length - moments.length));
  const out = [];
  for (const r of parts) {
    out.push({
      kind: r.kind,
      title: r.title,
      detail: r.kind === "task" ? `${r.chapterTitle} · ${r.section.title}` : r.chapterTitle,
      href: shared.helpHref(r.id, r.step),
      body: clipText(partText(r, reader) || r.text || r.title, SOURCE_CHARS),
      step: r.step,
    });
  }
  for (const m of [...moments, ...more]) {
    out.push({
      kind: "moment",
      title: m.title,
      detail: `${m.chapter.title} · ${m.time}`,
      href: shared.momentHref(m.slug, m.at),
      body: momentLines(m),
      at: m.time,
    });
  }
  return out.slice(0, MAX_SOURCES).map((s, i) => ({ ...s, n: i + 1 }));
}

/* ── the call ──────────────────────────────────────────────────────────── */

const INSTRUCTION = [
  "You answer a question about using the Praxis LS application, from the numbered Help results below and from nothing else.",
  "Write at most three short sentences, one per line, in the language of the question.",
  "End every sentence with the number of each result it stands on, in square brackets, like [1] or [2][4].",
  "Name screens, buttons, fields and menus exactly as the results write them.",
  "For a video result, say to watch the video at its time.",
  "Never use an em dash or a double dash.",
  "If the results do not answer the question, reply with the single word NONE.",
].join(" ");

function promptOf(q, sources) {
  const lines = sources.map((s) =>
    s.kind === "moment"
      ? `[${s.n}] Video "${s.title}", ${s.detail}: "${s.body}"`
      : `[${s.n}] Help ${s.kind} "${s.title}" (${s.detail})${s.step ? `, step ${s.step} answers` : ""}:\n${s.body}`,
  );
  return `Results:\n${lines.join("\n\n")}\n\nQuestion: ${q}`;
}

/**
 * The model's reply as sentences with their citations, or null when it must
 * not be shown: NONE, a sentence citing nothing, or a number outside the results.
 */
function parseReply(text, count) {
  const raw = String(text || "").trim();
  if (!raw || /^none\b/i.test(raw)) return null;
  const pieces = raw
    .split(/\n+/)
    .flatMap((line) => line.split(/(?<=[.!?](?:\s*\[\d+\])+)\s+(?=\S)/))
    .map((x) => x.trim())
    .filter(Boolean);
  const sentences = [];
  for (const p of pieces) {
    const cites = [...p.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1]));
    if (!cites.length) return null;
    if (cites.some((n) => !Number.isInteger(n) || n < 1 || n > count)) return null;
    const words = p
      .replace(/\s*\[\d+\]/g, "")
      .replace(/^(?:[-*•]|\d+[.)])\s+/, "")
      .replace(/\s*(?:—|–|--)\s*/g, ", ")
      .replace(/\s+([.,;:!?])/g, "$1")
      .replace(/\s+/g, " ")
      .trim();
    if (!words) continue;
    sentences.push({ text: words, cites: [...new Set(cites)] });
  }
  if (!sentences.length) return null;
  return sentences.slice(0, MAX_SENTENCES);
}

/** Resolve within `ms`, else with `fallback`. */
function within(ms, promise, fallback) {
  let timer;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise((resolve) => {
      timer = setTimeout(() => resolve(fallback), ms);
    }),
  ]);
}

/**
 * @param {string} q
 * @param {object} reader  help.service.readerOf()
 * @param {{client: object, user: object, key?: string, lang?: "en"|"fr"}} ctx  a tenant
 *        client, the signed-in person, and their language (the sources' titles are in it)
 */
async function answer(q, reader, { client, user, key, lang }) {
  const ai = await aiFor(client, key);
  if (!ai.ask) return { answer: null };
  const found = await service.search({ q, limit: MAX_SOURCES, lang }, reader, { meaning: ai.meaning, moments: 3 });
  const sources = pickSources(found, reader);
  if (!sources.length) return { answer: null };

  const llm = require("../../services/ai/llm.service");
  const { redactForReasoning } = require("../../services/ai/redact");
  const { recordUsage } = require("../../services/ai/orchestrator.service");
  let res = null;
  try {
    res = await within(
      ANSWER_TIMEOUT_MS,
      llm.chat({
        client,
        temperature: 0,
        maxTokens: 400,
        timeoutMs: ANSWER_TIMEOUT_MS,
        singleVendor: true,
        messages: [
          { role: "system", content: INSTRUCTION },
          { role: "user", content: promptOf(redactForReasoning(q), sources) },
        ],
      }),
      null,
    );
  } catch (err) {
    // taxonomy: degraded-optional: no answer, the results stand alone. The question is not logged.
    logger.warn({ err: { message: err && err.message } }, "[help] the cited answer failed: results alone");
    return { answer: null };
  }
  if (!res) return { answer: null };
  // Metered whatever came back: a call that answered NONE still cost tokens.
  await recordUsage(client, { user, conversationId: null, res, feature: "help", callType: "help_answer" }).catch((err) =>
    logger.warn({ err }, "[help] the answer's usage was not recorded"),
  );
  if (!res.provider || res.finishReason === "refusal" || res.refusal) return { answer: null };
  const sentences = parseReply(res.text, sources.length);
  if (!sentences) return { answer: null };
  const cited = new Set(sentences.flatMap((s) => s.cites));
  return {
    answer: {
      sentences,
      sources: sources.filter((s) => cited.has(s.n)).map(({ n, kind, title, detail, href }) => ({ n, kind, title, detail, href })),
    },
  };
}

module.exports = { aiFor, forgetAi, answer, parseReply, pickSources, promptOf, INSTRUCTION, ANSWER_TIMEOUT_MS };
