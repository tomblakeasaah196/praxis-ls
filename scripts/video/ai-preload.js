"use strict";
/**
 * The scripted model, inside the filming copy's running server, so a question TYPED on camera is
 * answered as it would be live: streamed word by word, with the real reads of the TEST data, the
 * real answer builder and the real history. Only the model's choices are scripted, by the same
 * scenes the Help Center pictures use (scripts/video/ai-ground.js SCENES), matched on the question.
 *
 *   node -r ./scripts/video/ai-preload.js src/server.js
 *
 * Refused anywhere but a development database on this machine (ground.guard). Never loaded by the
 * product itself: nothing under src/ requires it.
 */
// The server's own worker threads (document rendering and the like) inherit `-r` and run on a small
// heap: the scripted model belongs to the main thread, where the assistant runs, and nowhere else.
const { isMainThread } = require("worker_threads");
if (!isMainThread) return;

require("dotenv").config();
const ground = require("./ground");

ground.guard();

const llm = require("../../src/services/ai/llm.service");
const transcription = require("../../src/services/ai/transcription.service");
const { SCENES, results, call, say } = require("./ai-ground");
const notes = require("./notes-ai");
const help = require("./help-ai");
const { PRESENTATION } = require("../../src/services/ai/answer-visuals");

const fold = (t) => String(t || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const text = (c) => (typeof c === "string" ? c : Array.isArray(c) ? c.map((p) => p.text || "").join(" ") : "");

/** The scene whose question is the turn's own (the last thing the person typed). */
function sceneFor(messages) {
  const lastUser = [...messages].reverse().find((m) => m.role === "user");
  const asked = fold(text(lastUser && lastUser.content));
  return [...SCENES, notes.ASK, help.LATE].find((s) => asked === fold(s.question) || asked.startsWith(fold(s.question).slice(0, 40)));
}

/** Which round of the turn this is: one more than the tool rounds since the question. */
function stepOf(messages) {
  let i = messages.length - 1;
  while (i >= 0 && messages[i].role !== "user") i--;
  return messages.slice(i + 1).filter((m) => m.role === "assistant" && (m.tool_calls || []).length).length + 1;
}

const OFF_SCRIPT = {
  provider: "anthropic",
  model: "filming-script",
  text: "This filming copy only answers the questions its videos were written for.",
  toolCalls: [],
  usage: {},
};

function answer(messages) {
  const sys = text((messages[0] || {}).content);
  if (notes.isTidy(messages)) return { ...OFF_SCRIPT, text: notes.tidy(messages) };
  if (help.isHelp(messages)) return { ...OFF_SCRIPT, text: help.reply(messages) };
  // After a confirmed change: the short narration of what was done, then the turn that runs by
  // itself to propose a next step, where there is none.
  if (/An action was JUST executed/.test(sys)) {
    const task = messages.some((m) => /\btask\b/i.test(text(m.content)));
    return { ...OFF_SCRIPT, text: task ? "Done: the task is saved. You will find it under **Tasks** in **My Workspace**." : "Done: the change is saved." };
  }
  const lastUser = [...messages].reverse().find((m) => m.role === "user");
  if (/^The previous action was just executed successfully/.test(text(lastUser && lastUser.content)))
    return { ...OFF_SCRIPT, text: "That completes your request." };
  const scene = sceneFor(messages);
  if (!scene) return OFF_SCRIPT;
  return scene.brain(stepOf(messages), results(messages), { call, say });
}

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

llm.chat = async ({ messages }) => {
  // Long enough to read "Praxis AI is putting your note in order…", as it is with a real model.
  if (notes.isTidy(messages)) await pause(2600);
  if (help.isHelp(messages)) await pause(1400);
  return answer(messages);
};

// Speech into text, for a line dictated on camera: the words of the voice the viewer heard (notes-ai.js SPOKEN).
transcription.transcribe = async () => {
  await pause(1500);
  return { text: notes.heard(), audio_seconds: 0, provider: "groq", model: "filming-script", usage: {} };
};

llm.chatStream = async function* chatStream({ messages }) {
  const r = await answer(messages);
  // A round that reaches for data is thinking, not answering: it is not typed out.
  const answering = (r.toolCalls || []).every((c) => PRESENTATION.has(c.function && c.function.name));
  if (answering && r.text) {
    await pause(600);
    for (const word of r.text.match(/\S+\s*|\s+/g) || []) {
      yield { delta: word, done: false };
      await pause(22);
    }
  } else {
    await pause(900);
  }
  yield { ...r, done: true };
};

console.warn("[ai-preload] Praxis AI answers from the filming script (scripts/video/ai-ground.js)");
