/** Payroll (MOD-17) AI manifest — reads open; writes confirm-gated + RBAC. */
"use strict";
const service = require("./payroll.service");
const validator = require("./payroll.validator");
const deductions = require("./salary_advance.service");
const advanceRequests = require("./advance_request.service");

module.exports = {
  entity: "payroll",
  module_key: "MOD-17",
  screens: ["hr_payroll", "hr_payroll_run"],
  reads: [
    { key: "list_payroll_runs", service: service.list, permission: { module: "MOD-17", action: "view" }, describe: "List payroll runs (by entity/status)." },
    { key: "get_payroll_run", service: service.get, permission: { module: "MOD-17", action: "view" }, describe: "Get a payroll run with its per-employee items (each with the same employee's gross and net in the run before), and its summary: totals, what is owed to CNPS and to the tax office, the change against the last run, and the pre-flight warnings (no CNPS number, no base salary, a deduction with no legal instrument, a deduction capped by law)." },
    { key: "list_payroll_deductions", service: deductions.list, permission: { module: "MOD-17", action: "view" }, describe: "List deductions from net pay (advances, acomptes, loans, damage recoveries, court attachments, overpayments) with what is still outstanding; filter by employee_id, kind or status." },
    { key: "list_salary_advance_requests", service: advanceRequests.list, permission: { module: "MOD-17", action: "view" }, describe: "List salary advances employees asked for from My HR, each with its amount, schedule and status (AWAITING_SIGNATURE, REQUESTED, APPROVED, DECLINED, CANCELLED); filter by status or employee_id. REQUESTED ones are signed and waiting for HR." },
  ],
  writes: [
    { key: "create_payroll_run", service: (c, p, actor) => service.createRun(c, { data: p, actor }), schema: validator.schemas.createRun, permission: { module: "MOD-17", action: "create" }, confirm: true, describe: "Open a payroll run for an entity + period (YYYY-MM). A month whose run was rejected is reopened as OPEN rather than refused." },
    { key: "compute_payroll", service: (c, p, actor) => service.compute(c, { id: p.payroll_run_id, config: p.config || null, actor }), schema: validator.schemas.aiCompute, permission: { module: "MOD-17", action: "edit" }, confirm: true, describe: "Compute payslips for everybody employed during the month: base prorated for joiners and leavers, standing allowances, variable pay, attendance, and every deduction plan within the legal cap (CNPS, IRPP, CAC, CFC, RAV, TDL, FNE per the CGI)." },
    { key: "record_payroll_deduction", service: (c, p, actor) => deductions.create(c, { data: p, actor }), schema: validator.schemas.advance, permission: { module: "MOD-17", action: "approve" }, confirm: true, describe: "Record a deduction from an employee's net pay with its schedule: kind ADVANCE, ACOMPTE, LOAN, DAMAGE, GARNISHMENT, OVERPAYMENT or OTHER; a reason is required for damage, attachments, overpayments and other. Fines are not allowed (Code du travail art. 30)." },
    { key: "update_payroll_deduction", service: (c, p, actor) => { const { salary_advance_id: id, ...patch } = p; return deductions.update(c, { id, patch, actor }); }, schema: validator.schemas.aiAdvanceUpdate, permission: { module: "MOD-17", action: "approve" }, confirm: true, describe: "Change a deduction's schedule, status (ACTIVE, SUSPENDED, WRITTEN_OFF), reason or legal basis (NONE, ASSIGNMENT, COURT_ORDER) by salary_advance_id." },
    { key: "approve_salary_advance_request", service: (c, p, actor) => advanceRequests.approve(c, { id: p.salary_advance_request_id, actor }), schema: validator.schemas.aiAdvanceRequestApprove, permission: { module: "MOD-17", action: "approve" }, confirm: true, describe: "Approve a salary advance an employee asked for and signed (status REQUESTED) by salary_advance_request_id. Creates the deduction plan from the signed schedule, with the signed agreement as its legal basis and evidence." },
    { key: "decline_salary_advance_request", service: (c, p, actor) => advanceRequests.decline(c, { id: p.salary_advance_request_id, reason: p.reason, actor }), schema: validator.schemas.aiAdvanceRequestDecline, permission: { module: "MOD-17", action: "approve" }, confirm: true, describe: "Decline a salary advance request by salary_advance_request_id, with the reason the employee will read. The employee's signature on the agreement is revoked." },
    { key: "set_payroll_status", service: (c, p, actor) => service.setStatus(c, { id: p.payroll_run_id, status: p.status, actor }), schema: validator.schemas.aiStatus, permission: { module: "MOD-17", action: "approve" }, confirm: true, describe: "Advance a payroll run by id (OPEN→COMPUTED→SUBMITTED→APPROVED→VALIDATED→DISBURSED, or REJECTED); validation posts the GL entry and seals every payslip in the caller's name, without the drawn signature or company seal (those are applied only when a person validates on the run page). Marking it paid here does not email the payslips: the run page's Send Payslips does." },
  ],
};
