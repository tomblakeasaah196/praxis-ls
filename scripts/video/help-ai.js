"use strict";
/**
 * What the model says in the video about getting help (scenes/hc1-getting-help.js): the filming copy has no AI
 * provider, and a live model would answer differently at every take. Only the MODEL's words are written here. The
 * question goes through the Help Center's own Ask (src/modules/help/help-answer.js), which searches, numbers the
 * results, checks every citation and lists the sources; the question to Praxis AI goes through the real assistant,
 * which reads the person's own tasks. `ai-preload.js` puts these answers inside the filming copy's server.
 *
 * Both questions are in French and so are the answers: Help and Praxis AI answer in the language of the question.
 */
const { INSTRUCTION } = require("../../src/modules/help/help-answer");

const textOf = (c) => (typeof c === "string" ? c : "");

/** Typed into Search Help. */
const HOW = Object.freeze({ question: "Comment demander un congé ?" });

/** Is this Help's Ask? Its instruction is the product's own, whole. */
const isHelp = (messages) => textOf((messages[0] || {}).content) === INSTRUCTION;

/** The number the product gave a result, found by its title in the results it sent. */
function numberOf(prompt, pattern) {
  const m = pattern.exec(prompt);
  return m ? Number(m[1]) : null;
}

/**
 * The answer, each sentence with the number of the result that says it. Any other question is answered NONE, which is
 * what the product shows as "no short answer". When the guide stops saying it, the take stops here.
 */
function reply(messages) {
  const prompt = textOf((messages[messages.length - 1] || {}).content);
  if (!prompt.endsWith(`Question: ${HOW.question}`)) return "NONE";
  const task = numberOf(prompt, /\[(\d+)\] Help task "Request Leave"/);
  if (!task || !/Send Request/.test(prompt)) throw new Error("Help no longer finds Request Leave for the question of the video: rewrite scripts/video/help-ai.js.");
  const phone = numberOf(prompt, /\[(\d+)\] Video "[^"]*", [^:]*08:25/);
  return [
    `Ouvrez My Workspace, puis My HR, et appuyez sur Leave, puis sur Request Leave. [${task}]`,
    `Choisissez le type et les dates, puis appuyez sur Send Request : les RH sont prévenues. [${task}]`,
    ...(phone ? [`Pour le voir sur un téléphone, regardez la vidéo à 08:25. [${phone}]`] : []),
  ].join("\n");
}

/** "03/12/2026", day first. */
const day = (iso) => String(iso).slice(0, 10).split("-").reverse().join("/");

/** Asked of Praxis AI, and named in Ctrl+K: read the late tasks, then say them, the oldest first. */
const LATE = {
  question: "Quelles sont mes tâches en retard ?",
  opens: /^Vous avez .+ tâches? en retard/,
  brain(step, rs, { call, say }) {
    if (step === 1) return say("", [call("list_my_tasks", { state: "overdue" })]);
    const rows = rs.flatMap((r) => (r && (r.sample || r.rows || r.items)) || []).filter((t) => t && t.title && t.due_at);
    if (!rows.length) throw new Error(`No late task in what Praxis AI read: run the scene's ground first. It read: ${JSON.stringify(rs).slice(0, 400)}`);
    const late = [...rows].sort((a, b) => String(a.due_at).localeCompare(String(b.due_at)));
    const n = late.length;
    return say(
      [
        `Vous avez **${n} tâche${n === 1 ? "" : "s"} en retard**, de la plus ancienne à la plus récente :`,
        "",
        ...late.map((t) => `- **${t.title}**, prévue le ${day(t.due_at)}`),
      ].join("\n"),
      [call("show_links", { links: [{ route: "/workspace/tasks", label: "Open Tasks" }] })],
    );
  },
};

module.exports = { HOW, LATE, isHelp, reply };
