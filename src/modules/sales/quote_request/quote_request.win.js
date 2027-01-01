/**
 * A request is WON: one function for every way it happens
 * (doc/SALES_CRM_LEAN_REVAMP_GUIDE.md §3.4 "Acceptance", §5.2; owner decision D7).
 *
 * A quotation accepted on its link, in the portal or recorded by staff, and
 * Mark Won pressed by hand all end here, and do the same things in the same
 * order:
 *
 *   1. the request is WON (stage and settle date);
 *   2. a prospect becomes a client: Make Client from the row's own facts, as
 *      the DRAFT client_master starts as, and the row keeps going as a Client.
 *      A website client who gave no NIU, RCCM or phone is made all the same,
 *      and Finance is asked to complete them before the first invoice
 *      (E2E-15, owner 17/12/2026);
 *   3. the operations file opens from the request (its client, service type,
 *      route, cargo, containers and entity), in the charge of whoever priced
 *      it (OPS-5), WHATEVER the client typed
 *      (E2E-42), and the request points at it. What is left for Operations, a
 *      place to pin or a field to complete, goes in the file's own notice.
 *      A quotation priced on a file already open (an extra charge, a second
 *      offer) belongs to that file: the request takes it and none opens;
 *   4. the owner is told, and told only what happened: "asked Clarisse to
 *      complete NIU" is written from who was really asked (E2E-44).
 *
 * ── IDEMPOTENT, BECAUSE DELIVERY IS AT-LEAST-ONCE ───────────────────────────
 *
 * The acceptance path runs from the outbox (`quotation.accepted:win-request`),
 * which may deliver the same event twice, and twice at once. The request row is
 * locked FOR UPDATE before anything is read, so a second run waits for the
 * first, then finds the request WON with its file and does nothing. A run whose
 * file could not open (below) leaves `dossier_id` empty, so the next delivery
 * tries the file again and never wins the request twice.
 *
 * ── A WIN NEVER FAILS OVER ITS FOLLOW-ON WORK ───────────────────────────────
 *
 * The client said yes; that is a fact whatever else goes wrong. Making the
 * client and opening the file each run under a SAVEPOINT: a tenant rule the
 * row cannot meet (a client on hard block, two companies and nobody to say which
 * one the file belongs to) rolls back that step alone. The request is still won,
 * the owner is told exactly what to finish, and `openFile` below opens the file
 * once it is settled. Everything else (a dead connection, a bug) rolls the whole
 * win back and the outbox retries it.
 *
 * The notices are the other way round: they are written in the same transaction,
 * so a win and what was said about it stand or fall together, but nothing that
 * goes wrong in one, a bug included, may undo the win (`quietly`).
 *
 * Replaces `orchestration/handlers/opportunity-won-open-dossier.js`.
 */
"use strict";

const repo = require("./quote_request.repo");
const events = require("./quote_request.events");
const dossierSvc = require("../../operations/operations_file/operations_file.service");
const { incoterms, quotePorts } = require("@praxis/shared");
const { labelPair } = require("@praxis/shared/schemas/party-config");
const { emitEvent, audit } = require("../../../shared/events/emit");
const { atomically } = require("../../../shared/db/tx");
const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");

const ref = (id) => "quote_request:" + id;
const leads = () => require("../lead/lead.service");
const costings = () => require("../../costing/costing/costing.service");
const quotations = () => require("../../commercial/quotation/quotation.service");
const costingRequests = () => require("../../costing/costing_request/costing_request.service");

/** Nobody was asked: what a reminder that reached no one answers. */
const NOBODY = { told: [], names: [], finance: false };

/** True when the request carries file fields worth handing to the file. */
function hasDetails(v) {
  return Boolean(v) && typeof v === "object" && Object.keys(v).length > 0;
}

/** Run `fn` under a savepoint: a refusal rolls back this step and is returned, not thrown. */
async function step(client, name, fn) {
  await client.query(`SAVEPOINT ${name}`);
  try {
    const out = await fn();
    await client.query(`RELEASE SAVEPOINT ${name}`);
    return { ok: true, out };
  } catch (err) {
    await client.query(`ROLLBACK TO SAVEPOINT ${name}`);
    // Only a refusal (a 4xx the tenant's rules raised) is survivable; anything
    // else is a fault the outbox should see and retry.
    if (err instanceof AppError && err.status < 500) return { ok: false, err };
    throw err;
  }
}

/**
 * Run `fn` under a savepoint and let NOTHING in it reach the win: a failed
 * statement inside a transaction poisons every one after it, so catching the
 * error alone would still lose the win at its next query. Returns `fallback`
 * when it failed.
 */
async function quietly(client, name, what, fn, fallback = null) {
  await client.query(`SAVEPOINT ${name}`);
  try {
    const out = await fn();
    await client.query(`RELEASE SAVEPOINT ${name}`);
    return out;
  } catch (err) {
    await client.query(`ROLLBACK TO SAVEPOINT ${name}`);
    logger.warn({ err }, `[quote-request] ${what}; the win stands`);
    return fallback;
  }
}

/** The ICC codes only: "Not sure" and "none" are not terms a file can carry. */
const fileIncoterm = (term) => {
  const t = term ? String(term).toUpperCase() : null;
  return t && t !== incoterms.NOT_SURE && t !== incoterms.NOT_APPLICABLE ? t : null;
};

/** What the file is called: the deal's own title, else the company and the service. */
const fileTitle = (q, companyName) =>
  q.title || [companyName, q.service_category].filter(Boolean).join(" · ") || q.public_ref || "Won request";

/** The commodity, in one line: the first line of the cargo description, cut at a word. */
const COMMODITY_MAX = 120;
function commodityOf(description) {
  const first = String(description || "").split(/\r?\n/).map((l) => l.trim()).find(Boolean) || "";
  if (first.length <= COMMODITY_MAX) return first;
  const cut = first.slice(0, COMMODITY_MAX);
  const at = cut.lastIndexOf(" ");
  return (at > 40 ? cut.slice(0, at) : cut).trim();
}

/**
 * The route and cargo the file opens with: everything the request already
 * knows, so nothing is typed twice (§0, "turn a yes into work"). Only what the
 * request holds; a field it does not hold stays off the file.
 */
function routeOf(q) {
  const data = {};
  const term = fileIncoterm(q.incoterm);
  if (term) data.incoterm = term;
  if (q.origin_location) data.pol = q.origin_location;
  if (q.destination_location) data.pod = q.destination_location;
  // The places the request is linked to travel with their text: a file whose
  // departure read the website's town while its link pointed at the airport
  // picked later said two things at once (E2E-36). `alignPlaces` then makes
  // the text the linked place's name.
  if (q.origin_place_id) data.pol_place_id = q.origin_place_id;
  if (q.destination_place_id) data.pod_place_id = q.destination_place_id;
  // Nobody knew where the goods leave from, and the client said it as they accepted (OPS-13).
  const said = q.shipment_start || {};
  if (!data.pol && !data.pol_place_id && said.origin_port) {
    data.pol = said.origin_port;
    if (said.origin_place_id) data.pol_place_id = said.origin_place_id;
  }
  if (q.collection_location) data.place_receipt = q.collection_location;
  if (q.delivery_location) data.place_delivery = q.delivery_location;
  if (q.estimated_weight !== null && q.estimated_weight !== undefined) {
    data.gross_weight = Number(q.estimated_weight);
    data.weight_unit = "KG";
  }
  if (q.package_count !== null && q.package_count !== undefined) data.package_count = Number(q.package_count);
  if (q.volume_cbm !== null && q.volume_cbm !== undefined) data.volume_cbm = Number(q.volume_cbm);
  if (q.cargo_description) {
    data.commodity_desc = q.cargo_description;
    // Its first line is the file's commodity, so it is typed once (E2E-17, OPS-4).
    const commodity = commodityOf(q.cargo_description);
    if (commodity) data.commodity = commodity;
  }
  return data;
}

const within = (text, part) => text.toLowerCase().includes(part.toLowerCase());

/**
 * The two ends of the journey, in the boxes the service's form asks them in. A
 * corridor asks its end as the final destination and an inland transport asks
 * two addresses: read by column, N'Djamena was filed as the port of entry.
 *
 * `nameOf` holds the names of the places the ends are linked to, since only a
 * port keeps its link on the file. A box Sales answered keeps their answer
 * (`answers`, by the form's keys). A town and the address the client gave in it
 * are one place, whoever named the town.
 */
function atTheirEnds(route, form, { answers = {}, nameOf = new Map() } = {}) {
  const out = { ...route };
  for (const [role, column] of [["ORIGIN", "pol"], ["DESTINATION", "pod"]]) {
    const box = form.find((f) => f.facet_role === role && f.is_active !== false);
    if (!box || !box.column_name || box.column_name === column) continue;
    const answer = String((answers || {})[box.key] ?? "").trim();
    const town = answer || String(nameOf.get(String(out[`${column}_place_id`])) || out[column] || "").trim();
    delete out[column];
    delete out[`${column}_place_id`];
    const address = String(out[box.column_name] || "").trim();
    // Answered, and no address to add to it: the answer opens the file by itself.
    if (!town || (answer && !address)) continue;
    if (within(town, address)) out[box.column_name] = town;
    else out[box.column_name] = within(address, town) ? address : `${town}, ${address}`;
  }
  return out;
}

/**
 * `routeOf`, as the service of this request asks it: what the file opens with,
 * what Request Costing's form shows, and what a paper made before the file says.
 * On a sea or air request the two ends are its ports, and the columns say so. On
 * any other they are where the goods start and where they end.
 */
async function routeFor(client, q) {
  const route = routeOf(q);
  if (!q.service_type_id) return route;
  const mode = q.service_mode === undefined ? (await repo.serviceTypeById(client, q.service_type_id))?.transport_mode : q.service_mode;
  if (quotePorts.kindOfCard(mode)) return route;
  const { activeFieldSet, fieldsOf } = require("../../operations/shipment_details/shipment_details.repo");
  const fieldSet = await activeFieldSet(client, q.service_type_id);
  if (!fieldSet) return route;
  return atTheirEnds(route, await fieldsOf(client, fieldSet.service_type_field_set_id), {
    answers: q.file_details,
    nameOf: await placeNames(client, [route.pol_place_id, route.pod_place_id]),
  });
}

/** The names of these places, by their id. */
async function placeNames(client, placeIds) {
  const ids = placeIds.filter(Boolean);
  if (!ids.length) return new Map();
  const { rows } = await client.query("SELECT geo_place_id, name FROM geo_place WHERE geo_place_id = ANY($1::uuid[])", [ids]);
  return new Map(rows.map((r) => [String(r.geo_place_id), r.name]));
}

/**
 * Who the file starts with (OPS-5): the officer who had its costing to price,
 * else whoever prepared a costing made without that ask, unless it was the
 * salesperson. Only somebody who can be put in charge of a file, and nobody at
 * all rather than a guess: Operations then name one, as before.
 */
async function firstInCharge(client, request) {
  const inCharge = require("../../operations/operations_file/operations_file.in_charge");
  const officer = await costingRequests().officerFor(client, request.quote_request_id);
  const costing = officer ? null : await costings().preparerForRequest(client, request.quote_request_id);
  const userId = officer || (costing && costing !== request.owner_user_id ? costing : null);
  if (!userId || !(await inCharge.canBe(client, userId))) return null;
  await inCharge.assertCanBe(client, userId);
  return userId;
}

/**
 * The file's departure and arrival TEXT made the name of the place each is
 * linked to (E2E-36). Whatever linked it (the request's own pick, or the
 * airport Sales chose on Request Costing, which the file fields carry), the
 * file then reads the place it points at. Text with no link is left as typed.
 */
async function alignPlaces(client, dossier) {
  if (!dossier || (!dossier.pol_place_id && !dossier.pod_place_id)) return dossier;
  const nameOf = await placeNames(client, [dossier.pol_place_id, dossier.pod_place_id]);
  const patch = {};
  const pol = dossier.pol_place_id ? nameOf.get(String(dossier.pol_place_id)) : null;
  const pod = dossier.pod_place_id ? nameOf.get(String(dossier.pod_place_id)) : null;
  if (pol && pol !== dossier.pol) patch.pol = pol;
  if (pod && pod !== dossier.pod) patch.pod = pod;
  if (!Object.keys(patch).length) return dossier;
  const fileRepo = require("../../operations/operations_file/operations_file.repo");
  const updated = await fileRepo.update(client, dossier.dossier_id, patch);
  return updated || { ...dossier, ...patch };
}

/** "A", "A and B", "A, B and C": how a sentence lists things. */
const listed = (items) =>
  items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;

/** The people asked, by name: three at most, the rest counted. */
const peopleListed = (names) => listed(names.length > 3 ? [...names.slice(0, 2), `${names.length - 2} others`] : names);

/**
 * What the owner reads about the draft client: who was asked to complete it, by
 * name, or that nobody could be, which makes it theirs to pass on. It never says
 * Finance was asked when it was not (E2E-44).
 */
function draftSentence(stillRequired, asked) {
  if (!stillRequired.length) return null;
  const missing = listed(stillRequired);
  return asked.finance && asked.names.length
    ? `The client was created as a draft. ${peopleListed(asked.names)} ${asked.names.length > 1 ? "were" : "was"} asked to complete ${missing} before the first invoice.`
    : `The client was created as a draft. Nobody in Finance could be asked, so please have ${missing} completed before the first invoice.`;
}

/** The same for the email, `[English, French]`. */
function draftPair(stillRequired, asked) {
  const said = draftSentence(stillRequired, asked);
  if (!said) return null;
  const missing = stillRequired.map((f) => labelPair(f)[1]).join(", ");
  return [said, asked.finance && asked.names.length
    ? `La fiche client est un brouillon. Les Finances doivent la compléter avant la première facture\u00a0: ${missing}.`
    : `La fiche client est un brouillon. Personne aux Finances n'a pu être prévenu. À faire compléter avant la première facture\u00a0: ${missing}.`];
}

/** Tell the owner what the win did and what is left for them. */
async function tellOwner(client, { userId, request, lead, dossier, onFile, clientError, dossierError, draftNote }) {
  if (!userId) {
    logger.warn({ quoteRequestId: request.quote_request_id }, "[quote-request] won, and nobody owns it: no owner on the request or the company, and no CEO account");
    return;
  }
  const company = (lead && lead.company_name) || request.requester_company || "A client";
  const left = [
    clientError ? `Create the client by hand: ${clientError.message}` : null,
    dossierError ? `The operations file is not open yet: ${dossierError.message}` : null,
  ].filter(Boolean).map((t) => (/[.!?]$/.test(t) ? t : `${t}.`));
  // The same, as the email lists it. A refusal's own words are English only, so
  // the French line says what to do and the bell keeps the reason.
  const items = [
    clientError ? [left[0], "Créez la fiche client à la main\u00a0: elle n'a pas pu être créée automatiquement."] : null,
    dossierError ? [left[left.length - 1], "Le dossier d'opérations n'est pas encore ouvert."] : null,
    dossierError ? ["Press Open File on the request when this is settled.", "Ouvrez-le depuis la demande quand le point ci-dessus est réglé."] : null,
    draftNote,
  ].filter(Boolean);
  const said = [
    ...left,
    dossierError ? "Press Open File on the request when this is settled." : null,
    dossier ? `Operations file ${dossier.ref || ""} is open.`.replace("  ", " ") : null,
    onFile ? `It is on operations file ${onFile.ref || ""}, which was already open.`.replace(" ,", ",") : null,
    draftNote && draftNote[0],
  ].filter(Boolean);
  const { notify } = require("../../notification/notification.service");
  await notify(client, {
    userId,
    eventTypeKey: events.WON,
    title: `${company}: request won`,
    body: said.join(" ") || "Request won.",
    about: {
      client: company === "A client" ? null : company, file: (dossier && dossier.ref) || (onFile && onFile.ref) || null,
      variant: items.length ? "left" : null, items,
    },
    entityRef: ref(request.quote_request_id),
    priority: left.length ? "HIGH" : "NORMAL",
    url: `/sales/leads/${request.lead_id}?request=${request.quote_request_id}`,
    confirmCommitted: true,
  });
}

/**
 * Win a request.
 *
 *   via         MANUAL (Mark Won) or QUOTATION (an acceptance; `quotationId` says which)
 *   entityId    the corporate entity for the file, when the tenant has several
 *               and neither the request nor its company names one
 *
 * Mark Won is refused on a request already lost; an acceptance is not (the
 * client came back and said yes, which is the fact that counts).
 */
async function win(client, { id, via = "MANUAL", quotationId = null, entityId = null, actor = {} }) {
  let created = null;
  const result = await atomically(client, async () => {
    let draft = null;
    let fileLeft = null;
    const { rows } = await client.query("SELECT * FROM quote_request WHERE quote_request_id = $1 FOR UPDATE", [id]);
    const before = rows[0];
    if (!before) throw new AppError("NOT_FOUND", "Quote request not found", 404);
    if (before.stage === "WON" && before.dossier_id) {
      // Marked won by hand before the client answered: the file is open, and
      // the quotation accepted since is its quotation.
      await step(client, "win_attach_quotation", () =>
        quotations().attachToFile(client, { quoteRequestId: id, dossierId: before.dossier_id }));
      return { request: before, dossier_id: before.dossier_id, already: true };
    }
    if (before.stage === "LOST" && via === "MANUAL") {
      throw new AppError("REQUEST_SETTLED", "This request is already lost", 409);
    }
    const firstWin = before.stage !== "WON";

    // 1. Won.
    let request = before;
    if (firstWin) {
      request = await repo.update(client, id, {
        stage: "WON",
        settled_at: new Date().toISOString(),
        lost_reason_code: null,
        lost_reason: null,
      });
    }

    // 2. A prospect becomes a client.
    const { rows: leadRows } = await client.query("SELECT * FROM lead WHERE lead_id = $1", [request.lead_id]);
    let lead = leadRows[0] || null;
    let clientError = null;
    if (lead && !lead.client_id) {
      const made = await step(client, "win_make_client", () =>
        leads().makeClient(client, { id: lead.lead_id, actor, strict: false }));
      if (made.ok) {
        lead = { ...lead, client_id: made.out.client_id };
        request = await repo.get(client, id);
        // E2E-15 (owner, 17/12/2026): a website client who gave no NIU, RCCM
        // or phone is still a client, as a DRAFT; Finance completes it.
        if (made.out.still_required && made.out.still_required.length) {
          draft = { clientId: made.out.client_id, clientName: lead.company_name || request.requester_company || null, stillRequired: made.out.still_required };
        }
      } else {
        clientError = made.err;
      }
    }
    const clientId = request.client_id || (lead && lead.client_id) || null;

    // 3. The operations file: the one the quotation was priced on, else a new one.
    let dossierError = null;
    const onFile = await quotations().fileOf(client, { quoteRequestId: id, quotationId });
    const fileEntity = entityId || request.entity_id || (lead && lead.entity_id) || (await repo.defaultEntityId(client));
    if (onFile) {
      request = await repo.update(client, id, { dossier_id: onFile.dossier_id });
      await step(client, "win_attach_quotation", () =>
        quotations().attachToFile(client, { quoteRequestId: id, dossierId: onFile.dossier_id }));
    } else if (!fileEntity) {
      dossierError = new AppError("ENTITY_REQUIRED", "Say which corporate entity the file belongs to.", 422);
    } else {
      const inChargeId = await quietly(client, "win_in_charge", "nobody was put in charge of the file", () => firstInCharge(client, request));
      const route = await quietly(client, "win_two_ends", "the two ends stay where the request holds them", () => routeFor(client, request), routeOf(request));
      const opened = await step(client, "win_open_file", () =>
        dossierSvc.openForWin(client, {
          data: {
            entity_id: fileEntity,
            client_id: clientId,
            service_type_id: request.service_type_id || null,
            title: fileTitle(request, lead && lead.company_name),
            owner_sales_id: request.owner_user_id || null,
            ...(inChargeId ? { owner_ops_id: inChargeId } : {}),
            ...route,
            // ENG-04: the file fields Sales filled in when costing was
            // requested open the file with them, so nothing is typed twice.
            ...(hasDetails(request.file_details) ? { details: request.file_details } : {}),
          },
          // What the request says for a question only some forms ask.
          ifAsked: request.warehouse_location ? { warehouse_location: request.warehouse_location } : {},
          // E2E-46: the boxes the client asked for are the boxes on the file.
          containers: request.containers,
          actor,
        }));
      if (opened.ok) {
        created = opened.out.dossier;
        fileLeft = opened.out.left;
        if (fileLeft.dropped.length) {
          logger.warn({ quoteRequestId: id, dossierId: created.dossier_id, fields: fileLeft.dropped.map((f) => f.key) },
            "[quote-request] file details the service's form no longer takes were left off the file");
        }
        request = await repo.update(client, id, { dossier_id: created.dossier_id });
        // E2E-36: the departure and arrival read the places they link to.
        // A failure keeps the file as opened, under its own savepoint.
        const aligned = await step(client, "win_align_places", () => alignPlaces(client, created));
        if (aligned.ok && aligned.out) created = aligned.out;
        // E2E-37: the client's shipment answers, if they gave them first.
        if (request.shipment_start) {
          await step(client, "win_shipment_start", () =>
            require("./quote_request.shipment-start").applyToFile(client, { dossierId: created.dossier_id, answers: request.shipment_start, actor }));
        }
        // ENG-04: the costing Operations priced for the request becomes the
        // file's costing. A refusal leaves it on the request, never the win.
        await step(client, "win_attach_costing", () =>
          costings().attachToFile(client, { quoteRequestId: id, dossierId: created.dossier_id }));
        // And the quotation it accepted is the file's quotation: the invoice is
        // made from it, and checked against it.
        await step(client, "win_attach_quotation", () =>
          quotations().attachToFile(client, { quoteRequestId: id, dossierId: created.dossier_id }));
      } else {
        dossierError = opened.err;
      }
    }

    // A costing request still on Operations' desk is moot once the deal is won.
    await step(client, "win_settle_costing_request", () =>
      costingRequests().settleForRequest(client, { quoteRequestId: id, actor }));

    // 4. Recorded and said. A win tried again that still opens no file changed
    // nothing, so it leaves no second "won" in the trail and repeats no notice.
    if (firstWin || created || onFile) {
      await emitEvent(client, {
        eventTypeKey: events.WON, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id || null,
        payload: {
          via, quotation_id: quotationId, lead_id: request.lead_id, client_id: clientId,
          dossier_id: request.dossier_id || null, first_win: firstWin,
          client_pending: clientError ? clientError.code : null, file_pending: dossierError ? dossierError.code : null,
        },
      });
      await audit(client, {
        actorUserId: actor.user_id || null, action: events.WON, moduleKey: events.MODULE, entityRef: ref(id),
        before: { stage: before.stage, dossier_id: before.dossier_id },
        after: {
          stage: "WON", dossier_id: request.dossier_id || null, client_id: clientId, via, quotation_id: quotationId,
          ...(fileLeft ? { left_for_operations: fileLeft } : {}),
        },
      });
      // Finance first, so the owner reads who was really asked.
      const ownerId = request.owner_user_id || (lead && lead.owner_user_id)
        || (await quietly(client, "win_find_owner", "nobody could be found to tell", () => require("../lead/lead.repo").firstCeo(client)));
      const asked = draft
        ? await quietly(client, "win_ask_finance", "Finance was not asked to complete the client", () =>
          require("../../master/party-lifecycle.service").remindToCompleteDraft(client, {
            ...draft, fileRef: created ? created.ref || null : null, fallbackUserIds: [ownerId],
          }), NOBODY)
        : NOBODY;
      await quietly(client, "win_tell_owner", "the owner was not told", () =>
        tellOwner(client, {
          userId: ownerId, request, lead, dossier: created, onFile, clientError, dossierError,
          draftNote: draftPair(draft ? draft.stillRequired : [], asked || NOBODY),
        }));
    }
    return {
      request,
      dossier_id: request.dossier_id || null,
      client_id: clientId,
      client_pending: clientError ? { code: clientError.code, message: clientError.message } : null,
      client_still_required: draft ? draft.stillRequired : [],
      file_pending: dossierError ? { code: dossierError.code, message: dossierError.message } : null,
      // What Operations still have to do on the file: places to pin, fields to
      // complete, and anything the form no longer takes.
      file_left: fileLeft,
      dossier_ref: (created || onFile || {}).ref || null,
      already: false,
    };
  });

  // The file's milestones and places, only once the file and its link have
  // committed: these own their transactions and may wait on a geocoder.
  if (created) {
    try {
      await dossierSvc.initializeCreated(client, { dossier: created, actor });
    } catch (err) {
      logger.warn({ err, dossierId: created.dossier_id }, "[quote-request] file opened by a win, but its milestones could not be set up yet");
    }
  }
  return result;
}

/**
 * Open File, on a request already WON that has none (E2E-42): the win again, for
 * the step that was refused. The person has settled what stopped it (the client
 * off its block, or `entityId` when the tenant trades through several companies);
 * a refusal that still stands is theirs to read, so here it is thrown, not kept
 * for a notice.
 */
async function openFile(client, { id, entityId = null, actor = {} }) {
  const request = await repo.get(client, id);
  if (!request) throw new AppError("NOT_FOUND", "Quote request not found", 404);
  if (request.stage !== "WON") {
    throw new AppError("REQUEST_NOT_WON", "Only a won request has an operations file. Mark it won first.", 409, { stage: request.stage });
  }
  const out = await win(client, { id, via: "MANUAL", entityId, actor });
  if (out.file_pending) {
    throw new AppError(out.file_pending.code, out.file_pending.message, out.file_pending.code === "COMPLIANCE_BLOCKED" ? 409 : 422);
  }
  return out;
}

module.exports = { win, openFile, routeOf, routeFor, commodityOf, fileTitle, fileIncoterm, alignPlaces, draftSentence };
