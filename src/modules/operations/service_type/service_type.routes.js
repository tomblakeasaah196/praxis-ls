/**
 * Service taxonomy (MOD-79 "Master Data: Service Types", USR-02; the Website
 * tab is MOD-80 Website, see service_type.events.js). Feature-gated on `operations`.
 *
 * Hand-rolled rather than makeRouter() so DELETE maps to the service's archive
 * (deactivate) rather than the kit's soft-delete: `dossier.service_type_id` is a
 * plain FK, so a real delete would either fail the constraint or strip the
 * classification off historical dossiers.
 */
"use strict";
const express = require("express");
const { asyncHandler, AppError } = require("../../../utils/errors");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission } = require("../../../middleware/rbac");
const { pickList } = require("../../../middleware/pick-list");
const controller = require("./service_type.controller");
const service = require("./service_type.service");
const validator = require("./service_type.validator");
const dossier360 = require("./service_type_360.service");
// The Commercial tab's eleven paged money blocks and its KPI strip. Separate
// from the /360 payload on purpose — see service_type_commercial.repo.js.
const commercial = require("./service_type_commercial.service");
const { sendPaged } = require("../../../shared/http/paged");
const { UUID_RE } = require("../../../shared/http/validate");
const { MODULE, WEBSITE } = require("./service_type.events");
// The shipment/service-detail form lives on the service type, so its routes
// hang off this router rather than claiming a second basePath — `/service-types
// /:id/field-sets` reads as what it is, and the module loader mounts one router
// per basePath. Same arrangement as `/:id/dictionary/:itemId` below.
const fieldService = require("../service_type_field/service_type_field.service");
// Bound to `validateX` names rather than `fieldValidator.x`: this router already
// has a `validator`, and scripts/check-write-route-validators.js recognises a
// validator in a handler chain by that naming (it is the same shape
// preference.routes.js uses). A validator the guard cannot see is a validator
// the next person will assume is missing.
const {
  createVersion: validateCreateVersion,
  createField: validateCreateField,
  updateField: validateUpdateField,
  containers: validateContainerCapture,
  publish: validatePublishBody,
} = require("../service_type_field/service_type_field.validator");
const details = require("../shipment_details/shipment_details.service");

const router = express.Router();
router.use(authMiddleware);

// The dictionary form, the Control Tower filter and the file forms pick a
// service from this list; see middleware/pick-list.js. The 360 and the
// template, field and pricing reads below are MOD-79.
router.get("/", pickList("service-types"), controller.list);
router.post("/", requirePermission(MODULE, "create"), validator.create, controller.create);
router.get("/:id", requirePermission(MODULE, "view"), controller.get);
// The 360° rollup: dossiers/templates/dictionary/margin sims/money — money keys
// arrive nulled for callers without finance visibility (MOD-09 read), same rule
// the party masters use. Gated MOD-79 view like the base record.
router.get(
  "/:id/360",
  requirePermission(MODULE, "view"),
  asyncHandler(async (req, res) => {
    const canSee = await dossier360.canSeeFinancials(req);
    const data = await req.tenantDb((c) => dossier360.dossier(c, req.params.id, { canSeeFinancials: canSee }));
    res.json({ data });
  }),
);
/* ── Commercial tab (ST-360) ──────────────────────────────────────────────
 *
 * Two routes, not twelve. The first answers "what is on this tab" — which of
 * the eleven money blocks this caller may open, the per-currency subtotal
 * under each and the KPI strip. The second returns ONE page of ONE block.
 *
 * Nothing here rides the /360 payload: a service type sold for three years has
 * thousands of invoices and costings, and shipping the first 25 of each to
 * every caller who opens any tab is work done for a page most of them never
 * look at. The tab fetches its summary when it opens and a block's rows when
 * the sub-tab holding it opens.
 *
 * Gated MOD-79 `view` at the door, like every other route on this router —
 * that is the grant to READ A SERVICE TYPE. Which money a caller then sees is
 * a second question with eleven answers, resolved by `commercial.access` from
 * the module that owns each block. The route refuses a block the caller may
 * not read rather than returning an empty page, so "nothing here" and "not for
 * you" stay distinguishable.
 */
router.get(
  "/:id/commercial",
  requirePermission(MODULE, "view"),
  asyncHandler(async (req, res) => {
    const access = await commercial.access(req);
    const data = await req.tenantDb((c) => commercial.overview(c, req.params.id, access));
    if (!data) throw new AppError("NOT_FOUND", "Service type not found", 404);
    res.json({ data });
  }),
);
router.get(
  "/:id/commercial/:block",
  requirePermission(MODULE, "view"),
  validator.commercialBlock,
  asyncHandler(async (req, res) => {
    const { block } = req.params;
    const { allowed } = await commercial.access(req);
    if (!allowed[block]) {
      const gate = commercial.BLOCK_GATE[block];
      throw new AppError(
        "PERMISSION_DENIED",
        `No permission to read ${gate ? gate.name : block} on this service type`,
        403,
      );
    }
    const data = await req.tenantDb((c) => commercial.blockPage(c, req.params.id, block, req.query));
    if (!data) throw new AppError("NOT_FOUND", "Service type not found", 404);
    sendPaged(res, data);
  }),
);

/**
 * The tier matrix (ST-360 → Dictionary). PUT is an upsert: setting a tier on a
 * line that is not yet scoped to this service ADDS it, which is what "add a
 * line at Basic" means from the UI's point of view — one verb, not a create and
 * an update the caller has to choose between.
 *
 * Declared before "/:id" is irrelevant here (the path is longer and more
 * specific), but it is gated `edit` rather than `view`: which lines a service
 * pulls, and at which bundle, changes what every future costing of that type
 * loads.
 */
router.put(
  "/:id/dictionary/:itemId",
  requirePermission(MODULE, "edit"),
  validator.dictionaryTier,
  asyncHandler(async (req, res) => {
    const data = await req.tenantDb((c) => service.setDictionaryTier(c, {
      id: req.params.id,
      dictionaryItemId: req.params.itemId,
      tier: req.body.tier,
      actor: req.user || {},
    }));
    res.json({ data });
  }),
);
router.delete(
  "/:id/dictionary/:itemId",
  requirePermission(MODULE, "edit"),
  asyncHandler(async (req, res) => {
    const data = await req.tenantDb((c) => service.removeDictionaryTier(c, {
      id: req.params.id,
      dictionaryItemId: req.params.itemId,
      actor: req.user || {},
    }));
    res.json({ data });
  }),
);

/* ── Shipment/service detail form (SSDC config) ────────────────────────────── */

/**
 * The form this service type asks for, in every version. Declared before
 * "/:id" purely for readability — Express matches on the longer, more specific
 * pattern regardless.
 *
 * Gated `view`: knowing which fields a service captures is part of reading the
 * service type. Every WRITE below is `edit`, because changing the form changes
 * what every future file of this type records and what every document prints.
 */
router.get(
  "/:id/field-sets",
  requirePermission(MODULE, "view"),
  asyncHandler(async (req, res) => {
    res.json({ data: await req.tenantDb((c) => fieldService.list(c, req.params.id)) });
  }),
);
router.get(
  "/:id/field-sets/:setId",
  requirePermission(MODULE, "view"),
  asyncHandler(async (req, res) => {
    res.json({ data: await req.tenantDb((c) => fieldService.get(c, req.params.id, req.params.setId)) });
  }),
);
/**
 * The blank form for a file of this service type — definitions, no values. This
 * is the endpoint the operations-file screen calls the moment a service type is
 * picked, which is the behaviour this whole feature exists for: choose the
 * service, and the fields to fill appear.
 *
 * `?dossier_id=` is the file being edited: it is asked what it was opened with,
 * not what the service has started asking since (see `details.formFor`).
 */
router.get(
  "/:id/detail-form",
  requirePermission(MODULE, "view"),
  asyncHandler(async (req, res) => {
    const dossierId = UUID_RE.test(String(req.query.dossier_id || "")) ? req.query.dossier_id : null;
    res.json({ data: await req.tenantDb((c) => details.formFor(c, req.params.id, { lang: req.query.lang, dossierId })) });
  }),
);
/** Start a new draft version — by default a clone of the live one, which is
 *  what "edit the form" means (a published version is never mutated). */
router.post(
  "/:id/field-sets",
  requirePermission(MODULE, "edit"),
  validateCreateVersion,
  asyncHandler(async (req, res) => {
    const data = await req.tenantDb((c) => fieldService.createVersion(c, {
      serviceTypeId: req.params.id, from: req.body.from, name: req.body.name, actor: req.user || {},
    }));
    res.status(201).json({ data });
  }),
);
/** Publish a draft: every NEW file of this type is created against it. Files
 *  already open keep the version they were created under. */
router.post(
  "/:id/field-sets/:setId/publish",
  requirePermission(MODULE, "edit"),
  validatePublishBody,
  asyncHandler(async (req, res) => {
    const data = await req.tenantDb((c) => fieldService.publish(c, {
      serviceTypeId: req.params.id, fieldSetId: req.params.setId, actor: req.user || {},
    }));
    res.json({ data });
  }),
);
router.post(
  "/:id/field-sets/:setId/fields",
  requirePermission(MODULE, "edit"),
  validateCreateField,
  asyncHandler(async (req, res) => {
    const data = await req.tenantDb((c) => fieldService.addField(c, {
      serviceTypeId: req.params.id, fieldSetId: req.params.setId, data: req.body, actor: req.user || {},
    }));
    res.status(201).json({ data });
  }),
);
router.patch(
  "/:id/field-sets/:setId/fields/:fieldId",
  requirePermission(MODULE, "edit"),
  validateUpdateField,
  asyncHandler(async (req, res) => {
    const data = await req.tenantDb((c) => fieldService.updateField(c, {
      serviceTypeId: req.params.id, fieldSetId: req.params.setId, fieldId: req.params.fieldId,
      patch: req.body, actor: req.user || {},
    }));
    res.json({ data });
  }),
);
/** Removes a tenant's own field; DEACTIVATES one we shipped (Q9 governance —
 *  see the service header). Values already captured are never destroyed. */
router.delete(
  "/:id/field-sets/:setId/fields/:fieldId",
  requirePermission(MODULE, "edit"),
  asyncHandler(async (req, res) => {
    const data = await req.tenantDb((c) => fieldService.removeField(c, {
      serviceTypeId: req.params.id, fieldSetId: req.params.setId, fieldId: req.params.fieldId, actor: req.user || {},
    }));
    res.json({ data });
  }),
);
/** Equipment capture: whether files of this type carry containers at all, and
 *  whether they are counted by type or identified box by box. */
router.put(
  "/:id/containers",
  requirePermission(MODULE, "edit"),
  validateContainerCapture,
  asyncHandler(async (req, res) => {
    const data = await req.tenantDb((c) => fieldService.configureContainers(c, {
      serviceTypeId: req.params.id,
      capturesContainers: req.body.captures_containers,
      detailMode: req.body.container_detail_mode,
      actor: req.user || {},
    }));
    res.json({ data });
  }),
);

/* ── Service-type web profile (PR1 — guide §4.5) ────────────────────────── */
//
// The "Website" tab on the service-type dossier. Mounted on THIS router
// because (a) it is the website's permission (MOD-80, WEBSITE), (b) the URL shape
// `/service-types/:id/web…` reads as what it is, and (c) the module
// loader mounts one router per basePath — the same arrangement
// `service_type_field` uses ("the form lives on the service type, so its
// routes hang off this router"). The PUBLIC surface (`/public/services`)
// is auto-mounted as its own module via the loader.
//
// Validators are bound to `validateX` names so the write-route guard
// (scripts/check-write-route-validators.js) sees them. The service
// lives in `service_type_web/service_type_web.service.js`; the public
// read queries it shares with the admin side live in
// `service_type_web/service_type_web.repo.js`.
const webService = require("../service_type_web/service_type_web.service");
const {
  upsertProfile: validateUpsertProfile,
  replaceFaq: validateReplaceFaq,
  replaceRelated: validateReplaceRelated,
  replaceMedia: validateReplaceMedia,
  validateNoBody: validateWebAction,
  createGroup: validateCreateGroup,
  updateGroup: validateUpdateGroup,
  replaceMembers: validateReplaceMembers,
  replaceRouting: validateReplaceRouting,
} = require("../service_type_web/service_type_web.validator");
// The assistant's request shape travels with the generator rather than with the
// column validators — see the note above `validateAiCopy`.
const {
  validateAiCopy,
} = require("../service_type_web/service_type_web.ai_copy");

// ── Pillars (12755) ───────────────────────────────────────────────────────
// The marketing grouping the public services page renders as named sections.
//
// Registered BEFORE `/:id/web` deliberately. Express matches in order, and
// while `/web/groups` cannot actually collide with `/:id/web` (the second
// segment is a literal "web" there and "groups" here), keeping the literal
// path first means a future `/:id/...` route cannot start swallowing these by
// accident. Same MOD-80 permission as the rest of the web tab: whoever governs
// a service type's public face governs how it is grouped.
router.get(
  "/web/groups",
  requirePermission(WEBSITE, "view"),
  asyncHandler(async (req, res) => {
    const data = await req.tenantDb((c) => webService.listGroups(c));
    res.json({ data });
  }),
);
router.post(
  "/web/groups",
  requirePermission(WEBSITE, "edit"),
  validateCreateGroup,
  asyncHandler(async (req, res) => {
    const data = await req.tenantDb((c) => webService.createGroup(c, {
      patch: req.body, actor: req.user || {},
    }));
    res.status(201).json({ data });
  }),
);
router.patch(
  "/web/groups/:groupId",
  requirePermission(WEBSITE, "edit"),
  validateUpdateGroup,
  asyncHandler(async (req, res) => {
    const data = await req.tenantDb((c) => webService.updateGroup(c, {
      groupId: req.params.groupId, patch: req.body, actor: req.user || {},
    }));
    res.json({ data });
  }),
);
// Deleting a pillar releases its services to the unnamed group rather than
// deleting them (ON DELETE SET NULL). The response says how many moved, so the
// operator learns it here instead of on the live page.
router.delete(
  "/web/groups/:groupId",
  requirePermission(WEBSITE, "edit"),
  validateWebAction,
  asyncHandler(async (req, res) => {
    const data = await req.tenantDb((c) => webService.deleteGroup(c, {
      groupId: req.params.groupId, actor: req.user || {},
    }));
    res.json({ data });
  }),
);

// ── Quote routing, generic (14640) ────────────────────────────────────────
// The twelve (direction, span) cells every website service falls back to.
// Literal path, registered before `/:id/web` for the reason given above.
router.get(
  "/web/routing",
  requirePermission(WEBSITE, "view"),
  asyncHandler(async (req, res) => {
    const data = await req.tenantDb((c) => webService.genericRules(c));
    res.json({ data });
  }),
);
router.put(
  "/web/routing",
  requirePermission(WEBSITE, "edit"),
  validateReplaceRouting,
  asyncHandler(async (req, res) => {
    const data = await req.tenantDb((c) => webService.replaceRules(c, {
      serviceTypeId: null, rows: req.body.rows, actor: req.user || {},
    }));
    res.json({ data });
  }),
);

// GET — always 200 for an existing service type, `profile: null` before
// creation. The tab never branches on a 404 (guide §3.1, §4.5 GET row).
router.get(
  "/:id/web",
  requirePermission(WEBSITE, "view"),
  asyncHandler(async (req, res) => {
    const data = await req.tenantDb((c) => webService.getTab(c, req.params.id));
    res.json({ data });
  }),
);
// PUT — one upsert, omitted-keys-unchanged. The single writer for the
// profile row; the first call creates, every subsequent call updates.
// Slug + media writes are 422 LOCKED while published.
router.put(
  "/:id/web",
  requirePermission(WEBSITE, "edit"),
  validateUpsertProfile,
  asyncHandler(async (req, res) => {
    const data = await req.tenantDb((c) => webService.upsertProfile(c, {
      serviceTypeId: req.params.id, patch: req.body, actor: req.user || {},
    }));
    res.json({ data });
  }),
);
// Draft the copy with the assistant. WRITES NOTHING — the proposal goes back
// to the tab and the author accepts it field by field. `edit` rather than
// `view`: it spends the tenant's AI budget, and the governance gate inside
// refuses on a missing grant or an exhausted one.
router.post(
  "/:id/web/ai-copy",
  requirePermission(WEBSITE, "edit"),
  validateAiCopy,
  asyncHandler(async (req, res) => {
    const data = await req.tenantDb((c) => webService.draftCopy(c, {
      serviceTypeId: req.params.id,
      input: req.body,
      actor: req.user || {},
      env: req.env || "live",
    }));
    res.json({ data });
  }),
);
// Publish — the §4.2 gate, atomically. Each missing item is named in 422.
router.post(
  "/:id/web/publish",
  requirePermission(WEBSITE, "edit"),
  validateWebAction,
  asyncHandler(async (req, res) => {
    const data = await req.tenantDb((c) => webService.publish(c, {
      serviceTypeId: req.params.id, actor: req.user || {},
    }));
    res.json({ data });
  }),
);
// Unpublish — always available, keeps content.
router.post(
  "/:id/web/unpublish",
  requirePermission(WEBSITE, "edit"),
  validateWebAction,
  asyncHandler(async (req, res) => {
    const data = await req.tenantDb((c) => webService.unpublish(c, {
      serviceTypeId: req.params.id, actor: req.user || {},
    }));
    res.json({ data });
  }),
);
// Media upload — refused while published. Replacing cover/icon archives
// the old vault row and clears its public scope.
router.post(
  "/:id/web/media",
  requirePermission(WEBSITE, "edit"),
  validateReplaceMedia,
  asyncHandler(async (req, res) => {
    const data = await req.tenantDb((c) => webService.uploadMedia(c, {
      serviceTypeId: req.params.id,
      role: req.body.role,
      dataUrl: req.body.data_url,
      originalName: req.body.original_name,
      actor: req.user || {},
      slug: req.tenant && req.tenant.slug,
    }));
    res.json({ data });
  }),
);
// Media remove — refuses while published; otherwise archives the vault
// row and clears its public scope.
router.delete(
  "/:id/web/media/:docId",
  requirePermission(WEBSITE, "edit"),
  asyncHandler(async (req, res) => {
    const data = await req.tenantDb((c) => webService.removeMedia(c, {
      serviceTypeId: req.params.id, documentId: req.params.docId, actor: req.user || {},
    }));
    res.json({ data });
  }),
);
// FAQ set-replace — refused while published. The `replaceDossiers`
// precedent: one PUT with the whole ordered list.
router.put(
  "/:id/web/faq",
  requirePermission(WEBSITE, "edit"),
  validateReplaceFaq,
  asyncHandler(async (req, res) => {
    const data = await req.tenantDb((c) => webService.replaceFaq(c, {
      serviceTypeId: req.params.id, rows: req.body.rows, actor: req.user || {},
    }));
    res.json({ data });
  }),
);
// Related set-replace — a metadata tweak, stays live while published.
router.put(
  "/:id/web/related",
  requirePermission(WEBSITE, "edit"),
  validateReplaceRelated,
  asyncHandler(async (req, res) => {
    const data = await req.tenantDb((c) => webService.replaceRelated(c, {
      serviceTypeId: req.params.id,
      relatedIds: req.body.related_service_type_ids,
      actor: req.user || {},
    }));
    res.json({ data });
  }),
);

// ── Website service (14640): the other types it quotes for, and its own
// routing rules. Both stay live while published: they change where a quote
// lands, not what the public page shows.
router.put(
  "/:id/web/members",
  requirePermission(WEBSITE, "edit"),
  validateReplaceMembers,
  asyncHandler(async (req, res) => {
    const data = await req.tenantDb((c) => webService.replaceMembers(c, {
      serviceTypeId: req.params.id,
      memberIds: req.body.member_service_type_ids,
      actor: req.user || {},
    }));
    res.json({ data });
  }),
);
router.put(
  "/:id/web/routing",
  requirePermission(WEBSITE, "edit"),
  validateReplaceRouting,
  asyncHandler(async (req, res) => {
    const data = await req.tenantDb((c) => webService.replaceRules(c, {
      serviceTypeId: req.params.id, rows: req.body.rows, actor: req.user || {},
    }));
    res.json({ data });
  }),
);

router.patch("/:id", requirePermission(MODULE, "edit"), validator.update, controller.update);
router.delete("/:id", requirePermission(MODULE, "delete"), controller.archive);

module.exports = { basePath: "/service-types", feature: "operations", router };
