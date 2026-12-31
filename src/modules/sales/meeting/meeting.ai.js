"use strict";
const service = require("./meeting.service");
const validator = require("./meeting.validator");
const { withLists } = require("../../../services/ai/read-facts");
module.exports = {
  entity: "meeting", module_key: "MOD-21", screens: [],
  reads: [
    { key: "list_meetings", service: (c, p) => service.list(c, p), permission: { module: "MOD-21", action: "view" }, describe: "List meetings (filter lead/client)." },
    { key: "get_meeting", service: (c, p) => service.get(c, p.id || p), permission: { module: "MOD-21", action: "view" }, describe: "Get a meeting with its notes/minutes and discovery sections." },
    { key: "get_meeting_discovery", service: (c, p) => service.discovery(c, p.meeting_id || p.id || p), permission: { module: "MOD-21", action: "view" }, describe: "Get the three client-discovery sections of a meeting, with their probing questions." },
    // The read F4 (proposal generation) makes: the client's own words, most
    // recent first, without having to know which meeting they were said at.
    { key: "get_lead_discovery", service: (c, p) => service.latestDiscoveryFor(c, { leadId: p.lead_id }), permission: { module: "MOD-21", action: "view" }, schema: withLists(validator.schemas.aiDiscovery, { lead_id: "list_leads" }), describe: "Get the latest client-discovery set captured for a lead (by id)." },
  ],
  writes: [
    { key: "schedule_meeting", service: (c, p, actor) => service.create(c, { data: p, actor }), schema: validator.schemas.create, permission: { module: "MOD-21", action: "create" }, confirm: true, describe: "Schedule a meeting." },
    { key: "add_meeting_note", service: (c, p, actor) => service.addNote(c, { meetingId: p.meeting_id, body: p.body, isMinutes: p.is_minutes, actor }), schema: validator.schemas.aiNote, permission: { module: "MOD-21", action: "edit" }, confirm: true, describe: "Add a note or minutes to a meeting (by id)." },
    { key: "save_meeting_discovery_section", service: (c, p, actor) => service.saveSection(c, { meetingId: p.meeting_id, sectionKey: p.section_key, body: p.body, actor }), schema: validator.schemas.aiSection, permission: { module: "MOD-21", action: "edit" }, confirm: true, describe: "Write one discovery section (OPERATIONS / PAIN_POINTS / STRATEGY) of a meeting." },
  ],
};
