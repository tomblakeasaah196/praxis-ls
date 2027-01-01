/**
 * Operations file / dossier (MOD-29, KB §6.7) — the analytical cost object. Every
 * downstream money line tags dossier_id. Numbered ref via numbering.service;
 * lifecycle OPEN→IN_PROGRESS→COMPLETED/CANCELLED. SQL in the repo.
 */
"use strict";
const crypto = require("crypto");
const repo = require("./operations_file.repo");
const events = require("./operations_file.events");
const { canTransition, isTerminal, closedFile } = require("./operations_file.rules");
const numbering = require("../../../services/documents/numbering.service");
const closing = require("./operations_file.closing");
const inCharge = require("./operations_file.in_charge");
const toComplete = require("./operations_file.to_complete");
const milestones = require("../milestone/milestone.service");
const geoPlace = require("../geo_place/geo_place.service");
const details = require("../shipment_details/shipment_details.service");
const { fillMarks } = require("../_shared/file-marks");
const itinerary = require("../itinerary/itinerary.service");
const compliance = require("../../master/compliance/compliance.service");
const supporting = require("./operations_file.supporting");
const { emitEvent, audit } = require("../../../shared/events/emit");
const { logger } = require("../../../config/logger");
const { AppError } = require("../../../utils/errors");
const { atomically } = require("../../../shared/db/tx");

/**
 * Seed the dossier's milestone chain from its service type's active template.
 *
 * WHY THIS IS AUTOMATIC (2026-08-01). Instantiating milestones was a separate
 * manual call that, in practice, nobody made: the sandbox seed did it for one
 * dossier in five, and no screen ever wired `POST /milestones/instantiate` at
 * all. The result was dossiers with no chain, an empty 360° Milestones tab, and
 * a Control Tower with nothing to show progress from. A step that reliably
 * doesn't happen shouldn't be a step — the dossier is the centre of gravity and
 * milestones are its spine.
 *
 * BEST-EFFORT, AND DELIBERATELY SO. Called AFTER the dossier's transaction has
 * committed, in its own, and every failure is swallowed with a warning:
 *
 *   - no service_type_id on the dossier        → nothing to template from
 *   - no active template for that service type → instantiate throws 422
 *   - anything else                            → logged, not raised
 *
 * A dossier that exists without milestones is a normal, recoverable state (add
 * the template, instantiate later). A dossier that FAILED TO BE CREATED because
 * its milestones couldn't be seeded is not. Never let the tail wag the dog.
 */
/**
 * Write the file's base route on a newly opened file.
 *
 * BEST-EFFORT, like the milestone chain beside it: a file must open even if its
 * service type has no template or 0673's column is missing on this tenant.
 *
 * The base is derived from the file's own places on every read anyway (see
 * `itinerary.reconcile`), so a failure here no longer leaves a file routeless.
 * Writing it down is for the SQL that reads stored legs directly: the tower's
 * mode filter and the public corridors.
 */
async function seedItinerary(client, dossier) {
  if (!dossier || !dossier.service_type_id) return;
  await itinerary.sync(client, dossier.dossier_id);
}

/** The columns the itinerary's base route is derived from. */
const ROUTE_COLUMNS = ["place_receipt", "pol", "pod", "place_delivery", "pol_place_id", "pod_place_id", "service_type_id"];

async function seedMilestones(client, dossier, actor) {
  if (!dossier || !dossier.service_type_id) return;
  try {
    await milestones.instantiate(client, {
      dossierId: dossier.dossier_id,
      serviceTypeId: dossier.service_type_id,
      // Offsets run from today, not from the ETA: the template describes a
      // schedule from booking onward, and a dossier is booked when it's created.
      baseDate: null,
      actor,
    });
  } catch (err) {
    // The worker heard of the file first and gave it its steps: they are there.
    if (err && err.code === "ALREADY_INSTANTIATED") return;
    logger.warn(
      { dossier: dossier.ref, err },
      "[operations] milestone chain not seeded (dossier created regardless)",
    );
  }
}

/**
 * Turn free-text POL/POD into real geo_place references, at SAVE time.
 *
 * WHY HERE. Resolution used to happen only when the Control Tower map rendered,
 * which was the wrong trigger twice over: a port typed on a dossier nobody
 * looked at on the dashboard was never added to the catalogue at all, and even
 * when it was, nothing went back to link the dossier to the row it had just
 * created — so that dossier kept matching by name forever despite an exact row
 * now existing. Resolving on save fixes both: the port enters the catalogue the
 * first time anyone types it, and the dossier is linked immediately.
 *
 * Only fills a GAP: a dossier that already carries an id (the user picked from
 * the list) is left alone, and so is one with no port text to resolve.
 *
 * BEST-EFFORT, and outside any transaction — resolveMany may call Geoapify over
 * HTTP on a cache miss, and geoapify.service explicitly requires callers not to
 * hold a DB transaction across that wait. A failure leaves the dossier exactly
 * as the user saved it: the text is intact, the map falls back to name matching,
 * and the next save can try again. Never block a save on a geocoder.
 */
async function resolvePlaces(client, dossier) {
  if (!dossier) return dossier;
  const wanted = [];
  if (dossier.pol && !dossier.pol_place_id) wanted.push(dossier.pol);
  if (dossier.pod && !dossier.pod_place_id) wanted.push(dossier.pod);
  if (!wanted.length) return dossier;

  try {
    const found = await geoPlace.resolveMany(client, wanted);
    const patch = {};
    const polHit = dossier.pol ? found.get(dossier.pol) : null;
    const podHit = dossier.pod ? found.get(dossier.pod) : null;
    if (!dossier.pol_place_id && polHit && polHit.geo_place_id) patch.pol_place_id = polHit.geo_place_id;
    if (!dossier.pod_place_id && podHit && podHit.geo_place_id) patch.pod_place_id = podHit.geo_place_id;
    if (!Object.keys(patch).length) return dossier;
    return await repo.update(client, dossier.dossier_id, patch);
  } catch (err) {
    logger.warn(
      { dossier: dossier.ref, err },
      "[operations] port references unresolved (dossier saved regardless)",
    );
    return dossier;
  }
}

/** A port column and the catalogue link beside it. */
const PORT_LINKS = [["pol", "pol_place_id"], ["pod", "pod_place_id"]];
const samePort = (a, b) => String(a ?? "").trim().toLowerCase() === String(b ?? "").trim().toLowerCase();

/**
 * A port that changes lets go of its old link.
 *
 * The link is what the map, the route, the Control Tower and the client's
 * tracking page read, and `resolvePlaces` only ever fills an EMPTY one. So a
 * file whose port of loading was corrected from one city to another printed the
 * new name everywhere and went on being drawn from the old one. Emptied here,
 * on the way into every save, it is filled again from the new name just after.
 * A caller that sends the link itself is left alone.
 */
function relinkPorts(write, existing) {
  if (!existing) return write;
  const out = { ...write };
  for (const [port, link] of PORT_LINKS) {
    if (!(port in out) || link in out || samePort(out[port], existing[port])) continue;
    out[link] = null;
  }
  return out;
}

/** Does this write put a person in charge who was not? */
const namesSomebodyElse = (existing, write) =>
  !!write.owner_ops_id && write.owner_ops_id !== (existing && existing.owner_ops_id);

/** Is this write moving the file to another service type (or giving it its first)? */
const changesService = (existing, write) =>
  !!existing && !!write.service_type_id && write.service_type_id !== existing.service_type_id;

/**
 * Fold the service type's shipment-detail values into a dossier write.
 *
 * `data.details` arrives keyed by FIELD KEY, as the form renders it. The
 * shipment-details service turns that into a real write: the fields bound to a
 * dossier column become column values, the rest become `details_json`, every
 * one is validated against its definition, and the version of the form used is
 * pinned onto the file.
 *
 * WHY THIS IS THE ONLY PATH. `details_json` is a jsonb column, so anything that
 * wrote it directly could put anything in it — and then the panel, the
 * documents and the completeness figure would all be reading values nothing had
 * checked. Routing every write through one place is what makes the field
 * definitions a contract rather than a suggestion.
 *
 * `enforceRequired` is true on CREATE only. That is the product rule: a file
 * opens on the day the booking lands, when the BL number and the ETA genuinely
 * are not known — so only the fields the service-type owner marked required are
 * demanded, and only at the moment the file is opened. Afterwards a value can be
 * cleared and corrected without the save being refused; completeness reports it.
 */
async function foldDetails(client, { data, existing = null, enforceRequired }) {
  const { details: values, ...rest } = data;
  if (namesSomebodyElse(existing, rest)) await inCharge.assertCanBe(client, rest.owner_ops_id);
  const serviceTypeId = rest.service_type_id || (existing && existing.service_type_id);
  let write;
  if (changesService(existing, rest)) {
    // Another service asks other questions: its own form is used, not the one
    // the file was opened with, and the answers both ask for are kept.
    const { patch } = await details.applyNewService(client, {
      existing, serviceTypeId, values: values || {}, enforceRequired,
    });
    write = { ...patch, ...rest };
  } else if (values === undefined && !enforceRequired) {
    // Nothing to fold and no form to enforce: leave the write exactly as it was,
    // so every caller that predates the SSDC keeps working untouched.
    write = rest;
  } else {
    const { patch } = await details.applyValues(client, {
      serviceTypeId,
      // A created file keeps the version it was opened under: republishing a
      // form must not change what an open file is validated against. A file not
      // created yet (none, or a DRAFT) is always checked against the live form,
      // so an option added while the new-file window is open can be used at once.
      fieldSetId: existing && existing.status !== "DRAFT" ? existing.service_type_field_set_id : null,
      values: values || {},
      existingDetails: existing ? existing.details_json || {} : {},
      enforceRequired,
    });
    // The explicit `rest` wins over the folded patch: a caller that set `pol`
    // directly (the AI path, the sales→operations handoff) is not overridden by
    // an absent detail value.
    write = { ...patch, ...rest };
  }
  // MARKS & NUMBERS IS THE SYSTEM'S, ON EVERY SERVICE (OPS-02). This is the one
  // choke point every create, promote and edit passes through, so whatever a
  // form or an API caller sent for it is replaced here by what the containers,
  // or the packages, say.
  return fillMarks(client, { write: relinkPorts(write, existing), existing });
}

/**
 * Open a DRAFT — the creation wizard's first step.
 *
 * WHY IT EXISTS AT ALL. A document can only be attached to a file that exists:
 * the vault's rows carry `dossier_id`. Legacy had the same constraint and
 * answered it by refusing uploads until after save, which is why in practice
 * nothing is ever attached at creation. A draft makes the upload ordinary.
 *
 * NO REF IS BURNED. Our refs are sequential and people reconcile against them,
 * so an abandoned draft must not leave a gap. The placeholder is unique by
 * construction and unmistakable; `promote` swaps it for the real one.
 *
 * NO MILESTONES, NO EVENT. `dossier.created` is what instantiates the milestone
 * chain and what the orchestration layer listens to — firing it here would
 * schedule work against a file that may never open. Promotion is the birth.
 *
 * REQUIRED FIELDS ARE NOT ENFORCED YET, deliberately: the whole point of the
 * wizard's second step is that they are filled in after this call. Promotion is
 * where the service type's `is_required` fields are demanded.
 */
async function createDraft(client, { data, actor = {} }) {
  if (data.client_id) await assertClientMayHaveFile(client, data.client_id);
  const write = await foldDetails(client, { data, enforceRequired: false });
  await client.query("BEGIN");
  try {
    const row = await repo.insert(client, {
      ...write,
      ref: "DRAFT-" + crypto.randomUUID(),
      status: "DRAFT",
      draft_started_at: new Date().toISOString(),
    });
    await audit(client, { actorUserId: actor.user_id || null, action: "dossier.draft_started", moduleKey: events.MODULE, entityRef: "dossier:" + row.dossier_id, after: { dossier_id: row.dossier_id } });
    await client.query("COMMIT");
    return row;
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

function assertDraft(file) {
  if (!file) throw new AppError("NOT_FOUND", "Operations file not found", 404);
  if (file.status !== "DRAFT") throw new AppError("NOT_A_DRAFT", "This file has already been opened", 422);
}

/**
 * DRAFT → OPEN. This is where a draft becomes a file.
 *
 * Everything `create` does at once, done here instead: the ref is allocated,
 * the service type's required fields are enforced, `dossier.created` fires, and
 * the milestone chain is instantiated. A caller that never reaches this point
 * has left no file behind and nothing scheduled against one.
 */
async function promote(client, { id, data = {}, actor = {} }) {
  const before = await repo.get(client, id);
  assertDraft(before);

  // Enforced HERE, not at draft creation: the wizard's whole shape is that the
  // details arrive after the file exists.
  const write = await foldDetails(client, { data, existing: before, enforceRequired: true });

  await client.query("BEGIN");
  let row;
  try {
    // Opened twice at once, the second waits here and finds it open: it would
    // otherwise give the file another reference and announce it again.
    assertDraft(await repo.getForUpdate(client, id));
    const entityId = write.entity_id || before.entity_id;
    if (!entityId) throw new AppError("REF_REQUIRED", "entity_id is required to allocate a file reference", 422);
    // The allocator owns generate → write → retry as one step, so the reference
    // and the promoted row commit together and the unique index on `dossier.ref`
    // stays the thing that decides a collision. See operation-reference.js.
    const alloc = await numbering.allocateOperationReference(client, {
      entityId,
      serviceTypeId: write.service_type_id || before.service_type_id || null,
      write: (ref) => repo.update(client, id, { ...write, ref, status: "OPEN" }),
    });
    row = alloc.row;
    await emitEvent(client, { eventTypeKey: events.CREATED, moduleKey: events.MODULE, entityRef: "dossier:" + id, actorUserId: actor.user_id || null });
    await audit(client, { actorUserId: actor.user_id || null, action: events.CREATED, moduleKey: events.MODULE, entityRef: "dossier:" + id, before, after: row });
    await client.query("COMMIT");
  } catch (err) { await client.query("ROLLBACK"); throw err; }

  // Outside the transaction for the same reasons `create` does it — milestone
  // instantiation opens its own, and geocoding may wait on HTTP.
  await seedMilestones(client, row, actor);
  await seedItinerary(client, row);
  await inCharge.tell(client, { file: row, actor });
  return await resolvePlaces(client, row);
}

/**
 * Delete abandoned drafts.
 *
 * A draft nobody finished is litter, not history: it has no ref anybody has
 * seen, no milestones, and no downstream rows to orphan. Container lines
 * cascade. Vault rows do NOT — they own bytes in storage — so they are removed
 * explicitly and their objects deleted, which is the whole reason this is a
 * function and not a one-line DELETE.
 *
 * Drafts that acquired documents are kept regardless of age: somebody uploaded
 * a bill of lading against that file, and throwing it away because they did not
 * finish the form the same afternoon is the wrong trade.
 */
async function sweepDrafts(client, { olderThanHours = 48, storage = null } = {}) {
  const { rows } = await client.query(
    `SELECT d.dossier_id FROM dossier d
      WHERE d.status = 'DRAFT'
        AND d.draft_started_at < now() - ($1 || ' hours')::interval
        AND NOT EXISTS (SELECT 1 FROM document_vault v WHERE v.dossier_id = d.dossier_id)`,
    [String(olderThanHours)],
  );
  let deleted = 0;
  for (const { dossier_id: dossierId } of rows) {
    await client.query("BEGIN");
    try {
      await client.query("DELETE FROM dossier_container_line WHERE dossier_id = $1", [dossierId]);
      await client.query("DELETE FROM dossier WHERE dossier_id = $1 AND status = 'DRAFT'", [dossierId]);
      await client.query("COMMIT");
      deleted += 1;
    } catch (err) {
      await client.query("ROLLBACK");
      logger.warn({ err, dossierId }, "draft sweep: could not delete abandoned draft");
    }
  }
  if (storage) logger.info({ deleted }, "draft sweep complete");
  return { deleted, considered: rows.length };
}

/**
 * Save step 1 of the wizard again, on the draft it already opened.
 *
 * Going back to correct the client or the service type and pressing Continue
 * used to open a SECOND draft, and whatever had been attached to the first
 * stayed behind on a file nobody would ever finish.
 */
async function saveDraft(client, { id, data, actor = {} }) {
  if (data.client_id) await assertClientMayHaveFile(client, data.client_id);
  return atomically(client, async () => {
    const before = await repo.getForUpdate(client, id);
    assertDraft(before);
    const rest = { ...data };
    delete rest.ref;
    delete rest.status;
    const row = await repo.update(client, id, await foldDetails(client, { data: rest, existing: before, enforceRequired: false }));
    await audit(client, { actorUserId: actor.user_id || null, action: "dossier.draft_saved", moduleKey: events.MODULE, entityRef: "dossier:" + id, before, after: row });
    return row;
  });
}

async function insertForCreate(client, { data, actor = {} }) {
  // This is deliberately boundary-free: callers such as opportunity.win own a
  // larger transaction that must commit the dossier link and the opportunity
  // transition together. It also performs no post-commit initialization.
  if (data.client_id) await assertClientMayHaveFile(client, data.client_id);
  const write = await foldDetails(client, { data, enforceRequired: true });
  return insertOpened(client, { write, actor });
}

/**
 * Open the file a WON request is owed (E2E-42). The deal is won and nobody is at
 * a form, so nothing the client typed, and nothing nobody has asked them yet,
 * stops the file: a street address stays as typed, and what is left for
 * Operations comes back as `left` (`{ to_pin, to_fill, dropped }`), in the
 * file's own notice and in the win's answer. Only two things still refuse, both
 * a person's to settle: a client on hard block, and no corporate entity to
 * number the file under.
 *
 * `containers` are the request's own lines (`[{ container_type_ref_id, qty }]`,
 * 15610): the boxes the client asked for are the boxes on the file (E2E-46).
 *
 * Boundary-free like `insertForCreate`: the win owns the transaction.
 */
async function openForWin(client, { data, ifAsked = {}, containers = [], actor = {} }) {
  if (data.client_id) await assertClientMayHaveFile(client, data.client_id);
  const { details: values, ...direct } = data;
  const known = await details.openWithWhatIsKnown(client, { serviceTypeId: direct.service_type_id || null, values, direct, ifAsked });
  // From the packages here, and from the boxes once `addAtOpening` has put them on.
  const write = await fillMarks(client, { write: known.write });
  const { left } = known;
  const dossier = await insertOpened(client, {
    write, actor,
    payload: { from_request: true, to_pin: left.to_pin, to_fill: left.to_fill },
    // Before the opening is announced, so nobody hears of the file twice (notify-events).
    opened: (file) => toComplete.ask(client, { file, left }),
  });
  const boxes = await require("../dossier_container/dossier_container.service").addAtOpening(client, {
    dossierId: dossier.dossier_id, lines: containers, actor,
  });
  return { dossier, left, containers: boxes };
}

/** A client on hard block gets no file, whoever opens it. */
async function assertClientMayHaveFile(client, clientId) {
  const gate = await compliance.assertAllowed(client, { kind: "client", partyId: clientId, action: "dossier_create" });
  if (!gate.allowed) throw new AppError("COMPLIANCE_BLOCKED", gate.reason || "This client is hard-blocked.", 409, { blockingFlags: gate.blockingFlags });
}

/** Number and insert an OPEN file, and say so. `write` has been through the form. */
async function insertOpened(client, { write, actor = {}, payload = undefined, opened = null }) {
  if (!write.entity_id) throw new AppError("REF_REQUIRED", "entity_id is required to allocate a file reference", 422);

  const fields = { ...write };
  delete fields.ref;
  const alloc = await numbering.allocateOperationReference(client, {
    entityId: fields.entity_id,
    serviceTypeId: fields.service_type_id || null,
    write: (ref) => repo.insert(client, { ...fields, ref, status: "OPEN" }),
  });
  const row = alloc.row;
  if (opened) await opened(row);
  await emitEvent(client, {
    eventTypeKey: events.CREATED, moduleKey: events.MODULE, entityRef: "dossier:" + row.dossier_id, actorUserId: actor.user_id || null,
    ...(payload ? { payload } : {}),
  });
  await audit(client, { actorUserId: actor.user_id || null, action: events.CREATED, moduleKey: events.MODULE, entityRef: "dossier:" + row.dossier_id, after: row });
  return row;
}

async function initializeCreated(client, { dossier, actor = {} }) {
  // Never call while a business transaction is open. Milestone instantiation
  // owns its transaction and place resolution may wait on a geocoder.
  await seedMilestones(client, dossier, actor);
  await seedItinerary(client, dossier);
  await inCharge.tell(client, { file: dossier, actor });
  return resolvePlaces(client, dossier);
}

async function create(client, { data, actor = {} }) {
  const row = await atomically(client, () => insertForCreate(client, { data, actor }));
  return initializeCreated(client, { dossier: row, actor });
}

/** The two dates the milestone chain is scheduled against, in the order
 *  `milestone.resolveTarget` consults them. */
const TARGET_DATES = ["promised_delivery_date", "eta"];

const sameDay = (a, b) => {
  const iso = (v) => (v ? new Date(v).toISOString().slice(0, 10) : null);
  return iso(a) === iso(b);
};

/**
 * Re-baseline the chain when the date it is scheduled against moves.
 *
 * ── THE GAP THIS CLOSES ─────────────────────────────────────────────────────
 *
 * `recalculate` ran on ADVANCE, REOPEN and INSERT, and from a manual button. Its
 * validator has accepted a `TARGET_CHANGED` trigger since the weighted engine
 * shipped — and NOTHING EVER SENT ONE. So setting or correcting the promised
 * delivery date left every downstream stage sitting on dates computed from the
 * old target, and the only way to make the chain agree with the file was for
 * somebody to notice and press Recalculate.
 *
 * That is the difference between a date the engine reads once at creation and a
 * date the engine is scheduled against. The second is what was asked for, and it
 * is what `is_target_lock` needs to mean anything: the lock compresses the
 * remaining stages toward the committed date, and it cannot do that against a
 * date it was never told about.
 *
 * ── BEST-EFFORT, LIKE THE SEEDING BESIDE IT ─────────────────────────────────
 *
 * A file whose ETA was just corrected must save. A chain that could not be
 * re-planned is recoverable — the dates are stale until the next advance or a
 * press of Recalculate — whereas a rejected save loses the correction the
 * operator just made. Logged with the dossier ref so a persistent failure is
 * findable rather than silent.
 *
 * ── THE PROMISE MOVES THE SLA STAGE, THE ETA DOES NOT ───────────────────────
 *
 * Re-planning alone was not enough for the PROMISE. The SLA stage's own
 * `planned_due` is stamped from the file's date when the chain opens, and the
 * scheduler takes that stamped date over the file's new one (`lockedStage
 * .plannedDue || targetDate`), so a corrected delivery date saved on the file
 * moved nothing on the chain: the screen kept showing the old commitment. A
 * moved promise therefore goes through `milestones.moveCommitment`, which moves
 * the SLA stage, keeps the history and re-plans.
 *
 * An ETA is the carrier's estimate and is deliberately NOT a commitment. Moving
 * the SLA stage for a late vessel would turn the carrier's delay into ours
 * (0679), so an ETA-only change keeps the plain re-plan. So does CLEARING the
 * promise: there is no new date to pin the stage to.
 */
async function rescheduleOnTargetChange(client, { before, after, actor }) {
  const moved = TARGET_DATES.filter((k) => !sameDay(before[k], after[k]));
  if (!moved.length) return;
  try {
    if (moved.includes("promised_delivery_date") && after.promised_delivery_date) {
      await milestones.moveCommitment(client, {
        dossierId: after.dossier_id,
        date: new Date(after.promised_delivery_date).toISOString().slice(0, 10),
        source: "FILE_FORM",
        // Until now the app had only its own date, and nobody was given that one.
        first: !before.promised_delivery_date,
        actor,
      });
      return;
    }
    await milestones.recalculate(client, {
      dossierId: after.dossier_id,
      trigger: "TARGET_CHANGED",
      actor,
    });
  } catch (err) {
    logger.warn(
      { err, dossier: after.ref, moved },
      "[operations] milestone chain not re-planned after a target-date change",
    );
  }
}

/**
 * A file's reference is fixed at the moment it opens.
 *
 * It has been printed on a transit order, quoted in an email and typed into a
 * client's own system by then, so changing it does not rename the file — it
 * creates a second name for it that only we know about. That holds however the
 * file changes afterwards: a different service type, a different entity, a
 * status transition, a correction to every other field. None of them touch it.
 *
 * REJECTED RATHER THAN STRIPPED, so a caller trying to set one finds out. An
 * echo of the value the file already has is allowed through: a client that
 * PATCHes back the object it read is not attempting a rename, and failing that
 * would punish the commonest shape of update in the system.
 *
 * The REST validator never accepted `ref` in the first place (`update` is
 * `create.partial()`, and `create` has no such field). This guard is for the
 * in-process callers — the AI action registry, the orchestration handlers —
 * which reach `service.update` directly with no zod anywhere near them.
 */
function assertReferenceUnchanged(before, patch) {
  if (!Object.prototype.hasOwnProperty.call(patch, "ref")) return;
  if (patch.ref === before.ref) return;
  throw new AppError(
    "REF_IMMUTABLE",
    "An operations file's reference is permanent and cannot be changed",
    422,
    { ref: ["already allocated as " + before.ref] },
  );
}

async function update(client, { id, patch, actor = {} }) {
  // The file, its audit entry and (on a new service type) the end of its old
  // milestones are one step: held for the length of the save, so two people
  // cannot write over each other and nobody edits a file just completed.
  const { before, row } = await atomically(client, async () => {
    const held = await repo.getForUpdate(client, id);
    if (!held) throw new AppError("NOT_FOUND", "Operations file not found", 404);
    if (isTerminal(held.status)) throw closedFile(held.status);
    assertReferenceUnchanged(held, patch);
    // The status moves by `transition` alone. An echo of the file's own
    // reference got this far (see above); it is dropped rather than rewritten,
    // so `ref` never appears in an UPDATE statement.
    const rest = { ...patch };
    delete rest.status;
    delete rest.ref;
    if (changesService(held, rest)) await milestones.dropUnstartedChain(client, { dossierId: id });
    const saved = await repo.update(client, id, await foldDetails(client, { data: rest, existing: held, enforceRequired: false }));
    await audit(client, { actorUserId: actor.user_id || null, action: events.UPDATED, moduleKey: events.MODULE, entityRef: "dossier:" + id, before: held, after: saved });
    return { before: held, row: saved };
  });
  // A draft is nobody's yet: its person is told when it opens.
  if (row.status !== "DRAFT" && namesSomebodyElse(before, row)) await inCharge.tell(client, { file: row, actor });
  if (changesService(before, row)) {
    // The new service's own steps, planned from the dates the file has now.
    // A draft gets its chain when it opens, like any other file.
    if (row.status !== "DRAFT") await seedMilestones(client, row, actor);
  } else {
    // The whole chain re-plans when the date it is scheduled against moves. Compared
    // by DAY, not by value: these are `date` columns that arrive as strings from a
    // form and as Date objects from pg, and a re-plan on every unrelated save would
    // rewrite planned dates, and log a rebaseline row, for nothing.
    await rescheduleOnTargetChange(client, { before, after: row, actor });
  }
  // Edits change ports too — retyping POL clears its id client-side, so this is
  // what re-links it. Safe to call unconditionally: it no-ops when both ids are
  // already set, which is the common case.
  const resolved = await resolvePlaces(client, row);
  // The base route follows the file. Only when a place moved, so an unrelated
  // save does not rewrite the itinerary; best-effort inside `sync`.
  if (ROUTE_COLUMNS.some((k) => String(before[k] ?? "") !== String((resolved || row)[k] ?? ""))) {
    await itinerary.sync(client, id);
  }
  await toComplete.settle(client, { file: resolved || row, actor });
  return resolved;
}

/**
 * Write on a file a fact that another record settles, where the file has not
 * answered it itself. A closed file is left as it is.
 */
async function answerFrom(client, { id, role, value, actor = {} }) {
  const before = await repo.getForUpdate(client, id);
  if (!before || isTerminal(before.status)) return null;
  const write = await details.answerFor(client, { file: before, role, value });
  if (!write) return null;
  const after = await repo.update(client, id, write);
  await audit(client, { actorUserId: actor.user_id || null, action: events.UPDATED, moduleKey: events.MODULE, entityRef: "dossier:" + id, before, after });
  await toComplete.settle(client, { file: after, actor });
  return after;
}

/**
 * Where the goods leave from, as the client said it when accepting (OPS-13): the
 * port, or that they do not know it yet, which the task to complete the file then
 * says. Only while the file has none: whoever named one since knows better.
 */
async function originFromClient(client, { id, port = null, placeId = null, actor = {} }) {
  const entry = { actorUserId: actor.user_id || null, outsider: !actor.user_id, moduleKey: events.MODULE, entityRef: "dossier:" + id };
  const file = await atomically(client, async () => {
    const before = await repo.getForUpdate(client, id);
    if (!before || isTerminal(before.status) || before.pol_place_id || String(before.pol || "").trim()) return null;
    if (!port) {
      await audit(client, { ...entry, action: "dossier.origin_unknown", after: { origin_unknown: true } });
      return before;
    }
    const after = await repo.update(client, id, { pol: port, pol_place_id: placeId });
    await audit(client, { ...entry, action: events.UPDATED, before, after });
    return after;
  });
  if (!file) return null;
  const placed = port ? await resolvePlaces(client, file) : file;
  if (port) await itinerary.sync(client, id);
  await toComplete.settle(client, { file: placed, actor });
  return placed;
}

/**
 * What is still open on a file, for the window that closes it (15758).
 *
 * @param mayApprove may this person close a file whose milestones are not done?
 * @param readable   the money modules this person may read
 */
async function closingCheck(client, { id, to, mayApprove = false, readable = [] }) {
  const file = await repo.get(client, id);
  if (!file) throw new AppError("NOT_FOUND", "Operations file not found", 404);
  if (isTerminal(file.status)) throw closedFile(file.status);
  return closing.check(client, { file, to, mayApprove, readable });
}

/**
 * Move a file along: started, completed or cancelled.
 *
 * Completing and cancelling look at the whole file first and close its tasks and
 * events with it: see operations_file.closing. A draft has nothing to look at.
 *
 * `mayApprove` is asked of the caller because rights live with the request: a
 * caller that does not say is refused what needs it.
 */
async function transition(client, { id, to, reason = null, mayApprove = false, actor = {} }) {
  const { row, closed } = await atomically(client, async () => {
    const before = await repo.getForUpdate(client, id);
    if (!before) throw new AppError("NOT_FOUND", "Operations file not found", 404);
    // Said without the two codes: the reader is somebody whose colleague moved
    // the file while they were looking at it, and the page they reload says the rest.
    if (!canTransition(before.status, to)) throw new AppError("BAD_TRANSITION", "This file is not at that step any more. Reload it to see where it stands.", 422);
    const settled = isTerminal(to) ? await closing.settle(client, { file: before, to, reason, mayApprove, actor }) : null;
    const after = await repo.update(client, id, { status: to, ...(settled ? settled.fields : {}) });
    await emitEvent(client, { eventTypeKey: events.UPDATED, moduleKey: events.MODULE, entityRef: "dossier:" + id, actorUserId: actor.user_id || null });
    await audit(client, { actorUserId: actor.user_id || null, action: events.statusChange(to), moduleKey: events.MODULE, entityRef: "dossier:" + id, before, after });
    return { row: after, closed: settled };
  });
  if (closed) await closing.tell(client, { file: row, to, people: closed.people, reason: closed.reason, actor });
  if (closed) await toComplete.settle(client, { file: row, actor });
  return row;
}

const round2 = (n) => Math.round(n * 100) / 100;
const { reconcile } = require("../../costing/costing/costing.rules");
const { appliesTo: hasExtraCharges } = require("../../commercial/extra_charge_simulation/extra_charge_simulation.rules");

const person = (id, name) => (id ? { user_id: id, name: name || null } : null);

/**
 * 360° view of a dossier: header + downstream rollups, plus the Money breakdown
 * (service HT / débours / TVA / margin / budget-vs-actual), what is still owed,
 * the SoD People (issuer/validator/approver with names) and document rows.
 * Margin keys are named so the `dossier.margin` field-mask catches them
 * (`dossier_margin`, `margin_percent`) — Sales/Ops receive them nulled.
 */
async function overview(client, id, reader = null) {
  const dossier = await repo.get(client, id);
  if (!dossier) throw new AppError("NOT_FOUND", "Operations file not found", 404);
  const [agg, head] = await Promise.all([repo.overview(client, id), repo.headerJoins(client, id)]);
  const billed = Number(agg.invoices.billed_ttc || 0);
  const plannedCost = Number(agg.costing.planned_cost || 0);
  const actualCost = Number(agg.actual.actual_cost || 0);
  const milestoneCounts = agg.milestones.reduce((acc, m) => { acc[m.status] = m.n; return acc; }, {});

  // Money breakdown. Revenue side is what was really billed: the LOCKED final
  // invoices less the credit notes posted since. The file's margin is that,
  // before our VAT, less every cost the file carries. A charge paid for the
  // client is on both sides at what the supplier was paid, VAT included, so an
  // amount passed on at cost adds nothing to it (KB §6.7).
  const serviceHt = Number(agg.invoices.billed_service_ht || 0);
  const disbursementBilled = Number(agg.invoices.billed_disbursement || 0);
  const vatTotal = Number(agg.invoices.billed_vat || 0);
  const revenueHt = round2(serviceHt + disbursementBilled);
  const dossierMargin = round2(revenueHt - actualCost);
  const money = {
    service_ht: serviceHt,
    disbursement_total: disbursementBilled,
    vat_total: vatTotal,
    revenue_ht: revenueHt,
    billed_ttc: billed,
    planned_service_cost: Number(agg.costing.planned_service_cost || 0),
    planned_disbursement: Number(agg.costing.planned_disbursement || 0),
    planned_cost: plannedCost,
    actual_cost: actualCost,
    dossier_margin: dossierMargin,
    // Null, not 0: a file nobody has billed yet has no margin rate.
    margin_percent: revenueHt > 0 ? round2((dossierMargin / revenueHt) * 100) : null,
    budget: reconcile(plannedCost, actualCost),
  };

  const cp = agg.people.costing;
  const ip = agg.people.invoice;
  const people = {
    // 12766: `costing_id` is what makes the People block's costing clickable.
    // `validated_by` is who actually validated, as distinct from `validator` —
    // the person it was addressed to. Showing only the latter meant a sheet
    // validated by someone standing in for the named validator read as though
    // the named one had done it.
    costing: cp ? {
      costing_id: cp.costing_id,
      doc_number: cp.doc_number,
      status: cp.status,
      validator: person(cp.validator_id, cp.validator_name),
      validated_by: person(cp.validated_by_id, cp.validated_by_name),
      validated_at: cp.validated_at || null,
      approver: person(cp.approver_id, cp.approver_name),
      approved_at: cp.approved_at || null,
    } : null,
    invoice: ip ? { doc_number: ip.doc_number, status: ip.status, issuer: person(ip.issuer_id, ip.issuer_name), validator: person(ip.validator_id, ip.validator_name), approver: person(ip.approver_id, ip.approver_name) } : null,
  };

  // Lifecycle readiness (drives the 360° prompt + the dossier.milestones_completed /
  // dossier.fully_collected signals). Derived from live state so the badge is robust
  // even if a signal was missed. Nothing left to do is what the closing asks.
  const milestonesComplete = head.milestone_total > 0 && head.milestone_left === 0;
  // Asked of the invoices posted, not of the net billed: a file credited in full
  // owes nothing either.
  const fullyCollected = agg.invoices.posted > 0 && Number(agg.outstanding.outstanding || 0) === 0;
  const readiness = {
    milestones_complete: milestonesComplete,
    fully_collected: fullyCollected,
    ready_to_complete: milestonesComplete && !isTerminal(dossier.status),
  };

  return {
    // The header the 360 renders itself from. It carries the DISPLAY fields as
    // well as the ids because the 360 is a page now: opened from a pasted link,
    // this response is the only thing the screen has to name the file with.
    dossier: {
      dossier_id: dossier.dossier_id, ref: dossier.ref, status: dossier.status,
      client_id: dossier.client_id, service_type_id: dossier.service_type_id,
      title: dossier.title || null,
      // Who is in charge of it, and whether they can still be told (15764).
      owner_ops_id: dossier.owner_ops_id || null,
      in_charge_name: head.in_charge_name || null,
      in_charge_active: dossier.owner_ops_id ? head.in_charge_active === true : null,
      incoterm: dossier.incoterm || null,
      bl_mawb: dossier.bl_mawb || null,
      vessel_flight: dossier.vessel_flight || null,
      pol: dossier.pol || null,
      pod: dossier.pod || null,
      place_receipt: dossier.place_receipt || null,
      place_delivery: dossier.place_delivery || null,
      // Its service asks where the goods leave from, and nobody has said (OPS-13).
      origin_missing: head.origin_missing === true,
      eta: dossier.eta || null,
      ata: dossier.ata || null,
      promised_delivery_date: dossier.promised_delivery_date || null,
      // What the client told us when accepting the quotation (E2E-37).
      cargo_ready_date: dossier.cargo_ready_date || null,
      pickup_contact_name: dossier.pickup_contact_name || null,
      pickup_contact_phone: dossier.pickup_contact_phone || null,
      delivery_contact_name: dossier.delivery_contact_name || null,
      delivery_contact_phone: dossier.delivery_contact_phone || null,
      created_at: dossier.created_at || null,
      client_name: head.client_name || null,
      service_key: head.service_key || null,
      service_name_en: head.service_name_en || null,
      service_name_fr: head.service_name_fr || null,
      // Equipment capture rides the header so the 360 can gate its Containers
      // tab without a second fetch: the tab exists only for service types that
      // carry boxes, and the box count feeds its badge.
      captures_containers: head.captures_containers === true,
      container_boxes: head.container_boxes || 0,
      // Demurrage, storage and detention are counted for this file (15871).
      extra_charges: hasExtraCharges(head),
      rate_provider_name: head.rate_provider_name || null,
      milestone_total: head.milestone_total || 0,
      milestone_done: head.milestone_done || 0,
      milestone_left: head.milestone_left || 0,
      current_milestone: head.current_milestone || null,
      // Its English name beside the French one (QA-3); the 360 picks by language.
      current_milestone_en: head.current_milestone_en || null,
    },
    readiness,
    // When, by whom and why the file was closed, and what was still open (15758).
    closing: dossier.closed_at
      ? { closed_at: dossier.closed_at, closed_by_name: dossier.closed_by_name || null, reason: dossier.closing_reason || null, with: dossier.closed_with || null }
      : null,
    // 12766: the live sheet's identity and money, so the 360 can render a real
    // Costing card and link to it. `planned_cost` is XAF-normalised at each
    // costing's own rate (see the repo) — it used to add currencies together.
    costing: {
      count: agg.costing.count,
      planned_cost: plannedCost,
      costing_id: cp ? cp.costing_id : null,
      doc_number: cp ? cp.doc_number : null,
      status: cp ? cp.status : null,
      currency: cp ? cp.currency : null,
      total_ht: cp ? Number(cp.total_ht || 0) : null,
      total_vat: cp ? Number(cp.total_vat || 0) : null,
      total_ttc: cp ? Number(cp.total_ttc || 0) : null,
    },
    costs: { actual_cost: actualCost, gl_entries: agg.actual.entries },
    // The count is of the invoices behind the figure beside it: a draft bills nothing (OPS-11).
    invoicing: { count: agg.invoices.posted, billed_ttc: billed, outstanding: Number(agg.outstanding.outstanding || 0) },
    receivables: agg.receivables,
    money,
    people,
    milestones: milestoneCounts,
    procurement: { po_count: agg.procurement.count, po_total: agg.procurement.total, unconverted: agg.procurement.unconverted },
    documents: {
      transit_orders: agg.transit.count,
      delivery_notes: agg.delivery.count,
      // True counts, so the 360's tab strip can publish them (the row lists
      // below are capped at 20 and cannot be counted).
      vault: agg.vault.count,
      // The proofs of the file's costs, which have their own tab (BIL-04).
      supporting: agg.supporting,
      invoices: agg.invoices.count,
    },
    queries: { count: agg.queries.count, open: agg.queries.open },
    // Only for somebody: a report has no reader to ask for, and gets the count alone.
    document_rows: { ...agg.documentRows, vault: reader ? await supporting.asSeenBy(client, agg.documentRows.vault, reader) : [] },
  };
}

const get = (client, id) => repo.get(client, id);
const list = (client, q) => repo.list(client, q);
/** One page plus the true match count, for the paged list endpoint. */
const listPaged = (client, q) => repo.listPaged(client, q);
/** The people a file can be given to. */
const inChargeCandidates = (client, q) => inCharge.candidates(client, q);
/** The file's vault documents, for screens that must show what is attached. `reader`: { user, reach }. */
const listDocuments = async (client, id, reader) => supporting.asSeenBy(client, await repo.vaultDocuments(client, id), reader);
module.exports = {
  create, update, answerFrom, originFromClient, transition, closingCheck, get, list, listPaged, overview, listDocuments, inChargeCandidates,
  // The creation wizard's lifecycle: open a draft, fill it in, promote it.
  // `create` stays for every caller that opens a file in one shot — the AI
  // path, the sales→operations handoff, imports.
  createDraft, saveDraft, promote, sweepDrafts,
  // Boundary-free insertion for a wider business transaction, followed by an
  // explicit post-commit initializer.
  insertForCreate, openForWin, initializeCreated,
  // Exported for the marks-lock test — the one guarantee that marks & numbers
  // cannot be set by hand on a containerised file.
  foldDetails,
};
