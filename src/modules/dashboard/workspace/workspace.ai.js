/**
 * AI action manifest (AI_ARCHITECTURE §2) for My Workspace — Tasks & Calendar
 * (MOD-00A).
 *
 * This module was built AFTER Praxis AI shipped and never got a manifest, so
 * the copilot could not answer the most ordinary question anybody asks it:
 * "what's on my plate today". The audit filed that under I3.
 *
 * ── THE AUDIENCE BOUNDARY, WHICH IS WHY THIS FILE HAS A ctx HELPER ──────────
 *
 * `tasks.service` takes a `ctx` describing who is asking AND how far their
 * reach goes. Over HTTP, `permission_scope` and `scope_ids` are set by
 * `requirePermission` (middleware/rbac.js) — the CEO gets "all", everyone else
 * gets their organigramme closure. An AI tool call does not pass through that
 * middleware, so those two fields are NOT available here, and inventing them
 * would be inventing authority.
 *
 * So `ctx()` below supplies neither. `audiencesFor` then returns exactly
 * `["mine"]` and `resolveAudience` narrows every request to it — the assistant
 * sees the caller's own tasks and events and nobody else's. That is the safe
 * direction (AI_ARCHITECTURE §1: the AI never exceeds the calling user), and it
 * is also the useful one: "my tasks", "my week", "remind me on Thursday".
 * Widening this to team/all means deriving the caller's scope closure on the AI
 * path first, deliberately — not defaulting to "all" here.
 *
 * ── THE OPERATIONS-FILE LINK (13920) ───────────────────────────────────────
 *
 * A task may name the operations file the work is on, and a stage of that
 * file's chain. Both ride the ordinary create/update schemas, so the assistant
 * can answer "add a task to chase the BL on the Brasseries export" and filter
 * with "what's outstanding on file SL-…". Two things it deliberately cannot
 * do, and the describes say so rather than leaving the model to discover them
 * from a 400:
 *
 *   · a stage must belong to the file it is filed under — the service refuses
 *     one from another file by name (`resolveFileLink`);
 *   · linking NEVER moves the milestone. The chain is what was promised a
 *     client, and an assistant closing somebody's to-do must not be able to
 *     advance it. There is no manifest write that touches a milestone here.
 *
 * The link does not widen the audience either: a task on a file the caller
 * cannot see is still not visible to them, because the file filter is applied
 * on top of the same "mine" predicate above, never instead of it.
 *
 * ── DELETING (D1, 08/12/2026) ──────────────────────────────────────────────
 *
 * The creator of a task, or the organiser of an event, may delete it; anyone
 * else needs MOD-00A `delete`. `delete_task` and `delete_calendar_event` are
 * declared `edit`, as their routes are, and carry the caller's real delete
 * grant into the service (`deleteCtx`), which decides with the row in hand.
 * With no `permission_scope` on this path, a non-organiser is refused any
 * event write (change, invite, remove a guest, delete) even with both grants:
 * managing an event asks for `delete` AND tenant-wide reach, and the assistant
 * never has the reach. That is narrower than the screen, the safe direction.
 */
"use strict";

const { z } = require("zod");
const { EVENT_TYPES } = require("@praxis/shared/rules/calendar-event-types");
const service = require("./tasks.service");
const validator = require("./tasks.validator");
const messages = require("./task-messages.validator");
const taskSettings = require("./task-settings.service");
const teamTasks = require("./team-task.service");
const identityCache = require("../../../shared/cache/identity-cache");
const { asks, idFrom, day, word, oneOf } = require("../../../services/ai/read-facts");

const MOD = "MOD-00A";

/**
 * An event's Type as the AI may write it: one of the calendar screen's own
 * eleven, so the card draws the same dropdown with the model's pick selected
 * and the person can change it. The HTTP schema keeps the column's free string
 * (an older word must still load); only what the AI proposes is narrowed.
 * `safeExtend` because the update schema carries a refinement.
 */
const eventType = { event_type: z.enum(EVENT_TYPES).optional() };
const aiEventCreate = validator.schemas.eventCreate.safeExtend(eventType);
const aiEventUpdate = validator.schemas.aiEventUpdate.safeExtend(eventType);

/**
 * The caller, with no reach beyond themselves. `permission_scope`/`scope_ids`
 * are deliberately absent — see the header. The read adapter passes
 * `{ user_id }` as the third argument and the write adapter passes the full
 * actor, so both shapes land here as `caller`.
 */
const ctx = (caller) => ({ user: caller || {}, permission_scope: null, scope_ids: null, audience: "mine" });

/**
 * Whether the caller holds MOD-00A `edit` and `delete` (D1, 08/12/2026).
 *
 * The HTTP routes for deleting a task or an event are guarded with `edit`, so
 * a task's creator or an event's organiser reaches the service whatever their
 * role; the controller then reads the real `delete` grant (`readPermissions`)
 * and the service decides with the row in hand. An AI call never passes
 * through that controller, so the grant is read here instead, through the SAME
 * cache and the SAME connection `action-authz.assertAllowed` has just checked
 * the action's own permission on. The CEO holds every grant, as in rbac.js.
 *
 * A failed read is NOT turned into "no": it propagates, so a database fault
 * reads as a fault rather than as a permissions refusal nobody can explain.
 */
async function holdsGrants(client, caller) {
  if (!caller) return { edit: false, del: false };
  if (caller.is_ceo === true) return { edit: true, del: true };
  const grants = await identityCache.getGrants(client, { role_ids: caller.role_ids || [], module: MOD });
  return {
    edit: grants.some((g) => g.can_update === true),
    del: grants.some((g) => g.can_delete === true),
  };
}

/**
 * `ctx(caller)` plus the caller's real grants, under the names the service
 * reads: `can_delete` for a task (`assertCanDeleteTask`), and
 * `can_edit_events` / `can_delete_events` for an event (`canManageEvent`,
 * `canDeleteEvent`). The HTTP controller builds the event context this way for
 * every event read and write (`eventCtxOf`), so an event read here says
 * `can_manage` and `can_delete` exactly as the screen's does.
 *
 * Managing an event follows the delete rule (owner decision, 08/12/2026): the
 * organiser, or someone with `delete` AND tenant-wide reach. With no
 * `permission_scope` on this path, the assistant changes, invites to and
 * deletes only events the caller organises, whatever their grants.
 */
async function deleteCtx(client, caller) {
  const { edit, del } = await holdsGrants(client, caller);
  return { ...ctx(caller), can_delete: del, can_edit_events: edit, can_delete_events: del };
}

module.exports = {
  entity: "workspace_task",
  module_key: MOD,
  screens: [],

  reads: [
    { key: "list_my_tasks", service: (c, p, caller) => service.listTasks(c, ctx(caller), p || {}), permission: { module: MOD, action: "view" }, describe: "The caller's own tasks. Filter by status, priority, assigned_to, a free-text q (matches the title, the notes, the linked file's reference, its client's name and step titles), the record they hang off (entity_type + entity_id), or the operations file the work is on (dossier_id, and milestone_instance_id for one stage of its chain — a task on several stages is found under each), state (open, overdue, blocked or completed), completed_from and completed_to (a completion window), or has_file (linked to any operations file). Each row carries milestone_instance_ids and milestones (every stage it is on, in chain order); a stage's label is its French name and label_en its English one, so name it in the language the person is using." },
    { key: "get_my_task", service: (c, p, caller) => service.getTask(c, ctx(caller), p.task_id || p.id || p), permission: { module: MOD, action: "view" }, describe: "One of the caller's tasks by id, with its subtasks, watchers and dependencies." },
    { key: "my_task_board", service: (c, p, caller) => service.getBoard(c, ctx(caller), { dossier_id: p.dossier_id, assigned_to: p.assigned_to, q: p.q }), schema: asks({ dossier_id: idFrom("list_dossiers").optional(), assigned_to: idFrom("find_assignees").optional(), q: word("Words of the title, the notes, the file's reference or its client's name").optional() }), permission: { module: MOD, action: "view" }, describe: "The caller's tasks grouped into board columns by status. Accepts the same free-text q and dossier_id narrowing as the list." },
    { key: "my_day_timeline", service: (c, p, caller) => service.dayTimeline(c, ctx(caller), { from: p.from, to: p.to }), schema: asks({ from: day("The first day"), to: day("The day after the last one") }), permission: { module: MOD, action: "view" }, describe: "Tasks and calendar events merged into one chronological timeline between two datetimes." },
    { key: "task_settings", service: (c) => taskSettings.read(c), permission: { module: MOD, action: "view" }, describe: "Task Settings: whose name the tasks Praxis gives out by itself carry. `senders` is who was chosen; when it is empty, `default_senders` (the active accounts with the CEO role) are used." },
    { key: "my_deadlines", service: (c, p, caller) => service.deadlinesInRange(c, ctx(caller), { from: p.from, to: p.to }), schema: asks({ from: day("The first day"), to: day("The day after the last one") }), permission: { module: MOD, action: "view" }, describe: "The caller's task deadlines falling in a window — what is due, and when." },
    { key: "list_my_events", service: (c, p, caller) => service.listEvents(c, ctx(caller), { from: p.from, to: p.to, event_type: p.event_type }), schema: asks({ from: day("The first day"), to: day("The day after the last one"), event_type: oneOf(EVENT_TYPES, "Events of this type only").optional() }), permission: { module: MOD, action: "view" }, describe: "The caller's calendar (agenda): their meetings and other events in a window (from and to), optionally filtered by event_type." },
    { key: "get_my_event", service: async (c, p, caller) => service.getEvent(c, await deleteCtx(c, caller), p.event_id || p.id || p), permission: { module: MOD, action: "view" }, describe: "One calendar event by id, with its participants." },
    { key: "find_assignees", service: (c, p) => service.listAssignees(c, { q: p.q, limit: p.limit, offset: p.offset }), schema: asks({ q: word("Part of a name, everyone when left out").optional() }), permission: { module: MOD, action: "view" }, describe: "Active people a task can be assigned to, by name: user_id and full_name only. Pass q (part of a name) to narrow it. Use the user_id as assigned_to on create_task or update_task." },
  ],

  writes: [
    {
      key: "create_task",
      service: (c, p, actor) => service.createTask(c, ctx(actor), p),
      schema: validator.schemas.taskCreate,
      permission: { module: MOD, action: "create" },
      confirm: true,
      describe: "Create a task for the caller (title, due date, priority, assignee, reminder, subtasks, recurrence). Attach it to a record with entity_type + entity_id, and say what operations file the work is on with dossier_id (plus milestone_instance_ids for the stages of that file's chain the work belongs to — one or several, each must be a stage of THAT file, and clearing the file clears them; milestone_instance_id still names a single stage).",
    },
    {
      key: "update_task",
      service: (c, p, actor) => (({ task_id, ...patch }) => service.updateTask(c, ctx(actor), task_id, patch))(p),
      schema: validator.schemas.aiTaskUpdate,
      permission: { module: MOD, action: "edit" },
      confirm: true,
      describe: "Amend one of the caller's tasks by id (title, due date, priority, assignee, reminder, recurrence, and the operations file or milestones the work sits on — milestone_instance_ids replaces the whole set, [] clears it). Send dossier_id: null to unlink it from a file; moving it to another file drops stages you do not name.",
    },
    {
      key: "change_task_status",
      service: (c, p, actor) => service.changeStatus(c, ctx(actor), p.task_id, p.status, undefined, { note: p.note }),
      schema: messages.schemas.aiStatusChange,
      permission: { module: MOD, action: "edit" },
      confirm: true,
      describe: "Move a task by id to another status: this is how it is marked done. A note says what was done; whoever gave the task reads it in the message that tells them.",
    },
    {
      key: "take_task",
      service: (c, p, actor) => teamTasks.take(c, ctx(actor), p.task_id),
      schema: messages.schemas.aiTake,
      permission: { module: MOD, action: "edit" },
      confirm: true,
      describe: "Take a task Praxis gave to the caller's team and nobody has yet (a new lead, a website message, a won file, a client's payment or document). It becomes theirs; refused with the name when a colleague already took it. Taking a new lead makes the lead theirs too.",
    },
    {
      key: "add_task_note",
      service: (c, p, actor) => service.addNote(c, ctx(actor), p.task_id, { body: p.body }),
      schema: messages.schemas.aiNote,
      permission: { module: MOD, action: "edit" },
      confirm: true,
      describe: "Add a note to a task by id. Everyone who can open the task reads it.",
    },
    {
      key: "set_task_settings",
      service: (c, p, actor) => taskSettings.save(c, { data: p, actor }),
      schema: messages.schemas.settings,
      permission: { module: MOD, action: "approve" },
      confirm: true,
      describe: "Task Settings. `senders`: the one to three people whose name automatic tasks carry (user ids from find_assignees, in order); an empty list goes back to the active accounts with the CEO role. `kinds`, by automatic task (LEAD_NEW a new lead, ENQUIRY a website message, QUOTATION_ACCEPTED a won file to complete, PAYMENT_PROOF a payment to confirm, CLIENT_DOCUMENT a document to check): { on, receivers: TEAM (everyone who may do it) or PEOPLE (user_ids), user_ids, priority: LOW, NORMAL, HIGH or URGENT }. Only the ones named change. LEAD_NEW cannot be switched off.",
    },
    {
      key: "create_calendar_event",
      service: async (c, p, actor) => service.createEvent(c, await deleteCtx(c, actor), p),
      schema: aiEventCreate,
      permission: { module: MOD, action: "create" },
      confirm: true,
      describe: "Put a meeting or reminder on the caller's calendar (start, end or all-day, location, participants, recurrence). Always choose event_type from its list, from what the person said; they can change it on the card. Invite a colleague by user_id from find_assignees, or an outside guest by external_name.",
    },
    {
      key: "update_calendar_event",
      service: async (c, p, actor) => {
        const { event_id, ...patch } = p;
        return service.updateEvent(c, await deleteCtx(c, actor), event_id, patch);
      },
      schema: aiEventUpdate,
      permission: { module: MOD, action: "edit" },
      confirm: true,
      describe: "Move or amend a calendar event the caller organises, by id. Only its organiser may change it; an invitee answers through their own response. `series` decides whether one occurrence or the whole recurrence changes.",
    },
    /*
     * The two deletes follow D1 exactly as the HTTP routes do: declared `edit`,
     * the routes' own guard, so a task's creator or an event's organiser may run
     * them without the delete grant; the service then refuses anyone else who
     * lacks MOD-00A `delete`, which `deleteCtx` reads from the caller's real
     * grants. Declaring `delete` here would refuse the creator the AI path
     * while the screen lets them, and declaring `edit` with no grant in the ctx
     * would refuse everyone but the creator.
     */
    {
      key: "delete_task",
      service: async (c, p, actor) => {
        const out = await service.deleteTask(c, await deleteCtx(c, actor), p.task_id);
        return { entity_ref: `task:${p.task_id}`, data: out };
      },
      schema: validator.schemas.aiTaskDelete,
      permission: { module: MOD, action: "edit" },
      confirm: true,
      describe: "Delete one of the caller's tasks by id. Its creator may always delete it; anyone else needs the delete permission on My Workspace. A deleted parent's sub-tasks stay, as tasks of their own.",
    },
    {
      key: "delete_calendar_event",
      service: async (c, p, actor) => {
        const out = await service.deleteEvent(c, await deleteCtx(c, actor), p.event_id);
        return { entity_ref: `calendar_event:${p.event_id}`, data: out };
      },
      schema: validator.schemas.aiEventDelete,
      permission: { module: MOD, action: "edit" },
      confirm: true,
      describe: "Delete a calendar event by id. Its organiser may always delete it; anyone else needs the delete permission on My Workspace. Guests are not asked.",
    },
  ],
};
