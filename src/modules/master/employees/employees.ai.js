/**
 * Employee master (MOD-02) AI manifest — the "seventh file" (doc/AI_READINESS.md
 * Rule 1). Reads are auto-approved; writes are Zod-gated, RBAC-checked and
 * confirmation-gated, and route through the same service as the UI.
 */
"use strict";
const service = require("./employees.service");
const validator = require("./employees.validator");
const orgchart = require("./employees.orgchart");
const papers = require("./employees.papers.service");
const avatar = require("./employees.avatar");
const lifecycle = require("./employees.lifecycle");
const { z } = require("zod");
const { asks, idFrom } = require("../../../services/ai/read-facts");

// Employee papers (15280): the HTTP forms, with the ids the routes take from
// their paths. One definition of a valid request, review and settings save.
const aiPapersRequest = validator.schemas.papersRequest.omit({ to: true, mail: true }).extend({ employee_id: z.string().guid() });
const aiPapersReview = validator.schemas.papersReview.extend({ employee_id: z.string().guid(), document_id: z.string().guid() });
const aiUseAsAvatar = z.object({ employee_id: z.string().guid(), document_id: z.string().guid() }).strict();

module.exports = {
  entity: "employee",
  module_key: "MOD-02",
  screens: ["hr_employees", "hr_organisation"],
  reads: [
    { key: "list_employees", service: service.list, permission: { module: "MOD-02", action: "view" }, describe: "List employees (filter by entity, department, employment_type, driver, active, or text)." },
    { key: "get_employee", service: service.get, permission: { module: "MOD-02", action: "view" }, describe: "Get one employee by id, with corporate entity name." },
    { key: "employee_roster", service: service.roster, schema: asks({ entity_id: idFrom("list_entities").optional() }), permission: { module: "MOD-02", action: "view" }, describe: "Active-employee roster (payroll inputs: salary, CNPS, risk class)." },
    { key: "employee_drivers", service: service.drivers, schema: asks({ entity_id: idFrom("list_entities").optional() }), permission: { module: "MOD-02", action: "view" }, describe: "Active drivers, for fleet dispatch/incident assignment." },
    { key: "employee_org_chart", service: (c) => orgchart.orgChart(c), permission: { module: "MOD-02", action: "view" }, describe: "The Organisation chart: every employee not terminated (with or without an app login), their department, their line manager (reports_to), each department's parent and head, and headcounts." },
    { key: "employee_papers", service: (c, p) => papers.papers(c, p.employee_id), schema: asks({ employee_id: idFrom("list_employees") }), permission: { module: "MOD-02", action: "view" }, describe: "One employee's staff papers: state (COMPLETE / MISSING / TO_CHECK / EXPIRING), each must-have paper with its status (OK, EXPIRING, TO_CHECK, EXPIRED, REQUESTED, REJECTED, MISSING), the files they sent that wait for HR's check (to_check, with document_id), the papers listed twice (doubles), and every request made of them." },
    { key: "employee_papers_settings", service: (c) => papers.settings(c), permission: { module: "MOD-02", action: "view" }, describe: "The company's must-have staff papers: every staff document type, whether it is required (is_required) and of whom (employee_scope ALL, DRIVERS or FOREIGN)." },
    { key: "employee_papers_counts", service: (c) => papers.stateCounts(c), permission: { module: "MOD-02", action: "view" }, describe: "How many employees are in each papers state: COMPLETE, MISSING, TO_CHECK (they sent something HR has not checked) and EXPIRING (a must-have paper lapses within 30 days). list_employees takes papers=MISSING,TO_CHECK to name them." },
    { key: "employee_references", service: (c, p) => service.references(c, p.employee_id), schema: asks({ employee_id: idFrom("list_employees") }), permission: { module: "MOD-02", action: "view" }, describe: "Where an employee is referenced (delete-safety check)." },
  ],
  writes: [
    { key: "create_employee", service: (c, p, actor) => service.create(c, { data: p, actor }), schema: validator.schemas.create, permission: { module: "MOD-02", action: "create" }, confirm: true, describe: "Register a new employee (identity, CNPS, salary, bank block). Give hired_on, the start date: they are Active from that day and Pending before it." },
    { key: "update_employee", service: (c, p, actor) => (({ employee_id, ...patch }) => service.update(c, { id: employee_id, patch, actor }))(p), schema: validator.schemas.aiUpdate, permission: { module: "MOD-02", action: "edit" }, confirm: true, describe: "Update an employee record by id." },
    { key: "request_employee_documents", service: (c, p, actor) => papers.requestDocuments(c, { employeeId: p.employee_id, documentTypeIds: p.document_type_ids, note: p.note || null, dueOn: p.due_on || null, actor }), schema: aiPapersRequest, permission: { module: "MOD-02", action: "edit" }, confirm: true, describe: "Ask an employee for one or more staff papers by staff document type id (employee_papers_settings lists them). They are emailed a secure link to send them; the answer also carries the link (link_url) for HR to send by chat when no email is on file. A paper already asked for is refused." },
    { key: "review_employee_document", service: (c, p, actor) => papers.reviewDocument(c, { employeeId: p.employee_id, documentId: p.document_id, decision: p.decision, note: p.note || null, fields: { document_number: p.document_number, issued_on: p.issued_on, expires_on: p.expires_on }, actor }), schema: aiPapersReview, permission: { module: "MOD-02", action: "edit" }, confirm: true, describe: "Accept or reject a file an employee sent (employee_papers lists them under to_check). Rejecting needs a note, which the employee reads, and asks them again. A type that expires needs expires_on (YYYY-MM-DD) to accept." },
    { key: "merge_employee_papers", service: (c, p, actor) => papers.mergeDoubles(c, { employeeId: p.employee_id, actor }), schema: z.object({ employee_id: z.string().guid() }).strict(), permission: { module: "MOD-02", action: "edit" }, confirm: true, describe: "Make one line of each paper an employee has twice, once with the file and once with the number and dates (employee_papers lists them under doubles)." },
    { key: "set_employee_papers_settings", service: (c, p, actor) => papers.saveSettings(c, { items: p.items, actor }), schema: validator.schemas.papersSettings, permission: { module: "MOD-02", action: "edit" }, confirm: true, describe: "Choose the company's must-have staff papers: items [{document_type_id, is_required, employee_scope ALL | DRIVERS | FOREIGN}]. Every employee's papers state is recomputed." },
    { key: "use_passport_photo_as_avatar", service: (c, p, actor) => avatar.useAsAvatar(c, { employeeId: p.employee_id, documentId: p.document_id, actor }), schema: aiUseAsAvatar, permission: { module: "MOD-02", action: "edit" }, confirm: true, describe: "Make an employee's Passport photograph (a staff document of type EMP_PHOTO with a scan, by document_id from the employee's documents) their HR photo. It shows wherever they have no picture of their own, and stays their fallback if they remove theirs. A photo the employee sent waits for HR to accept it first." },
    { key: "end_employment", service: (c, p, actor) => (({ employee_id, ...data }) => lifecycle.endEmployment(c, { id: employee_id, data, actor }))(p), schema: validator.schemas.aiEndEmployment, permission: { module: "MOD-02", action: "edit" }, confirm: true, describe: "Record that an employee leaves: last_day (YYYY-MM-DD, the last day worked and paid), reason (RESIGNATION, END_OF_CONTRACT, PROBATION_ENDED, MUTUAL_AGREEMENT, DISMISSAL, REDUNDANCY, ABANDONMENT, RETIREMENT, DEATH or OTHER) and an optional note. Closes their login and ends their contract unless close_login or end_contract is false. A last day in the future is recorded now and finished the morning after it." },
    { key: "cancel_end_of_employment", service: (c, p, actor) => lifecycle.cancelDeparture(c, { id: p.employee_id, actor }), schema: validator.schemas.aiEmployeeRef, permission: { module: "MOD-02", action: "edit" }, confirm: true, describe: "Forget a departure recorded for an employee whose last day has not passed yet: they stay." },
    { key: "set_employee_active", service: (c, p, actor) => service.setActive(c, { id: p.employee_id, is_active: p.is_active, actor }), schema: validator.schemas.aiSetActive, permission: { module: "MOD-02", action: "edit" }, confirm: true, describe: "Suspend an employee (is_active false: no pay, leave or attendance from today) or bring them back (true). For somebody who leaves, use end_employment." },
  ],
};
