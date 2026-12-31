/** AI action manifest (AI_READINESS Rule 1) for training. */
"use strict";

const service = require("./training.service");
const validator = require("./training.validator");
const { asks, idFrom } = require("../../../services/ai/read-facts");

module.exports = {
  entity: "training",
  module_key: "MOD-18",
  screens: ["training"],

  reads: [
    { key: "list_trainings", service: service.list, permission: { module: "MOD-18", action: "view" }, describe: "List training sessions." },
    { key: "get_training", service: service.get, permission: { module: "MOD-18", action: "view" }, describe: "Get one training session by id." },
    { key: "list_attendees", service: (c, p) => service.listAttendees(c, p.training_id), schema: asks({ training_id: idFrom("list_trainings") }), permission: { module: "MOD-18", action: "view" }, describe: "List the attendance roster for a session." },
  ],

  writes: [
    {
      key: "create_training",
      service: (c, p, actor) => service.create(c, { data: p, actor }),
      schema: validator.schemas.create,
      permission: { module: "MOD-18", action: "create" },
      confirm: true,
      describe: "Schedule a training session.",
    },
    {
      key: "update_training",
      service: (c, p, actor) => (({ training_id, ...patch }) => service.update(c, { id: training_id, patch, actor }))(p),
      schema: validator.schemas.aiUpdate,
      permission: { module: "MOD-18", action: "edit" },
      confirm: true,
      describe: "Update a training session (facilitator, date).",
    },
    {
      key: "set_training_status",
      service: (c, p, actor) => service.setStatus(c, { id: p.training_id, status: p.status, opened_at: p.opened_at, closed_at: p.closed_at, actor }),
      schema: validator.schemas.aiStatus,
      permission: { module: "MOD-18", action: "edit" },
      confirm: true,
      describe: "Start, end or cancel a training session.",
    },
    {
      key: "add_training_attendee",
      service: (c, p, actor) => (({ training_id, ...data }) => service.addAttendee(c, { trainingId: training_id, data, actor }))(p),
      schema: validator.schemas.aiAttendee,
      permission: { module: "MOD-18", action: "edit" },
      confirm: true,
      describe: "Add an employee to a training roster.",
    },
    {
      key: "update_training_attendee",
      service: (c, p, actor) => (({ training_id, training_attendance_id, ...patch }) => service.updateAttendee(c, { trainingId: training_id, attendeeId: training_attendance_id, patch, actor }))(p),
      schema: validator.schemas.aiAttendeeUpdate,
      permission: { module: "MOD-18", action: "edit" },
      confirm: true,
      describe: "Mark an attendee attended and/or attach a certificate.",
    },
    {
      key: "remove_training_attendee",
      service: (c, p, actor) => service.removeAttendee(c, { trainingId: p.training_id, attendeeId: p.training_attendance_id, actor }),
      schema: validator.schemas.aiAttendeeRemove,
      permission: { module: "MOD-18", action: "edit" },
      confirm: true,
      describe: "Take a booked (not yet attended) employee off a scheduled or live training session.",
    },
  ],
};
