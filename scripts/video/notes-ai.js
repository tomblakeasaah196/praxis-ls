"use strict";
/**
 * What Praxis AI says in the My Notes video (scenes/nt1-my-notes.js): the filming copy has no AI provider, and
 * a live model would answer differently at every take. So the MODEL's words are written here, and nothing else is.
 * The note goes through the product's own Tidy Up (its rules hold every line against the one that was typed), the
 * recording through its own `/transcribe`, and the question through the real assistant, which reads the person's
 * own notes. `ai-preload.js` puts these answers inside the filming copy's server.
 *
 * WHAT WAS SAID, WORD FOR WORD. A line of the scene that a colleague dictates and the words the server hands back
 * are the same constant, so the note never says more, or better, than the viewer heard. The scene names the
 * recording it is about to make with `willHear`, because the server is another process.
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

/** Dictated on camera, in English as the rest of his note: heard, then written down. */
const SPOKEN = Object.freeze({
  meeting: "The crane at the terminal is under repair until Wednesday. Carine will send the Thursday truck to gate four, not gate two.",
  visit: "The warehouse door is three metres high. Send the small truck, not the forty foot trailer.",
});

/** Typed in a hurry after a call: what Tidy Up is given on camera. */
const HURRIED = Object.freeze([
  "mr talla called, contaner not unloadd yet",
  "wants delivry friday mornng, not aftrnoon",
  "send him the new date and ask Carine for 2 trucks",
  "demurage 45000 / day from monday",
]);

/** The same four lines, spelled right and put in order. `n` is the line it comes from, as the product asks. */
const TIDIED = Object.freeze({
  title: "Call with Mr Talla",
  sections: [
    {
      heading: "Said on the call",
      lines: [
        { n: 1, kind: "bullet", text: "Mr Talla called, container not unloaded yet" },
        { n: 2, kind: "bullet", text: "Wants delivery Friday morning, not afternoon" },
        { n: 4, kind: "bullet", text: "Demurrage 45000 / day from Monday" },
      ],
    },
    {
      heading: "To do",
      lines: [
        { n: 3, kind: "todo", text: "Send him the new date" },
        { n: 3, kind: "todo", text: "Ask Carine for 2 trucks" },
      ],
    },
  ],
});

/** Asked from the list, after the words the button writes ("In my notes:"). */
const QUESTION = "what did the client say about the delivery date?";

const HEARD = process.env.VIDEO_DICTATION || path.join(os.tmpdir(), "praxis-video-dictation.txt");

/** The recording about to be made: one of SPOKEN. */
function willHear(which) {
  if (!SPOKEN[which]) throw new Error(`Nothing is dictated as "${which}" (scripts/video/notes-ai.js SPOKEN).`);
  fs.writeFileSync(HEARD, which);
}

/** What the recording just made says. */
function heard() {
  const which = fs.existsSync(HEARD) ? fs.readFileSync(HEARD, "utf8").trim() : "";
  if (!SPOKEN[which]) throw new Error("The scene did not say what is dictated: call willHear() before Speak.");
  return SPOKEN[which];
}

/** Is this the product's own Tidy Up asking? */
const isTidy = (messages) => /^You tidy one private note/.test(String((messages[0] || {}).content || ""));

/** Its answer, for the note written on camera and for no other: any other gets its own lines back. */
function tidy(messages) {
  const asked = String((messages[messages.length - 1] || {}).content || "");
  const known = HURRIED.every((l) => asked.toLowerCase().includes(l.toLowerCase()));
  return known ? JSON.stringify(TIDIED) : JSON.stringify({ title: "", sections: [] });
}

/** The question about one's notes: read the notes, then answer with the line that says it and a link to its note. */
const ASK = {
  question: `In my notes: ${QUESTION}`,
  brain(step, rs, { call, say }) {
    if (step === 1) return say("", [call("search_my_notes", { words: "client delivery" })]);
    const notes = rs.flatMap((r) => (r && r.notes) || (r && r.data && r.data.notes) || []);
    const said = (n) => (n.lines || []).find((l) => /client wants delivery/i.test(l));
    const note = notes.find(said);
    if (!note) throw new Error(`The meeting note is not in what Praxis AI read: run the scene's ground first. It read: ${JSON.stringify(rs).slice(0, 400)}`);
    const line = said(note).replace(/^client /i, "The client ");
    return say(`${line}. You wrote it, with a star, in [${note.title}](${note.link}).`);
  },
};

module.exports = { SPOKEN, HURRIED, TIDIED, QUESTION, ASK, HEARD, willHear, heard, isTidy, tidy };
