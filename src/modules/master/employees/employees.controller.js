/** Employee master (MOD-02) HTTP handlers — thin: req.tenantDb → service.
 *  Sensitive reads are field-masked at the boundary (PRD §7.3): a role without
 *  employee.salary visibility never receives base_salary/bank details. Masking is
 *  HTTP-only — internal callers (payroll roster) use the service and see real pay. */
"use strict";
const service = require("./employees.service");
const lifecycle = require("./employees.lifecycle");
const importer = require("./employees.import.service");
const { COLUMN } = require("./employees.import.rules");
const { exportFilename } = require("../../../services/spreadsheet");
const self = require("./employees.self");
const orgchart = require("./employees.orgchart");
const papers = require("./employees.papers.service");
const myPapers = require("./employees.papers.self");
const avatar = require("./employees.avatar");
const vault = require("../../vault/document_vault/document_vault.service");
const vaultPreview = require("../../vault/document_vault/document_vault.preview");
const vaultRepo = require("../../vault/document_vault/document_vault.repo");
const contractPay = require("../../hr/hr_contract/hr_contract.pay");
const notifications = require("../../notification/notification.service");
const { categoryFor } = require("../../../shared/notifications/categories");
const { readUpload } = require("../../../shared/http/upload.middleware");
const { logger } = require("../../../config/logger");
const { maskForUserVia, maskedKeysFor, maskedPropsFor } = require("../../../shared/rbac/field-mask");
const { sendListOrPage } = require("../../../shared/http/paged");
const { withDepartment } = require("../../../shared/rbac/department-scope");
const { asyncHandler, AppError } = require("../../../utils/errors");
const { sendContext } = require("../../operations/_shared/paper-request");
const actor = (req) => req.user || { user_id: null };

/* ── What a write answers (PEO-18, PEO-30) ─────────────────────────────────
 *
 * Every answer that carries the record is hidden exactly like the read. The
 * page draws what a save answers, so a salary this person cannot see used to
 * appear on their screen the moment they saved a phone number. */
const hidden = async (req, row) => {
  const out = await maskForUserVia(req.identityDb, req.user, row);
  // Said, not left to be guessed from an empty salary: the edit form leaves the
  // whole Remuneration section out rather than offer blanks to fill (PEO-29).
  const noPay = row && (await maskedKeysFor(req.identityDb, req.user)).includes("employee.salary");
  if (!noPay) return out;
  return Array.isArray(out) ? out.map((r) => ({ ...r, pay_hidden: true })) : { ...out, pay_hidden: true };
};

/** A pay line's `amount` is hidden here and not by name: see maskedKeysFor. */
async function hiddenAmount(req, row) {
  const masked = (await maskedKeysFor(req.identityDb, req.user)).includes("employee.salary");
  return masked && row && typeof row === "object" ? { ...row, amount: null } : row;
}

/** Papers whose number identifies the person, as the record's ID number does. */
const IDENTITY_PAPERS = new Set(["EMP_ID_CARD", "EMP_WORK_PERMIT", "EMP_BIRTH_CERT"]);
const hidesIdentity = async (req) => (await maskedKeysFor(req.identityDb, req.user)).includes("employee.personal");
/** A row that does not say what paper it is (a write's answer) is hidden too. */
const withoutNumber = (d) => (!d.document_type_code || IDENTITY_PAPERS.has(d.document_type_code) ? { ...d, document_number: null } : d);

/** The chart: departments and people, both in the mode's own schema since
 *  15460 (ORG-01), so a department added in TEST is drawn in TEST only. */
async function readOrgChart(req, { paper = false } = {}) {
  return req.tenantDb(async (c) => {
    const companies = await orgchart.companiesApart(c);
    // A paper is passed on: one that holds both companies would tell each about the other.
    const asked = paper && companies.length ? companies.find((x) => x.entity_id === (req.query && req.query.entity_id)) : null;
    if (paper && companies.length && !asked) {
      throw new AppError("COMPANY_NEEDED", "Choose which company's chart to print: your companies are kept apart.", 422, { entity_id: ["Choose a company"] });
    }
    const entityId = asked ? asked.entity_id : null;
    const all = { departments: await orgchart.departmentRows(c), people: await orgchart.peopleRows(c) };
    const ceos = await orgchart.ceosNextDoor(c, entityId);
    const chart = orgchart.assemble({ ...(asked ? orgchart.ofCompany(all, entityId) : all), ceos });
    if (paper) return { ...chart, entityId };
    return { ...orgchart.withCards(chart, await orgchart.cardRows(c), ceos), companies };
  });
}

// Read employee data on the env (business) client, but resolve the masked
// field_keys from the identity schema (req.identityDb) — field_visibility is
// identity data, so masking stays enforced under TEST too.
module.exports = {
  // `limit` asks for a page and its total (X-Total-Count); without it the answer
  // is the whole list, as the pickers and reports have always read it.
  list: asyncHandler(async (req, res) => {
    const mask = (rows) => hidden(req, rows);
    return sendListOrPage(req, res, {
      whole: async () => mask(await req.tenantDb((c) => service.list(c, req.query))),
      page: async () => {
        const out = await req.tenantDb((c) => service.listPage(c, req.query));
        return { total: out.total, rows: await mask(out.rows) };
      },
    });
  }),
  departments: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.departments(c)) })),
  roster: asyncHandler(async (req, res) => res.json({ data: await maskForUserVia(req.identityDb, req.user, await req.tenantDb((c) => service.roster(c, req.query))) })),
  drivers: asyncHandler(async (req, res) => res.json({ data: await maskForUserVia(req.identityDb, req.user, await req.tenantDb((c) => service.drivers(c, req.query))) })),
  get: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => service.get(c, req.params.id));
    if (!row) throw new AppError("NOT_FOUND", "Employee not found", 404);
    res.json({ data: await hidden(req, row) });
  }),
  // Self-service. No MOD-02 grant, no id parameter — see employees.self.js.
  // NOT field-masked: the projection is the mask, and it is a fixed list rather
  // than a role-dependent one, so a person always sees the same fields about
  // themselves regardless of what field_visibility says about salaries.
  mine: asyncHandler(async (req, res) => res.json({
    data: await req.tenantDb((c) => self.getMine(c, { actor: actor(req) })),
  })),
  updateMine: asyncHandler(async (req, res) => res.json({
    data: await req.tenantDb((c) => self.updateMine(c, { patch: req.body || {}, actor: actor(req) })),
  })),
  references: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.references(c, req.params.id)) })),

  // The reporting line (0493). Masked like every other employee read — a team
  // list must not become a way around field visibility on salary.
  reports: asyncHandler(async (req, res) => res.json({
    data: await maskForUserVia(req.identityDb, req.user, await req.tenantDb((c) => service.directReports(c, req.params.id))),
  })),
  team: asyncHandler(async (req, res) => res.json({
    data: await maskForUserVia(req.identityDb, req.user, await req.tenantDb((c) => service.team(c, req.params.id))),
  })),
  managers: asyncHandler(async (req, res) => res.json({
    data: await maskForUserVia(req.identityDb, req.user, await req.tenantDb((c) => service.managerChain(c, req.params.id))),
  })),
  // The Organisation chart (People & HR › Organisation). Two reads on two
  // connections, one after the other and never nested: the departments are
  // identity data (live schema), the people are env-selected business data.
  // See employees.orgchart.js. Not field-masked: the projection is the mask.
  // The screen's read adds the person-card fields (photo, work contacts, login,
  // last seen). The PDF and the AI read below do not: see "THE PERSON CARD" in
  // employees.orgchart.js.
  orgChart: asyncHandler(async (req, res) => {
    res.json({ data: await readOrgChart(req) });
  }),
  // Who is online right now, by login id: a small poll the chart makes every
  // half minute so the green dot is live. Advisory (an empty map on any failure).
  orgChartPresence: asyncHandler(async (req, res) => {
    const cards = await req.tenantDb(async (c) => [...(await orgchart.cardRows(c)), ...(await orgchart.ceosNextDoor(c))]);
    const userIds = cards.filter((c) => c.user_id && !c.presence_hidden).map((c) => c.user_id);
    const online = await orgchart.onlineNow({
      slug: req.tenant && req.tenant.slug,
      // Presence is Smart Comms', which is live in both modes: one person is
      // online once, whichever chip their colleague has on screen.
      env: require("../../smartcomm/smartcomm.env").COMMS_ENV,
      userIds,
    });
    res.json({ data: { online } });
  }),
  // One person's card: their record from the mode on screen, like the chart it
  // opens from, then what the two share in chat, which is LIVE in both modes
  // (see smartcomm.people.js). One read after the other, never nested.
  orgChartPerson: asyncHandler(async (req, res) => {
    const { commsDb } = require("../../smartcomm/smartcomm.env");
    const people = require("../../smartcomm/smartcomm.people");
    const { employeeId } = req.params;
    // The other company's CEO is opened by login: their staff record is not the reader's to read.
    const card = await req.tenantDb(async (c) => {
      const ceo = (await orgchart.ceosNextDoor(c)).find((x) => x.employee_id === employeeId);
      return people.personCard(c, ceo ? { userId: ceo.user_id } : { employeeId });
    });
    const viewerId = (req.user && req.user.user_id) || null;
    const shared = await commsDb(req, (c) => people.sharedPart(c, { viewerId, userId: card.user_id }));
    res.json({ data: { ...card, shared } });
  }),
  orgChartPdf: asyncHandler(async (req, res) => {
    const { entityId = null, ...chart } = await readOrgChart(req, { paper: true });
    const lang = req.query && typeof req.query.lang === "string" ? req.query.lang.toLowerCase() : null;
    const { buffer, filename } = await req.tenantDb((c) => orgchart.renderPdf(c, chart, { language: lang, entityId }));
    res.type("application/pdf").set("Content-Disposition", `attachment; filename="${filename}"`).send(buffer);
  }),
  // Department is a scope (0490), checked against the mode's own departments
  // (15460). Resolved BEFORE the tenant callback opens, never nested inside it:
  // see middleware/tenant-context.
  create: asyncHandler(async (req, res) => {
    const data = await withDepartment(req, req.body);
    // `slug` is the storage prefix the vault writes scans under, so it has to be
    // resolved out here with the rest of the request context — the service takes
    // a bare client and must not reach for the request.
    const slug = req.tenant && req.tenant.slug;
    const row = await req.tenantDb((c) => service.create(c, { data, slug, actor: actor(req) }));
    res.status(201).json({ data: await hidden(req, row) });
  }),
  // Is this person already on file? The numbers travel in the body, never in
  // an address a log keeps. Answers with names, never with the numbers.
  samePerson: asyncHandler(async (req, res) => res.json({
    data: await req.tenantDb((c) => service.samePerson(c, req.body)),
  })),
  update: asyncHandler(async (req, res) => {
    const patch = await withDepartment(req, req.body);
    // Somebody who cannot see the bank details adds to them, never replaces
    // the ones they were not shown (PEO-29).
    const mergeBank = !!patch.bank_block && (await maskedKeysFor(req.identityDb, req.user)).includes("employee.salary");
    const row = await req.tenantDb((c) => service.update(c, { id: req.params.id, patch, mergeBank, actor: actor(req) }));
    res.json({ data: await hidden(req, row) });
  }),
  setActive: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => service.setActive(c, { id: req.params.id, is_active: req.body.is_active, actor: actor(req) }));
    res.json({ data: await hidden(req, row) });
  }),
  setStatus: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => service.setStatus(c, { id: req.params.id, ...req.body, actor: actor(req) }));
    res.json({ data: await hidden(req, row) });
  }),
  /* ── End Employment (15640) ────────────────────────────────────────────── */
  leavingPreview: asyncHandler(async (req, res) => res.json({
    data: await req.tenantDb((c) => lifecycle.preview(c, { id: req.params.id, actor: actor(req) })),
  })),
  endEmployment: asyncHandler(async (req, res) => {
    const out = await req.tenantDb((c) => lifecycle.endEmployment(c, { id: req.params.id, data: req.body, actor: actor(req) }));
    res.json({ data: { ...out, employee: await hidden(req, out.employee) } });
  }),
  cancelDeparture: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => lifecycle.cancelDeparture(c, { id: req.params.id, actor: actor(req) }));
    res.json({ data: await hidden(req, row) });
  }),
  remove: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => service.remove(c, { id: req.params.id, actor: actor(req) }));
    res.json({ data: await hidden(req, row) });
  }),

  /* ── Staff file (12764) ────────────────────────────────────────────────── */
  // The registry, not a document: no employee id, and it is the same list for
  // everybody, which is why it hangs off /employees/document-types rather than
  // being fetched once per employee.
  documentTypes: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.documentTypes(c)) })),
  documents: asyncHandler(async (req, res) => {
    const noPay = await hidesPayOf(req);
    const rows = await req.tenantDb(async (c) => {
      const list = await service.listDocuments(c, req.params.id);
      const pay = noPay ? await vaultRepo.statingPay(c, list.map((d) => d.vault_id)) : new Set();
      return list.map((d) => (pay.has(d.vault_id) ? { ...d, pay_hidden: true } : d));
    });
    res.json({ data: (await hidesIdentity(req)) ? rows.map(withoutNumber) : rows });
  }),
  addDocument: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => service.addDocument(c, {
      id: req.params.id, body: req.body, slug: req.tenant && req.tenant.slug, actor: actor(req),
    }));
    res.status(201).json({ data: (await hidesIdentity(req)) ? withoutNumber(row) : row });
  }),
  updateDocument: asyncHandler(async (req, res) => {
    const hides = await hidesIdentity(req);
    // A blank from somebody who was not shown the number is not a request to
    // erase it. A number they typed is saved.
    const { document_number: number, ...rest } = req.body;
    const patch = hides && !number ? rest : req.body;
    const row = await req.tenantDb((c) => service.updateDocument(c, {
      id: req.params.id, documentId: req.params.documentId, patch, slug: req.tenant && req.tenant.slug, actor: actor(req),
    }));
    res.json({ data: hides ? withoutNumber(row) : row });
  }),
  removeDocument: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => service.removeDocument(c, { id: req.params.id, documentId: req.params.documentId, actor: actor(req) }));
    res.json({ data: (await hidesIdentity(req)) ? withoutNumber(row) : row });
  }),
  // Use as Avatar (17/12/2026): the Passport photograph becomes the HR photo.
  useDocumentAsAvatar: asyncHandler(async (req, res) => res.json({
    data: await req.tenantDb((c) => avatar.useAsAvatar(c, {
      employeeId: req.params.id, documentId: req.params.documentId,
      slug: req.tenant && req.tenant.slug, actor: actor(req),
    })),
  })),

  /* ── Standing pay lines (12765) ────────────────────────────────────────── */
  // Masked like every other salary read: an allowance IS pay, and a role that
  // cannot see `base_salary` must not read the responsibility allowance instead.
  // `amount` is redacted here rather than through FIELD_MAP — the name is shared
  // with invoices, receipts and journal lines, so nulling it globally would blank
  // half the product for anybody masked on salary. See maskedKeysFor.
  allowances: asyncHandler(async (req, res) => {
    const rows = await req.tenantDb((c) => service.listAllowances(c, req.params.id, { on: req.query.on || null }));
    const masked = (await maskedKeysFor(req.identityDb, req.user)).includes("employee.salary");
    res.json({ data: masked ? rows.map((r) => ({ ...r, amount: null })) : rows });
  }),
  addAllowance: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => service.addAllowance(c, { id: req.params.id, body: req.body, actor: actor(req) }));
    res.status(201).json({ data: await hiddenAmount(req, row) });
  }),
  updateAllowance: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => service.updateAllowance(c, { id: req.params.id, allowanceId: req.params.allowanceId, patch: req.body, actor: actor(req) }));
    res.json({ data: await hiddenAmount(req, row) });
  }),
  removeAllowance: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => service.removeAllowance(c, { id: req.params.id, allowanceId: req.params.allowanceId, actor: actor(req) }));
    res.json({ data: await hiddenAmount(req, row) });
  }),
  pay: asyncHandler(async (req, res) => {
    const data = await req.tenantDb((c) => service.pay(c, req.params.id, { on: req.query.on || null }));
    const masked = (await maskedKeysFor(req.identityDb, req.user)).includes("employee.salary");
    // `base_salary` and `monthly_gross` are in FIELD_MAP; the per-line amounts
    // are not, for the reason above, so they are nulled here on the way out.
    const shaped = masked ? { ...data, lines: data.lines.map((l) => ({ ...l, amount: null })) } : data;
    res.json({ data: await maskForUserVia(req.identityDb, req.user, shaped) });
  }),

  /* ── Readiness and the account ─────────────────────────────────────────── */
  // NOT masked: readiness names which fields are BLANK, never their values. A
  // role that cannot see a salary can still be told the salary is missing —
  // that is the whole point of handing the gap to whoever can close it.
  readiness: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.readiness(c, req.params.id)) })),
  // Static — no employee, no database. It is the LIST, so the wizard can score a
  // draft that has not been saved yet against the same definition the server
  // will apply to it.
  readinessRequirements: asyncHandler(async (_req, res) => res.json({ data: service.readinessRequirements() })),
  account: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.account(c, req.params.id)) })),

  /* ── Employee papers (15280) ───────────────────────────────────────────── */
  // Names of papers and whether they are on file, never their contents: `view`
  // reads them unmasked for the same reason readiness is unmasked.
  papersSettings: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => papers.settings(c)) })),
  savePapersSettings: asyncHandler(async (req, res) => res.json({
    data: await req.tenantDb((c) => papers.saveSettings(c, { items: req.body.items, actor: actor(req) })),
  })),
  papersCounts: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => papers.stateCounts(c)) })),
  papers: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => papers.papers(c, req.params.id)) })),
  /** What the Request Documents window opens on. */
  requestPapersOptions: asyncHandler(async (req, res) => {
    const ctx = await sendContext(req);
    res.json({ data: await req.tenantDb((c) => papers.requestOptions(c, { employeeId: req.params.id, ctx })) });
  }),
  requestPapers: asyncHandler(async (req, res) => {
    const ctx = await sendContext(req);
    res.status(201).json({
      data: await req.tenantDb((c) => papers.requestDocuments(c, {
        employeeId: req.params.id, documentTypeIds: req.body.document_type_ids, note: req.body.note || null,
        dueOn: req.body.due_on || null, origin: originOf(req), actor: actor(req),
        to: req.body.to || null, choice: req.body.mail || null, ctx,
      })),
    });
  }),
  papersLink: asyncHandler(async (req, res) => res.status(201).json({
    data: await req.tenantDb((c) => papers.newLink(c, { employeeId: req.params.id, origin: originOf(req), actor: actor(req) })),
  })),
  cancelPapersRequest: asyncHandler(async (req, res) => res.json({
    data: await req.tenantDb((c) => papers.cancelRequest(c, { employeeId: req.params.id, requestId: req.params.requestId, actor: actor(req) })),
  })),
  mergePapers: asyncHandler(async (req, res) => res.json({
    data: await req.tenantDb((c) => papers.mergeDoubles(c, { employeeId: req.params.id, actor: actor(req) })),
  })),
  reviewDocument: asyncHandler(async (req, res) => res.json({
    data: await req.tenantDb((c) => papers.reviewDocument(c, {
      employeeId: req.params.id, documentId: req.params.documentId, decision: req.body.decision,
      note: req.body.note || null, origin: originOf(req), actor: actor(req),
      fields: { document_number: req.body.document_number, issued_on: req.body.issued_on, expires_on: req.body.expires_on },
    }, { notify: (n) => papersNotify(c, n) })),
  })),

  /* ── My HR › Documents: the caller's own papers (employees.papers.self) ── */
  // No grant and no employee id in the path: the session's employee, always.
  myPapers: asyncHandler(async (req, res) => res.json({
    data: await req.tenantDb((c) => myPapers.mine(c, req.user && req.user.employee_id)),
  })),
  sendMyPaper: asyncHandler(async (req, res) => res.status(201).json({
    data: await req.tenantDb((c) => myPapers.send(c, {
      employeeId: req.user && req.user.employee_id, body: req.body || {}, file: req.file ? readUpload(req) : null,
      slug: req.tenant && req.tenant.slug, actor: actor(req),
      notify: (n) => papersNotify(c, n),
      notifyMany: (n) => papersNotifyCheckers(c, n),
    })),
  })),
  myPaperPreview: asyncHandler((req, res) => previewPaper(req, res, (c) => myPapers.ownVaultId(c, { employeeId: req.user && req.user.employee_id, documentId: req.params.documentId }))),
  myPaperDownload: asyncHandler((req, res) => downloadPaper(req, res, (c) => myPapers.ownVaultId(c, { employeeId: req.user && req.user.employee_id, documentId: req.params.documentId }))),

  // The same file for whoever decides it: Accept asks for MOD-02 edit, and so
  // does opening what is accepted. No right on the Library is needed, and the
  // Library's rule on pay holds here too.
  paperPreview: asyncHandler(async (req, res) => previewPaper(req, res, await paperToDecide(req))),
  paperDownload: asyncHandler(async (req, res) => downloadPaper(req, res, await paperToDecide(req))),

  /* ── Bulk import ───────────────────────────────────────────────────────── */
  // Departments are scopes, which live in the identity schema (0490), so they
  // are read on req.identityDb here and handed to the service as a list.
  importTemplate: asyncHandler(async (req, res) => {
    const departments = await importDepartments(req);
    const buffer = await req.tenantDb((c) => importer.template(c, { departments }));
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="${exportFilename({ base: "employee-import-template", env: req.env, extension: "xlsx" })}"`);
    res.send(Buffer.from(buffer));
  }),
  importPreview: asyncHandler(async (req, res) => {
    const departments = await importDepartments(req);
    const data = await req.tenantDb((c) => importer.preview(c, { buffer: decodeUpload(req.body.file), departments }));
    res.json({ data: { ...data, rows: maskImportRows(data.rows, await maskedKeysFor(req.identityDb, req.user)) } });
  }),
  importCommit: asyncHandler(async (req, res) => {
    const departments = await importDepartments(req);
    const data = await req.tenantDb((c) => importer.commit(c, {
      buffer: decodeUpload(req.body.file),
      departments,
      decisions: req.body.decisions || {},
      slug: req.tenant && req.tenant.slug,
      actor: actor(req),
    }));
    res.json({ data });
  }),
};

/** The host the request came in on, for a link when the tenant has no public site row. */
/**
 * Tell one person about a paper (received, sent back). Best effort: a notice
 * that fails never fails the paper it is about.
 */
async function papersNotify(client, { userId, title, body, url, dedupeKey, about = null }) {
  try {
    await notifications.notify(client, {
      userId, title, body, url, dedupeKey, about, entityRef: null,
      eventTypeKey: "employee.document_received", category: categoryFor("employee.document_received"),
    });
  } catch (err) {
    logger.warn({ err, userId }, "[employees] papers notice not delivered");
  }
}

/** A paper nobody asked for: everyone who can check papers (MOD-02 edit) is told. */
async function papersNotifyCheckers(client, { title, body, url, dedupeKey, about = null, exceptUserId = null }) {
  try {
    const notifRepo = require("../../notification/notification.repo");
    const everyone = (await notifRepo.recipientsWithPermission(client, "MOD-02", "edit")).filter((u) => u !== exceptUserId);
    for (const userId of everyone) await papersNotify(client, { userId, title, body, url, about, dedupeKey: `${dedupeKey}:${userId}` });
  } catch (err) {
    logger.warn({ err }, "[employees] papers checkers not told");
  }
}

/** Is this person's pay hidden from the reader? One's own never is. Asked of the identity schema, so before any tenant read. */
const hidesPayOf = async (req) => !(req.user && req.user.employee_id === req.params.id) && contractPay.payHidden(req);

/** Finds the file of a paper HR opens, and refuses one that states a pay this reader may not see. */
async function paperToDecide(req) {
  const noPay = await hidesPayOf(req);
  return async (c) => {
    const vaultId = await papers.vaultIdOf(c, { employeeId: req.params.id, documentId: req.params.documentId });
    if (noPay && (await vaultRepo.statingPay(c, [vaultId])).size) throw contractPay.refusal();
    return vaultId;
  };
}

/** A staff paper shown in the preview window. `find` says which file, or refuses. */
async function previewPaper(req, res, find) {
  const { docId, doc } = await req.tenantDb(async (c) => {
    const id = await find(c);
    return { docId: id, doc: await vaultPreview.loadDocument(c, id) };
  });
  if (!doc) throw new AppError("NOT_FOUND", "That document is not on this record", 404);
  const out = await vaultPreview.previewDocument(doc, { slug: req.tenant && req.tenant.slug });
  res.setHeader("X-Praxis-Preview", out.kind);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "private, no-store");
  if (out.kind === "native" || out.kind === "pdf") {
    const { fileMeta } = require("../../vault/document_vault/document_vault.controller");
    const meta = fileMeta(doc);
    const name = out.kind === "pdf" ? meta.filename.replace(/\.[A-Za-z0-9]{1,8}$/, ".pdf") : meta.filename;
    res.setHeader("Content-Type", out.kind === "pdf" ? "application/pdf" : out.contentType);
    res.setHeader("Content-Disposition", `inline; filename="${name}"`);
    res.send(out.buffer);
  } else {
    res.json({ data: { kind: out.kind, html: out.html, truncated: out.truncated, reason: out.reason } });
  }
  await recordPaperAccess(req, docId, "OPENED");
}

/** The same file as it was sent. */
async function downloadPaper(req, res, find) {
  const { docId, doc, buffer } = await req.tenantDb(async (c) => {
    const id = await find(c);
    return { docId: id, ...(await vault.fetchBytes(c, id)) };
  });
  const { fileMeta } = require("../../vault/document_vault/document_vault.controller");
  const meta = fileMeta(doc);
  res.setHeader("Content-Type", meta.contentType);
  res.setHeader("Content-Disposition", `${req.query.as === "download" ? "attachment" : "inline"}; filename="${meta.filename}"`);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.send(buffer);
  await recordPaperAccess(req, docId, req.query.as === "download" ? "DOWNLOADED" : "OPENED");
}

/** The vault's access log, written after the file went and never costing it. */
async function recordPaperAccess(req, docId, action) {
  try {
    await req.tenantDb((c) => vault.recordAccess(c, { docId, userId: req.user && req.user.user_id, action }));
  } catch (err) {
    logger.warn({ err, doc_id: docId }, "[employees] the reading of a paper was not recorded");
  }
}

const originOf = (req) => (req.get && req.get("host") ? `${req.protocol || "https"}://${req.get("host")}` : null);

/** The departments an import may name: the mode's own (15460). */
async function importDepartments(req) {
  return req.tenantDb(async (c) => (await c.query("SELECT scope_id, code, name FROM scope ORDER BY name")).rows);
}

/** Base64 data URL → Buffer (the vault's and every importer's upload shape). */
function decodeUpload(file) {
  const m = /^data:([^;]+);base64,(.+)$/s.exec(String(file || ""));
  const buffer = Buffer.from(m ? m[2] : String(file || ""), "base64");
  if (buffer.length === 0) throw new AppError("IMPORT_EMPTY_FILE", "Upload the filled .xlsx template", 400);
  return buffer;
}

/**
 * The preview shows before/after VALUES, so it is masked like every other
 * employee read: a role that may not see salaries (or identity details) sees
 * that the field changes, not what it changes from or to. A bank or mobile
 * money column falls under `bank_block`, which is what the salary mask names.
 */
function maskImportRows(rows, maskedKeys) {
  const props = maskedPropsFor(maskedKeys);
  if (!props.size) return rows;
  const isHidden = (key) => props.has(key) || (props.has("bank_block") && COLUMN.get(key) && COLUMN.get(key).target === "bank");
  return rows.map((r) => ({
    ...r,
    changes: r.changes.map((c) => (isHidden(c.key) ? { ...c, before: null, after: null, masked: true } : c)),
  }));
}
