/** Dossier lifecycle transitions (MOD-29) — pure. */
"use strict";
const { AppError } = require("../../../utils/errors");
const ALLOWED = {
  // A DRAFT is the creation wizard's working state, not a file. It leaves only
  // by being promoted (OPEN) or abandoned (CANCELLED, which is also what the
  // sweeper's delete replaces). It deliberately cannot jump to IN_PROGRESS:
  // work cannot be in progress on something that was never opened.
  DRAFT: ["OPEN", "CANCELLED"],
  OPEN: ["IN_PROGRESS", "CANCELLED"],
  IN_PROGRESS: ["COMPLETED", "CANCELLED"],
  COMPLETED: [],
  CANCELLED: [],
};
function canTransition(from, to) {
  return Array.isArray(ALLOWED[from]) && ALLOWED[from].includes(to);
}
const isTerminal = (s) => s === "COMPLETED" || s === "CANCELLED";
/** What anybody is told who tries to change a file that is over: its answers,
 *  its containers, its route and its milestones are all the file. */
const closedFile = (status) =>
  new AppError("LOCKED", status === "CANCELLED"
    ? "This file is cancelled, so it can no longer be changed."
    : "This file is completed, so it can no longer be changed.", 422);
/** Refuse the change when the file it is made on is over. */
const assertOpenFile = (status) => { if (isTerminal(status)) throw closedFile(status); };
module.exports = { canTransition, isTerminal, closedFile, assertOpenFile, ALLOWED };
