"use strict";
/**
 * Task Settings, a task's notes, and moving it with one (MOD-00A): the API's
 * adapter onto the shared shapes (`@praxis/shared` schemas/workspace-task.js),
 * which the window and the panel parse with too. This file only turns a parse
 * failure into the 422 the rest of the API answers with.
 */
const { workspaceTask } = require("@praxis/shared");
const { body } = require("../../../shared/http/validate");

module.exports = {
  settings: body(workspaceTask.settings),
  note: body(workspaceTask.note),
  statusChange: body(workspaceTask.statusChange),
  schemas: { settings: workspaceTask.settings, aiStatusChange: workspaceTask.aiStatusChange, aiNote: workspaceTask.aiNote },
};
