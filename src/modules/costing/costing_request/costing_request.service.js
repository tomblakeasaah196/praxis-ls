/**
 * Costing requests (ENG-04, owner decisions Q3, Q5, Q6, Q9, Q10 and 17/12/2026).
 *
 * Sales asks for a price FROM THE REQUEST on the lead; Operations price it in
 * the Costing Requests queue under Costing and never need Leads. The life of
 * one ask:
 *
 *   OPEN         sent, to the Operations team (nobody yet) or a named officer
 *   IN_PROGRESS  an officer pressed Start Pricing: a costing exists, priced in
 *                the ordinary Costing editor with NO operations file (the
 *                meeting's "scratch pad": a prospect never gets a file just to
 *                be priced, so the Control Tower never counts one)
 *   PRICED       its costing was approved: Sales is told and quotes from it
 *   CANCELLED    Sales withdrew it
 *
 * THE DEADLINE IS A TASK. Once someone holds the ask, its deadline is a My
 * Workspace task on their desk with a reminder, so it shows in Today and the
 * reminder sweep fires it with no code of its own. Sent to the team, nobody
 * holds it yet: everyone who may price costings is told, and the task is made
 * when an officer is assigned or starts.
 *
 * EVERYONE CONCERNED IS TOLD TWICE, by bell and by chat: when it is asked and
 * when it comes back (costing_request.notices.js, CST-02). Sales see who was
 * told on the lead, and can remind whoever has it to price (LED-07).
 *
 * NOTHING IS TYPED TWICE. The request carries the service type's file fields
 * (`quote_request.file_details`), the required ones demanded here, when the
 * price is asked for, because that is when Operations need them; where the goods
 * start is asked and never demanded (`neededToPrice`). When the
 * request is won the file opens with them and the costing attaches to it
 * (quote_request.win.js, `attachToFile` below).
 *
 * TWO GRANTS. Asking and withdrawing are the salesperson's acts on their
 * request (MOD-20 `edit`); the queue, assigning, starting and sending back are
 * Operations' (MOD-46). The routes hold that split. Nobody sends a price to
 * Sales: the approval of its costing does (`costingApproved`, COST-5).
 */
"use strict";

const repo = require("./costing_request.repo");
const events = require("./costing_request.events");
const notices = require("./costing_request.notices");
const { factsOf } = require("./costing_request.facts");
const tasksRepo = require("../../dashboard/workspace/tasks.repo");
const tasksService = require("../../dashboard/workspace/tasks.service");
const workspaceEvents = require("../../dashboard/workspace/workspace.events");
const ownTitles = require("../../dashboard/workspace/own-titles");
const nextSteps = require("../../sales/lead/lead.next-step");
const { timezoneOf, zonedWallClockToUtc, toInstant } = require("../../dashboard/workspace/workspace.time");
const { emitEvent, audit, resolveActorId } = require("../../../shared/events/emit");
const { atomically } = require("../../../shared/db/tx");
const { quotation } = require("@praxis/shared");
const { isSystemFilled } = require("../../operations/shipment_details/shipment_details.rules");
const { AppError } = require("../../../utils/errors");

const costings = () => require("../costing/costing.service");
const leads = () => require("../../sales/lead/lead.service");
const requests = () => require("../../sales/quote_request/quote_request.service");
const shipmentRepo = () => require("../../operations/shipment_details/shipment_details.repo");
const shipmentDetails = () => require("../../operations/shipment_details/shipment_details.service");

const ref = (id) => "costing_request:" + id;
const LIVE = new Set(["OPEN", "IN_PROGRESS"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SETTLED_STAGES = new Set(["WON", "LOST"]);
/** Minutes before the deadline that its reminder fires: half a working morning. */
const REMINDER_MINUTES = 120;
/** Hours before Sales can send another reminder on the same request: half a working day. */
const REMIND_EVERY_HOURS = 4;

/* ── who may price ─────────────────────────────────────────────────────────── */

/** The Operations team: everyone whose access lets them price a costing (MOD-46 `create`). */
async function officerIds(client) {
  const { recipientsWithPermission } = require("../../notification/notification.repo");
  return recipientsWithPermission(client, events.COSTING_MODULE, "create");
}

/** The CEO passes every permission check without a grant (middleware/rbac.js). */
async function ceoIds(client) {
  const { roleCodeRecipients } = require("../../notification/notification.repo");
  return roleCodeRecipients(client, ["CEO"]);
}

async function people(client, ids) {
  const unique = [...new Set(ids)];
  if (!unique.length) return [];
  const { identityPrefix } = require("../../../shared/db/identity-schema");
  const id = await identityPrefix(client);
  const { rows } = await client.query(
    `SELECT user_id, full_name, email FROM ${id}app_user WHERE user_id = ANY($1::uuid[]) ORDER BY full_name NULLS LAST, email`,
    [unique],
  );
  return rows.map((u) => ({ user_id: u.user_id, name: u.full_name || u.email }));
}

/**
 * Who a request can be given to, by name: the Operations team. When nobody is
 * on it the CEO is offered instead, because somebody must be (CST-03).
 */
async function officers(client) {
  const team = await officerIds(client);
  return people(client, team.length ? team : await ceoIds(client));
}

/**
 * Who can price, for the Request Costing form (CST-03). When nobody is on the
 * team, a request sent to it would reach no one, so the form asks for a person
 * instead, and names who can give someone the right.
 */
async function whoCanPrice(client) {
  const team = await officerIds(client);
  if (team.length) return { officers: await people(client, team), team_empty: false, can_grant: [] };
  const { recipientsWithPermission } = require("../../notification/notification.repo");
  const ceo = await ceoIds(client);
  const admins = await recipientsWithPermission(client, events.ACCESS_MODULE, "approve");
  return { officers: await people(client, ceo), team_empty: true, can_grant: await people(client, [...ceo, ...admins]) };
}

async function assertOfficer(client, userId) {
  if ((await officerIds(client)).includes(userId) || (await ceoIds(client)).includes(userId)) return;
  throw new AppError(
    "NOT_AN_OFFICER",
    "This person cannot price costings. Pick someone who can, or send it to Operations as a team.",
    422,
    { assigned_to: ["cannot price costings"] },
  );
}

/** A request nobody holds must be one somebody can take (CST-03). */
async function assertTeamCanTakeIt(client) {
  if ((await officerIds(client)).length) return;
  const message = "Nobody on the Operations team can price costings yet. Pick a person.";
  throw new AppError("NOBODY_CAN_PRICE", message, 422, { assigned_to: [message] });
}

/* ── the deadline task ─────────────────────────────────────────────────────── */

/** The deadline, on `userId`'s desk, with a reminder. On the caller's transaction. */
async function deadlineTask(client, { request, row, userId, actorId }) {
  const assignee = await resolveActorId(client, userId);
  if (!assignee) return null;
  const creator = (await resolveActorId(client, actorId)) || assignee;
  const timeZone = await timezoneOf(client);
  const title = ownTitles.write(request.company_name ? "PRICE_FOR" : "PRICE", { request: request.public_ref, company: request.company_name });
  const task = await tasksRepo.insertTask(client, {
    title, status: "TO_DO", priority: "NORMAL",
    assigned_to: assignee, created_by: creator, due_at: row.due_at,
    entity_type: "costing_request", entity_id: row.costing_request_id,
  });
  await tasksService.writeReminders(client, {
    ownerType: "task", ownerId: task.task_id,
    input: { reminders: [{ reminder_minutes: REMINDER_MINUTES }] },
    anchor: row.due_at, timeZone, actor: { user_id: creator },
  });
  await emitEvent(client, {
    eventTypeKey: workspaceEvents.TASK_CREATED, moduleKey: workspaceEvents.MODULE,
    entityRef: `task:${task.task_id}`, actorUserId: creator,
    payload: { status: task.status, priority: task.priority, entity_ref: ref(row.costing_request_id) },
  });
  return task;
}

/** Move the deadline to a new holder: the old task is cancelled, a new one made. */
async function handOver(client, { row, request, userId, actorId }) {
  if (row.task_id) await nextSteps.close(client, { taskId: row.task_id, status: "CANCELLED", actorId });
  const task = userId ? await deadlineTask(client, { request, row, userId, actorId }) : null;
  return task ? task.task_id : null;
}

/* ── who is concerned (CST-02) ─────────────────────────────────────────────── */

/** Whoever has it to price: the officer it was given to, else the whole team. */
const pricers = async (client, row) => (row.assigned_to ? [row.assigned_to] : officerIds(client));

/* ── the file fields a request carries ─────────────────────────────────────── */

/**
 * The values a request already holds for the file's own columns: its route,
 * weight and cargo, in the same reading a win opens the file with (`routeFor`).
 * The full description stays the file's detailed description when it says more
 * than the commodity, which is its first line (E2E-17).
 */
async function routeValues(client, q) {
  const { routeFor } = require("../../sales/quote_request/quote_request.win");
  const out = await routeFor(client, q);
  if (String(q.cargo_description || "").trim() === out.commodity) delete out.commodity_desc;
  return out;
}

/** Field types whose value is a verified place or a record: a free-text request line is not one. */
const REFERENCE_TYPES = new Set(["PLACE", "LOCATION", "RATE_PROVIDER", "REF", "REFERENCE"]);

/** The request's verified place behind each file column a place field writes. */
const PLACE_ID_OF_COLUMN = {
  pol: "origin_place_id",
  pod: "destination_place_id",
  place_receipt: "collection_place_id",
  place_delivery: "delivery_place_id",
};

/**
 * What the file form's place fields open with (E2E-17): the catalogue place
 * the request already points at, else the catalogue place its text names
 * exactly ("douala" and "Douala" are one port), in the catalogue's own
 * spelling, so the picker shows a verified place and nobody picks it again.
 * Text the catalogue does not know is offered as it was typed.
 */
async function placeValues(client, q, route) {
  const columns = Object.keys(PLACE_ID_OF_COLUMN).filter((c) => route[c] !== undefined);
  if (!columns.length) return {};
  const geo = require("../../operations/geo_place/geo_place.service");
  const geoRepo = require("../../operations/geo_place/geo_place.repo");
  const ids = columns.map((c) => q[PLACE_ID_OF_COLUMN[c]]).filter(Boolean);
  const byId = new Map((ids.length ? await geoRepo.findByIds(client, ids) : []).map((p) => [String(p.geo_place_id), p]));
  const byText = await geo.resolveVerified(client, columns.map((c) => route[c]));
  const out = {};
  for (const c of columns) {
    const linked = byId.get(String(q[PLACE_ID_OF_COLUMN[c]] || ""));
    const named = byText.get(String(route[c] || "").trim());
    out[c] = (linked && linked.name) || (named && named.name) || route[c];
  }
  return out;
}

/**
 * The file fields nobody can know before a quote (E2E-22): arrival dates, the
 * bill of lading or air waybill, the vessel or flight, the declaration number,
 * the marks and the Free Time agreed. Request Costing does not ask for them; the file asks once it
 * exists. A field the company marked required is still asked, because Request
 * Costing refuses to send without it.
 */
const FILE_STAGE_ROLES = new Set(["ARRIVAL_DATE", "TRANSPORT_REF", "CUSTOMS_REF", "CONVEYANCE", "CARGO_MARKS"]);
const FILE_STAGE_KEYS = new Set(["eta", "ata", "bl_number", "mawb", "hawb", "declaration_no", "vessel_name", "voyage_no", "flight_no", "marks_numbers", "free_time_port_days", "free_time_empty_days"]);
const isFileStage = (f) =>
  !f.is_required && (FILE_STAGE_ROLES.has(String(f.facet_role || "").toUpperCase()) || FILE_STAGE_KEYS.has(f.key));

/**
 * Where the goods start never stops a costing request, on any service (owner,
 * 31/12/2026): a client says "ten 40' containers to Cameroon" and gives no port
 * of loading, and the commercial invoice is enough to price it. The question
 * stays on the form, optional. Read from what a field means, not from a list of
 * services, so a service or a form the company adds later follows it too.
 *
 * Only this ask is relaxed. The company's own form still requires the field when
 * a file is opened by hand, and a file opened by a win lists it for Operations
 * to fill in (`left.to_fill`).
 */
const ORIGIN_ROLES = new Set(["ORIGIN", "COLLECTION"]);
const ORIGIN_COLUMNS = new Set(["pol", "place_receipt"]);
const isOrigin = (f) => ORIGIN_ROLES.has(String(f.facet_role || "").toUpperCase()) || ORIGIN_COLUMNS.has(f.column_name);
const neededToPrice = (f) => Boolean(f.is_required) && !isOrigin(f);

/**
 * A choice as a person reads it (E2E-31): never a dash between a code and its
 * name ("IM4 (Home use)", not "IM4 — Home use"), and an Incoterm spelled one
 * way, the ICC's, as every other screen spells it (@praxis/shared incoterms):
 * the seeded file forms said "Delivered At Place" where the rest of the
 * product says "Delivered at Place". In the reader's language, because the
 * form shows one label.
 */
function readableOption(o, lang) {
  if (!o || typeof o !== "object") return o;
  const { incoterms } = require("@praxis/shared");
  const code = String(o.value || "").toUpperCase();
  const icc = incoterms.INCOTERMS.find((i) => i.code === code);
  const tidy = (s) => (typeof s === "string" ? s.replace(/^(\S+)\s+[—–-]{1,2}\s+(.+)$/, "$1 ($2)").replace(/\s+[—–]\s+/g, ", ") : s);
  const en = icc ? `${icc.code} (${icc.name_en})` : tidy(o.label_en);
  const fr = icc ? `${icc.code} (${icc.name_fr})` : tidy(o.label_fr);
  const shown = lang === "fr" ? fr || en : en || fr;
  return { ...o, label_en: shown, label_fr: fr || shown };
}

function quoteStageForm(form, lang = "en") {
  if (!form || !Array.isArray(form.groups)) return form;
  const groups = form.groups
    .map((g) => ({
      ...g,
      fields: (g.fields || [])
        .filter((f) => !isFileStage(f))
        .map((f) => ({
          ...f,
          is_required: neededToPrice(f),
          ...(Array.isArray(f.options) && f.options.length ? { options: f.options.map((o) => readableOption(o, lang)) } : {}),
        })),
    }))
    .filter((g) => g.fields.length > 0);
  return { ...form, groups };
}

/**
 * The service type's file form for a request, as Request Costing asks it:
 * without the fields only a file can know (E2E-22), and with the values the
 * request can already fill: what the request typed for the file before
 * (`file_details`), else what the request itself says for a field bound to a
 * file column, places as verified catalogue places (E2E-17).
 */
async function fileForm(client, { quoteRequestId, lang = "en" }) {
  const request = await repo.requestFor(client, quoteRequestId);
  if (!request) throw new AppError("NOT_FOUND", "Request not found", 404);
  if (!request.service_type_id) return { form: null, values: request.file_details || {} };
  const form = quoteStageForm(await shipmentDetails().formFor(client, request.service_type_id, { lang }), lang);
  const { rows } = await client.query("SELECT * FROM quote_request WHERE quote_request_id = $1", [quoteRequestId]);
  const q = rows[0] || {};
  const route = await routeValues(client, q);
  const places = await placeValues(client, q, route);
  const values = {};
  for (const g of form.groups || []) {
    for (const f of g.fields) {
      if (!f.column_name || route[f.column_name] === undefined) continue;
      const type = String(f.data_type || "").toUpperCase();
      if (type === "GEO_PLACE") values[f.key] = places[f.column_name] !== undefined ? places[f.column_name] : route[f.column_name];
      else if (!REFERENCE_TYPES.has(type) && !f.ref_kind) values[f.key] = route[f.column_name];
    }
  }
  // What was typed for the file before wins, except an empty box, which the
  // request's own value fills.
  const typed = Object.fromEntries(
    Object.entries(request.file_details || {}).filter(([, v]) => v !== null && v !== undefined && !(typeof v === "string" && v.trim() === "")),
  );
  // Whose places of collection and delivery the form offers first.
  return { form, values: { ...values, ...typed }, client_id: q.client_id || null };
}

/**
 * The file fields Operations need to price this request and do not have, named
 * as the form names them, or an empty list. The origin is never one of them. A service type with no form requires nothing.
 */
async function missingFileFields(client, { serviceTypeId, values }) {
  const set = await shipmentRepo().activeFieldSet(client, serviceTypeId);
  if (!set) return [];
  const fields = (await shipmentRepo().fieldsOf(client, set.service_type_field_set_id, { activeOnly: true })).filter((f) => !isSystemFilled(f));
  const blank = (v) => v === null || v === undefined || (typeof v === "string" && v.trim() === "") || (Array.isArray(v) && !v.length);
  return fields
    .filter((f) => neededToPrice(f) && f.is_active !== false && blank(values[f.key]))
    .map((f) => ({ key: f.key, label: f.label_en || f.label_fr || f.key }));
}

/** Only the keys the form defines, and only those a person answers: a stray key
 *  is dropped, never stored, and so is marks & numbers, which the file fills in
 *  itself (OPS-02). */
async function cleanFileDetails(client, { serviceTypeId, values }) {
  const set = await shipmentRepo().activeFieldSet(client, serviceTypeId);
  if (!set) return {};
  const fields = await shipmentRepo().fieldsOf(client, set.service_type_field_set_id, { activeOnly: true });
  const out = {};
  for (const f of fields) {
    if (!isSystemFilled(f) && Object.prototype.hasOwnProperty.call(values || {}, f.key)) out[f.key] = values[f.key];
  }
  return out;
}

/** The answers by the file column each one fills, for the request to keep (CST-05). */
async function answersByColumn(client, { serviceTypeId, values }) {
  const set = await shipmentRepo().activeFieldSet(client, serviceTypeId);
  if (!set) return {};
  const fields = await shipmentRepo().fieldsOf(client, set.service_type_field_set_id, { activeOnly: true });
  const answers = Object.fromEntries(fields.filter((f) => f.column_name && values[f.key] !== undefined).map((f) => [f.column_name, values[f.key]]));
  // What one of the unit chosen weighs, as the company's list says: the request keeps its weight in kg.
  const units = (fields.find((f) => f.column_name === "weight_unit") || {}).options_json || [];
  const unit = units.find((o) => String(o.value) === String(answers.weight_unit));
  return unit && unit.kg ? { ...answers, weight_unit_kg: unit.kg } : answers;
}

/**
 * A request somebody is pricing is no longer New (LED-08). The next stage is
 * Contacted, which the client reads as Under review. `auto` only moves forward,
 * so a request already at a meeting, quoted or settled stays where it is.
 */
const underWay = (client, { id, actor }) => requests().moveStage(client, { id, stage: "CONTACTED", actor, auto: true });

/* ── Sales: ask, withdraw ──────────────────────────────────────────────────── */

/** The tenant's moment for a typed deadline: a bare day reads as the end of that working day. */
async function deadlineOf(client, raw) {
  const timeZone = await timezoneOf(client);
  const at = toInstant(raw, { timeZone, dateOnlyTime: "17:00:00" });
  if (!at) throw new AppError("VALIDATION_ERROR", "The costing request needs a deadline", 422, { due_at: ["not a readable date"] });
  return at;
}

async function create(client, { data, actor = {} }) {
  const request = await repo.requestFor(client, data.quote_request_id);
  if (!request) throw new AppError("NOT_FOUND", "Request not found", 404);
  if (SETTLED_STAGES.has(request.stage)) {
    throw new AppError("LOCKED", `This request is ${request.stage === "WON" ? "won" : "lost"}: it needs no costing now.`, 422);
  }
  if (!request.service_type_id) {
    throw new AppError(
      "NO_SERVICE_TYPE",
      "Choose the service on the request first: Operations price a service.",
      422,
      { service_type_id: ["choose the service on the request"] },
    );
  }
  const live = await repo.liveForRequest(client, request.quote_request_id);
  if (live) {
    const { costing_sent_back_at: sentBackAt } = (await repo.get(client, live.costing_request_id)) || {};
    throw new AppError(
      "COSTING_REQUEST_EXISTS",
      sentBackAt
        ? "A costing is already asked for on this request. An approver sent it back, and Operations are correcting it."
        : "A costing is already asked for on this request.",
      409,
      { costing_request_id: live.costing_request_id },
    );
  }
  if (data.assigned_to) await assertOfficer(client, data.assigned_to);
  else await assertTeamCanTakeIt(client);

  const fileDetails = await cleanFileDetails(client, {
    serviceTypeId: request.service_type_id,
    values: { ...(request.file_details || {}), ...(data.file_details || {}) },
  });
  const missing = await missingFileFields(client, { serviceTypeId: request.service_type_id, values: fileDetails });
  if (missing.length) {
    throw new AppError(
      "MISSING_REQUIRED_FIELDS",
      `Operations need these to price it: ${missing.map((m) => m.label).join(", ")}.`,
      422,
      missing.reduce((a, m) => ({ ...a, [m.key]: ["required for this service"] }), {}),
    );
  }
  const dueAt = await deadlineOf(client, data.due_at);
  const actorId = await resolveActorId(client, actor.user_id);
  const watchers = [...new Set((data.watcher_ids || []).filter(Boolean))];

  const row = await atomically(client, async () => {
    await repo.setFileDetails(client, request.quote_request_id, fileDetails);
    if (Object.keys(fileDetails).length) {
      await requests().keepAnswers(client, {
        id: request.quote_request_id, actor,
        answers: await answersByColumn(client, { serviceTypeId: request.service_type_id, values: fileDetails }),
      });
    }
    let r = await repo.insert(client, {
      quote_request_id: request.quote_request_id, lead_id: request.lead_id, note: data.note || null,
      due_at: dueAt, requested_by: actorId, assigned_to: data.assigned_to || null, watcher_ids: watchers,
    });
    if (r.assigned_to) {
      const task = await deadlineTask(client, { request, row: r, userId: r.assigned_to, actorId });
      if (task) r = await repo.update(client, r.costing_request_id, { task_id: task.task_id });
    }
    await emitEvent(client, {
      eventTypeKey: events.REQUESTED, moduleKey: events.MODULE, entityRef: ref(r.costing_request_id), actorUserId: actorId,
      payload: { quote_request_id: request.quote_request_id, lead_id: request.lead_id, assigned_to: r.assigned_to, due_at: r.due_at },
    });
    await audit(client, {
      actorUserId: actorId, action: events.REQUESTED, moduleKey: events.MODULE, entityRef: ref(r.costing_request_id),
      after: { quote_request_id: r.quote_request_id, assigned_to: r.assigned_to, due_at: r.due_at, watcher_ids: r.watcher_ids },
    });
    // E2E-21: the company's next step moves on: follow the costing up by its deadline.
    // Before the request itself moves, so the task that asked for an answer says it was the costing.
    await leads().advanceStep(client, {
      leadId: request.lead_id, stage: "COSTING_REQUESTED", requestRef: request.public_ref, dueAt: r.due_at, actor,
    });
    await underWay(client, { id: request.quote_request_id, actor });
    return r;
  });

  await notices.tell(client, { row, request, kind: "REQUESTED", actorId, userIds: await pricers(client, row), alsoTell: watchers });
  return repo.get(client, row.costing_request_id);
}

async function cancel(client, { id, actor = {} }) {
  const actorId = await resolveActorId(client, actor.user_id);
  const out = await atomically(client, async () => {
    const before = await repo.lock(client, id);
    if (!before) throw new AppError("NOT_FOUND", "Costing request not found", 404);
    if (!LIVE.has(before.status)) throw new AppError("LOCKED", "This costing request is already settled.", 422, { status: before.status });
    if (before.task_id) await nextSteps.close(client, { taskId: before.task_id, status: "CANCELLED", actorId });
    const row = await repo.update(client, id, { status: "CANCELLED", cancelled_at: new Date(), cancelled_by: actorId });
    await audit(client, {
      actorUserId: actorId, action: events.CANCELLED, moduleKey: events.MODULE, entityRef: ref(id),
      before: { status: before.status }, after: { status: "CANCELLED" },
    });
    return { before, row };
  });
  // Whoever was told to price it is told to stop. The bell is enough: there is nothing left to do.
  const told = (await repo.noticesFor(client, [id])).map((n) => n.user_id);
  const request = await repo.requestFor(client, out.before.quote_request_id);
  await notices.tell(client, { row: out.row, request, kind: "WITHDRAWN", actorId, chat: false, userIds: [out.before.assigned_to, ...told] });
  return repo.get(client, id);
}

/**
 * A request settled (won or lost) while its costing request is still on
 * Operations' desk: the costing request is withdrawn quietly, its deadline task
 * closed, so the queue holds only work that still matters. Runs on the
 * caller's transaction. Returns the row withdrawn, or null.
 */
async function settleForRequest(client, { quoteRequestId, actor = {} }) {
  // E2E-21: a WON request moves its company's next step on (Done, or Make the
  // client when the win could not). Never throws: the win stands either way.
  const request = await repo.requestFor(client, quoteRequestId);
  if (request && request.stage === "WON") {
    await leads().advanceStep(client, { leadId: request.lead_id, stage: "WON", requestRef: request.public_ref, actor });
  }
  const live = await repo.liveForRequest(client, quoteRequestId);
  if (!live) return null;
  const actorId = await resolveActorId(client, actor.user_id);
  if (live.task_id) await nextSteps.close(client, { taskId: live.task_id, status: "CANCELLED", actorId });
  const row = await repo.update(client, live.costing_request_id, { status: "CANCELLED", cancelled_at: new Date(), cancelled_by: actorId });
  await audit(client, {
    actorUserId: actorId, action: events.CANCELLED, moduleKey: events.MODULE, entityRef: ref(live.costing_request_id),
    before: { status: live.status }, after: { status: "CANCELLED", reason: "request_settled" },
  });
  return row;
}

/** The moment Remind may be used again on a request, or null when it may be now. */
function nextReminderAt(last, now = new Date()) {
  if (!last) return null;
  const at = new Date(new Date(last).getTime() + REMIND_EVERY_HOURS * 3600000);
  return at > now ? at : null;
}

/**
 * Remind (LED-07): whoever has the request to price hears about it again, by
 * bell and by chat, from the person who pressed it. Once in REMIND_EVERY_HOURS
 * for the request, whoever presses: five colleagues each reminding once is five
 * messages about one costing.
 */
async function remind(client, { id, actor = {} }) {
  const actorId = await resolveActorId(client, actor.user_id);
  const out = await atomically(client, async () => {
    const row = await repo.lock(client, id);
    if (!row) throw new AppError("NOT_FOUND", "Costing request not found", 404);
    if (!LIVE.has(row.status)) throw new AppError("LOCKED", "This costing request is already settled.", 422, { status: row.status });
    const last = await repo.lastReminder(client, id);
    const next = nextReminderAt(last);
    if (next) {
      const timeZone = await timezoneOf(client);
      throw new AppError(
        "REMINDED_RECENTLY",
        `A reminder was sent on ${notices.momentText(last, timeZone)}. You can send another from ${notices.momentText(next, timeZone)}.`,
        409,
      );
    }
    const toRemind = await pricers(client, row);
    // Nobody is rung for their own act, so whoever presses hears that they are one of them (REQ-2).
    const you = Boolean(actorId) && toRemind.includes(actorId);
    const opened = await notices.open(client, { row, kind: "REMINDER", actorId, userIds: toRemind });
    if (!opened.length) {
      throw new AppError(
        "NOBODY_TO_REMIND",
        you
          ? "You are the one pricing this request, so there is nobody to remind."
          : "Nobody can price this request yet, so there is nobody to remind. Give it to someone in Costing Requests.",
        422,
      );
    }
    await emitEvent(client, {
      eventTypeKey: events.REMINDED, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actorId,
      payload: { quote_request_id: row.quote_request_id, user_ids: opened.map((n) => n.user_id) },
    });
    await audit(client, {
      actorUserId: actorId, action: events.REMINDED, moduleKey: events.MODULE, entityRef: ref(id),
      after: { user_ids: opened.map((n) => n.user_id) },
    });
    return { row, opened, you };
  });
  const request = await repo.requestFor(client, out.row.quote_request_id);
  const sent = await notices.send(client, { row: out.row, request, kind: "REMINDER", notices: out.opened, actorId });
  const reached = sent.filter((n) => n.bell || n.chat);
  return { costing_request_id: id, reminded: reached.length, reminded_names: reached.map((n) => n.name), you: out.you, ...(await tellings(client, [id])).get(id) };
}

/**
 * Who was told on each request, and whether Remind may be used now: what the
 * lead's Activity reads. `asked` and `priced` each hold the people reached, the
 * people nobody could reach, and when.
 */
async function tellings(client, ids) {
  const rows = await repo.noticesFor(client, ids);
  const out = new Map(ids.map((id) => [id, { asked: null, priced: null, reminded_at: null, reminded_by: null, remind_from: null }]));
  const add = (t, side, n) => {
    const s = t[side] || (t[side] = { at: n.created_at, told: [], missed: [] });
    const name = n.user_name || null;
    if (!name) return;
    if (n.bell || n.chat) {
      if (!s.told.includes(name)) s.told.push(name);
      s.missed = s.missed.filter((m) => m !== name);
    } else if (!s.told.includes(name) && !s.missed.includes(name)) s.missed.push(name);
  };
  for (const n of rows) {
    const t = out.get(n.costing_request_id);
    if (!t) continue;
    if (n.kind === "REQUESTED" || n.kind === "ASSIGNED") add(t, "asked", n);
    if (n.kind === "PRICED") add(t, "priced", n);
    if (n.kind === "REMINDER") {
      t.reminded_at = n.created_at;
      t.reminded_by = n.sent_by_name || null;
    }
  }
  for (const t of out.values()) t.remind_from = nextReminderAt(t.reminded_at);
  return out;
}

/* ── Operations: assign, start, send back ──────────────────────────────────── */

async function assign(client, { id, assignedTo, actor = {} }) {
  if (assignedTo) await assertOfficer(client, assignedTo);
  else await assertTeamCanTakeIt(client);
  const actorId = await resolveActorId(client, actor.user_id);
  const out = await atomically(client, async () => {
    const before = await repo.lock(client, id);
    if (!before) throw new AppError("NOT_FOUND", "Costing request not found", 404);
    if (!LIVE.has(before.status)) throw new AppError("LOCKED", "This costing request is already settled.", 422, { status: before.status });
    if ((before.assigned_to || null) === (assignedTo || null)) return { before, row: before, changed: false };
    const request = await repo.requestFor(client, before.quote_request_id);
    const taskId = await handOver(client, { row: before, request, userId: assignedTo || null, actorId });
    const row = await repo.update(client, id, { assigned_to: assignedTo || null, task_id: taskId });
    await audit(client, {
      actorUserId: actorId, action: events.ASSIGNED, moduleKey: events.MODULE, entityRef: ref(id),
      before: { assigned_to: before.assigned_to }, after: { assigned_to: row.assigned_to },
    });
    return { before, row, changed: true, request };
  });
  if (out.changed && assignedTo) {
    await notices.tell(client, { row: out.row, request: out.request, kind: "ASSIGNED", actorId, userIds: [assignedTo] });
  }
  return repo.get(client, id);
}

/**
 * Start Pricing: the costing this ask is priced in, made once. An officer who
 * starts an unassigned ask takes it, and the deadline moves to their desk.
 * Two officers pressing at once wait on the row lock: the second gets the
 * first one's costing.
 */
async function start(client, { id, actor = {} }) {
  const actorId = await resolveActorId(client, actor.user_id);
  return atomically(client, async () => {
    const before = await repo.lock(client, id);
    if (!before) throw new AppError("NOT_FOUND", "Costing request not found", 404);
    if (before.costing_id) return { costing_id: before.costing_id, costing_request_id: id, already: true };
    if (!LIVE.has(before.status)) throw new AppError("LOCKED", "This costing request is already settled.", 422, { status: before.status });
    const request = await repo.requestFor(client, before.quote_request_id);
    const costing = await costings().createForRequest(client, { quoteRequestId: before.quote_request_id, actor });
    const patch = { status: "IN_PROGRESS", costing_id: costing.costing_id };
    if (!before.assigned_to && actorId) {
      patch.assigned_to = actorId;
      patch.task_id = await handOver(client, { row: before, request, userId: actorId, actorId });
    }
    await repo.update(client, id, patch);
    await emitEvent(client, {
      eventTypeKey: events.STARTED, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actorId,
      payload: { costing_id: costing.costing_id, quote_request_id: before.quote_request_id },
    });
    await audit(client, {
      actorUserId: actorId, action: events.STARTED, moduleKey: events.MODULE, entityRef: ref(id),
      before: { status: before.status }, after: { status: "IN_PROGRESS", costing_id: costing.costing_id },
    });
    return { costing_id: costing.costing_id, costing_request_id: id, already: false };
  });
}

/**
 * Who is told that a price is ready: whoever asked, the request's owner,
 * whoever had it to price and the watchers. When none of the first two can open
 * the request any more (they left, or the request never had a salesperson),
 * everyone who works on Sales requests is told: a ready price nobody in Sales
 * hears about is a quotation nobody sends (COST-5).
 */
async function toldOfPrice(client, row, request) {
  const people = [row.requested_by, request.owner_user_id || request.lead_owner_user_id];
  const sales = (await notices.salesAmong(client, people)).length ? people : [...people, ...(await notices.salesTeam(client))];
  return [...sales, ...(await pricers(client, row)), ...(row.watcher_ids || [])];
}

/**
 * The costing of a request was approved (costing.service): Sales have it at
 * once, with nothing to press (COST-5, owner and CEO, 26/12/2026). Approved
 * again after it was reopened, they are told it changed, while the request is
 * still to win. A costing that answers no request concerns no salesperson:
 * whoever submitted it hears the decision from Approvals, and that is all.
 */
async function costingApproved(client, { costingId, actor = {} }) {
  const ask = await repo.forCosting(client, costingId);
  if (!ask || ask.status === "CANCELLED") return null;
  if (LIVE.has(ask.status)) return markPriced(client, { id: ask.costing_request_id, actor });
  const request = await repo.requestFor(client, ask.quote_request_id);
  if (!request || SETTLED_STAGES.has(request.stage)) return null;
  const actorId = await resolveActorId(client, actor.user_id);
  const row = await atomically(client, async () => {
    const r = await repo.update(client, ask.costing_request_id, { priced_at: new Date() });
    await audit(client, {
      actorUserId: actorId, action: events.PRICED, moduleKey: events.MODULE, entityRef: ref(ask.costing_request_id),
      before: { status: ask.status, priced_at: ask.priced_at }, after: { status: r.status, priced_at: r.priced_at, costing_id: costingId },
    });
    return r;
  });
  await notices.tell(client, { row, request, kind: "PRICED", again: true, actorId, userIds: () => toldOfPrice(client, row, request) });
  return repo.get(client, ask.costing_request_id);
}

/**
 * The price is ready and goes to Sales. A costing with no line is not a price,
 * so it is refused. Priced by the officer it was given to, whoever approved it.
 * The deadline task is done; everyone in `toldOfPrice` is told
 * by bell and by chat, and the lead's Activity shows it.
 */
async function markPriced(client, { id, actor = {} }) {
  const actorId = await resolveActorId(client, actor.user_id);
  const out = await atomically(client, async () => {
    const before = await repo.lock(client, id);
    if (!before) throw new AppError("NOT_FOUND", "Costing request not found", 404);
    if (before.status === "PRICED") return { before, row: before, already: true };
    if (!LIVE.has(before.status)) throw new AppError("LOCKED", "This costing request is already settled.", 422, { status: before.status });
    if (!before.costing_id || !(await repo.costingLineCount(client, before.costing_id))) {
      throw new AppError("COSTING_EMPTY", "Price at least one line on the costing before sending it to Sales.", 422);
    }
    // Sales quote only from a checked sheet: the same statuses Create
    // Quotation is offered on (shared quotation.COSTING_QUOTABLE).
    const status = await repo.costingStatus(client, before.costing_id);
    if (!quotation.COSTING_QUOTABLE.includes(status)) {
      throw new AppError(
        "COSTING_NOT_READY",
        "The costing must be approved before it goes to Sales. Sales quote only from an approved costing.",
        422,
        { costing_status: status },
      );
    }
    if (before.task_id) await nextSteps.close(client, { taskId: before.task_id, status: "DONE", actorId });
    const row = await repo.update(client, id, { status: "PRICED", priced_at: new Date(), priced_by: before.assigned_to || actorId });
    await emitEvent(client, {
      eventTypeKey: events.PRICED, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actorId,
      payload: { costing_id: row.costing_id, quote_request_id: row.quote_request_id },
    });
    await audit(client, {
      actorUserId: actorId, action: events.PRICED, moduleKey: events.MODULE, entityRef: ref(id),
      before: { status: before.status }, after: { status: "PRICED", costing_id: row.costing_id },
    });
    // E2E-21: the costing is ready, so the company's next step is the quotation.
    const priced = await repo.requestFor(client, row.quote_request_id);
    if (priced) {
      await underWay(client, { id: priced.quote_request_id, actor });
      await leads().advanceStep(client, { leadId: priced.lead_id, stage: "COSTING_READY", requestRef: priced.public_ref, actor });
    }
    return { before, row, already: false };
  });
  if (!out.already) {
    const request = await repo.requestFor(client, out.row.quote_request_id);
    await notices.tell(client, {
      row: out.row, request, kind: "PRICED", actorId, userIds: () => toldOfPrice(client, out.row, request),
    });
  }
  return repo.get(client, id);
}

/* ── reads ─────────────────────────────────────────────────────────────────── */

/** The end of today and the start of this week (Monday), on the tenant's clock. */
async function windows(client) {
  const timeZone = await timezoneOf(client);
  // @date-format:parts the tenant's calendar day, computed, never shown.
  const day = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const today = new Date(`${day}T00:00:00Z`);
  const weekday = (today.getUTCDay() + 6) % 7; // Monday = 0
  const parts = (d) => ({ year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() });
  const at = (d) => new Date(zonedWallClockToUtc(parts(d), timeZone)).toISOString();
  return {
    todayEnd: at(new Date(today.getTime() + 86400000)),
    weekStart: at(new Date(today.getTime() - weekday * 86400000)),
  };
}

async function list(client, q = {}, { userId = null } = {}) {
  const page = await repo.list(client, q, { userId });
  const tiles = await repo.kpis(client, await windows(client));
  return { ...page, tiles };
}

const kpis = async (client) => repo.kpis(client, await windows(client));
const get = (client, id) => repo.get(client, id);
const forLead = (client, leadId) => repo.forLead(client, leadId);

/** What Sales chose in the form, for one ask (costing_request.facts.js). */
async function fileFacts(client, row, lang) {
  const values = row.file_details || {};
  const set = row.service_type_id ? await shipmentRepo().activeFieldSet(client, row.service_type_id) : null;
  if (!set || !Object.keys(values).length) return { facts: [], covers: [] };
  const fields = await shipmentRepo().fieldsOf(client, set.service_type_field_set_id, { activeOnly: true });
  const ids = fields.filter((f) => f.data_type === "RATE_PROVIDER").map((f) => String(values[f.key] || "")).filter((v) => UUID.test(v));
  const carriers = ids.length
    ? (await client.query("SELECT rate_provider_id, name FROM rate_provider WHERE rate_provider_id = ANY($1::uuid[])", [ids])).rows
    : [];
  return factsOf(fields, values, {
    lang, carriers: new Map(carriers.map((c) => [String(c.rate_provider_id), c.name])),
    display: require("../../operations/shipment_details/shipment_details.rules").displayValue, readable: readableOption,
  });
}

/**
 * One ask in full, as Operations open it: the row, what Sales chose in the
 * form (CST-05) and the documents on the client's request (CST-04).
 */
async function detail(client, id, { lang = "en" } = {}) {
  const row = await repo.get(client, id);
  if (!row) return null;
  return { ...row, file: await fileFacts(client, row, lang), documents: await repo.documentsOf(client, id) };
}

/**
 * A document of the request, for someone who works the queue. Operations do
 * not have Leads, and a request's papers are Sales' in the vault, so the queue
 * opens them on its own grant (MOD-46): these papers, on this request, and
 * nothing else in the vault.
 */
async function assertDocument(client, { id, docId }) {
  if (UUID.test(String(id)) && UUID.test(String(docId)) && (await repo.hasDocument(client, id, docId))) return;
  throw new AppError("NOT_FOUND", "That document is not on this request", 404);
}

const officerFor = (client, quoteRequestId) => repo.officerFor(client, quoteRequestId);

module.exports = {
  officerFor,
  create, cancel, settleForRequest, assign, start, markPriced, costingApproved, list, kpis, get, detail, assertDocument, forLead, officers, whoCanPrice, fileForm,
  remind, tellings, nextReminderAt, missingFileFields, deadlineOf, REMINDER_MINUTES, REMIND_EVERY_HOURS,
  // Exposed for the unit tests (E2E-17, E2E-22, E2E-31).
  routeValues, quoteStageForm, readableOption,
};
