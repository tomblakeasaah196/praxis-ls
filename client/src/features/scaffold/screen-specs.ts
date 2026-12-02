/**
 * Screen catalogue for un-built screens (rendered by ScreenScaffold / <Planned/>).
 * Each entry is the *planned* structure of a screen: header, tabs, table columns
 * and primary actions. This doubles as the machine-readable source for
 * doc/FE_IA_BUILD_MAP.md.
 *
 * BE status:
 *   ready    — backend endpoints exist; screen just needs FE wiring
 *   partial  — some endpoints exist (create/list) but the flow isn't complete
 *   readonly — backend is read-only today
 *   none     — no backend endpoint yet (BE dev must build it)
 */

export type BeStatus = "ready" | "partial" | "readonly" | "none";
export type ScreenTab = {
  label: string;
  columns?: string[];
  actions?: string[];
};
export type ScreenSpec = {
  path: string;
  area: string;
  title: string;
  purpose: string;
  module?: string;
  status: BeStatus;
  columns?: string[];
  actions?: string[];
  tabs?: ScreenTab[];
};

export const SPECS: ScreenSpec[] = [
  /* ───────────────────────────── Overview ───────────────────────────── */
  {
    path: "workspace",
    area: "Overview",
    title: "My Workspace",
    purpose:
      "Your personal home: tasks assigned to you, approvals awaiting your decision, and files you touched recently.",
    module: "MOD-workspace",
    status: "readonly",
    tabs: [
      {
        label: "My tasks",
        columns: ["Item", "Type", "Linked to", "Due", "Status"],
      },
      {
        label: "My approvals",
        columns: ["Request", "Amount", "Requested by", "Age", "Action"],
      },
      { label: "Recent", columns: ["Item", "Type", "Opened", "Last activity"] },
    ],
  },
  {
    path: "godmode",
    area: "Overview",
    title: "Godmode Console",
    purpose:
      "Platform superadmin surface (cross-tenant). Separate from the tenant app — provision, suspend, capacity. Superadmin only.",
    module: "platform",
    status: "none",
    columns: ["Tenant", "Plan", "Status", "Users", "Capacity", "Actions"],
    actions: ["Provision tenant"],
  },

  /* ───────────────────────────── Commercial ───────────────────────────── */
  {
    // Sales & CRM since meeting 6 (G6) — /commercial/quotations redirects.
    path: "sales/quotations",
    area: "Sales & CRM",
    title: "Quotations",
    purpose:
      "Client quotations with a pricing workbench: build lines + totals, simulate margin and extra charges before sending.",
    module: "MOD-27",
    status: "ready",
    tabs: [
      {
        label: "Quotations",
        columns: ["Ref", "Client", "File", "Status", "Total", "Valid until"],
        actions: ["New quotation", "Send", "Accept"],
      },
      {
        label: "Lines & totals",
        columns: ["Service", "Qty", "Unit price", "Tax", "Line total"],
      },
      {
        label: "Margin simulation",
        columns: ["Service", "Revenue", "Cost", "Margin", "Margin %"],
      },
      {
        label: "Extra-charge simulation",
        columns: ["Charge", "Tier", "Days", "Rate", "Estimate"],
      },
    ],
  },
  {
    path: "commercial/margin-simulation",
    area: "Commercial",
    title: "Margin simulation",
    purpose:
      "Cost the file, then price it: LINK COSTING imports the costing's lines; per-line margin + KPI finds the line that kills the deal; DRAFT → Submit → Approve → quotation (§3.1). Margin on services only (débours excluded, KB §6.7).",
    module: "MOD-27",
    status: "ready",
    columns: [
      "File",
      "Status",
      "Margin %",
      "Price",
      "Cost",
      "Created",
    ],
    actions: [
      "New simulation",
      "Link costing",
      "Save and submit",
      "Approve",
      "Reject",
      "Create quotation",
    ],
  },
  {
    path: "commercial/extra-charge-simulation",
    area: "Commercial",
    title: "Extra-charge simulation",
    purpose:
      "Five-family demurrage/detention workbench per FILE (§3.2): pick the operations file and the containers/ATA/shipping line prefill; Rate Configuration lives ON the screen and persists; saved simulations re-apply.",
    module: "MOD-28",
    status: "ready",
    columns: [
      "Simulated",
      "Shipping line",
      "Containers",
      "ATA → gate-out",
      "Total HT",
      "Total TTC",
    ],
    actions: ["Save simulation", "Rate configuration", "Re-apply"],
  },
  {
    path: "commercial/pricing-variance",
    area: "Commercial",
    title: "Pricing variance",
    purpose:
      "Derived projection over each file's reconciliation: quote-vs-actual as an R/Y/G flag. Sales sees the flag + quote; only Finance sees cost and the per-line drill.",
    module: "MOD-56",
    status: "ready",
    columns: [
      "File",
      "Quoted (HT)",
      "Margin %",
      "Flag",
      "Reconciliation",
      "As of",
    ],
    actions: [],
  },

  /* ───────────────────────────── Sales / CRM ─────────────────────────────
   * BUILT (session 6): sales/leads + sales/meetings are live pages in
   * features/sales/pages.tsx (no longer <Planned/>). Inbound intake is folded
   * into the Leads screen as a tab; /sales/inbound-intake redirects there.
   * These specs are retained as the build-map source of record. */
  {
    path: "sales/leads",
    area: "Sales & CRM",
    title: "Leads & intake",
    purpose:
      "BUILT. Sales lead capture and qualification, with inbound enquiry intake folded in as a tab — the top of the funnel.",
    module: "sales/lead",
    status: "ready",
    tabs: [
      {
        label: "Leads",
        columns: ["Name", "Company", "Source", "Status", "Owner", "Created"],
        actions: ["Capture lead", "Advance", "Convert to client"],
      },
      {
        label: "Inbound intake",
        columns: ["Contact", "Subject", "Channel", "Status", "Received"],
        actions: ["Triage"],
      },
    ],
  },
  {
    path: "sales/inbound-intake",
    area: "Sales & CRM",
    title: "Inbound intake",
    purpose:
      "Contact enquiries captured from the website/email, triaged into leads. A partnership offer is an enquiry of type Partnership.",
    module: "sales/inbound_intake",
    status: "ready",
    tabs: [
      {
        label: "Enquiries",
        columns: ["Contact", "Subject", "Channel", "Status", "Received"],
        actions: ["Triage → lead"],
      },
    ],
  },
  {
    path: "sales/meetings",
    area: "Sales & CRM",
    title: "Meetings",
    purpose:
      "Meeting scheduling and minutes against a lead or client — the CRM activity log.",
    module: "sales/meeting",
    status: "ready",
    columns: ["Title", "With", "Date", "Owner", "Notes"],
    actions: ["Schedule meeting", "Add minutes"],
  },
  {
    path: "sales/success-stories",
    area: "Sales & CRM",
    title: "Success stories",
    purpose:
      "Portfolio case studies — AI-drafted from an operations file, signed off, then published.",
    module: "sales/success_story",
    status: "ready",
    columns: ["Title", "Client", "Status", "Published"],
    actions: ["Draft with AI", "Publish"],
  },

  /* ───────────────────────────── Operations ───────────────────────────── */
  {
    path: "operations/files",
    area: "Operations",
    title: "Operations files",
    purpose:
      "The freight-forwarding file is the operational hub — milestones, transit orders and delivery notes hang off it.",
    module: "operations/operations_file",
    status: "ready",
    tabs: [
      {
        label: "Files",
        columns: ["Ref", "Client", "Service", "Status", "Opened"],
        actions: ["Open file", "Advance"],
      },
      {
        label: "Milestones",
        columns: ["Milestone", "Due", "Owner", "Status"],
        actions: ["Add milestone", "Complete"],
      },
      {
        label: "Transit orders",
        columns: ["Ref", "Mode", "Carrier", "Status"],
        actions: ["New transit order"],
      },
      {
        label: "Delivery notes",
        columns: ["Ref", "Consignee", "Status", "Date"],
        actions: ["New delivery note"],
      },
    ],
  },
  {
    path: "operations/milestones",
    area: "Operations",
    title: "Milestones",
    purpose:
      "Shipment milestones across all operations files — the operational timeline / SLA tracker.",
    module: "operations/milestone",
    status: "ready",
    columns: ["File", "Milestone", "Due", "Owner", "Status"],
    actions: ["Add milestone", "Complete"],
  },
  {
    path: "master/service-types",
    area: "Master data",
    title: "Service types",
    purpose:
      "The tenant's own service taxonomy (services as DATA, not code) with a per-service 360°: milestone templates, applicable financial dictionary lines, operations files, margin sims, invoices and money rollup. Backend module still lives under operations and rides MOD-29 — this is a Master Data UI regrouping.",
    module: "operations/service_type",
    status: "ready",
    columns: ["Service", "Territory", "Milestones", "Status"],
    actions: ["New service type", "Publish milestone template", "Archive"],
  },
  {
    path: "operations/transit-orders",
    area: "Operations",
    title: "Transit orders",
    purpose:
      "Transport instructions to carriers — own register, also surfaced as a tab on the operations file.",
    module: "operations/transit_order",
    status: "ready",
    columns: ["Ref", "File", "Mode", "Carrier", "Status", "Created"],
    actions: ["New transit order"],
  },
  {
    path: "operations/delivery-notes",
    area: "Operations",
    title: "Delivery notes",
    purpose:
      "Proof-of-delivery documents — own register, also surfaced as a tab on the operations file.",
    module: "operations/delivery_note",
    status: "ready",
    columns: ["Ref", "File", "Consignee", "Status", "Date"],
    actions: ["New delivery note"],
  },

  /* ───────────────────────────── Procurement ───────────────────────────── */
  {
    path: "procurement/purchase-requests",
    area: "Procurement",
    title: "Purchase requests",
    purpose:
      "Internal purchase requisitions with their own approval workflow — the start of procure-to-pay.",
    module: "procurement/purchase_request",
    status: "ready",
    columns: ["Ref", "Requester", "Department", "Status", "Amount", "Date"],
    actions: ["New request", "Submit", "Approve"],
  },
  {
    path: "procurement/purchase-orders",
    area: "Procurement",
    title: "Purchase orders",
    purpose:
      "Supplier POs raised from approved requests — the commitment leg of procure-to-pay.",
    module: "procurement/purchase_order",
    status: "ready",
    columns: ["Ref", "Supplier", "Status", "Total", "Date"],
    actions: ["New PO", "Approve", "Send"],
  },
  {
    path: "procurement/goods-received",
    area: "Procurement",
    title: "Goods received (GRN)",
    purpose:
      "Goods-receipt notes against a PO — the delivery leg feeding the three-way match.",
    module: "procurement/goods_received",
    status: "ready",
    columns: ["Ref", "PO", "Received by", "Status", "Date"],
    actions: ["Record GRN"],
  },
  {
    path: "procurement/supplier-invoices",
    area: "Procurement",
    title: "Supplier invoices",
    purpose:
      "AP invoices with a PR↔PO↔GRN↔invoice three-way match, WHT handling, and GL posting (KB §8.5).",
    module: "procurement/supplier_invoice",
    status: "ready",
    tabs: [
      {
        label: "Invoices",
        columns: ["Ref", "Supplier", "Amount", "WHT", "Status", "Date"],
        actions: ["New invoice", "Post"],
      },
      {
        label: "Three-way match",
        columns: ["Document", "PR", "PO", "GRN", "Match"],
      },
    ],
  },

  /* ───────────────────────────── Costing ───────────────────────────── */
  {
    path: "costing/costing",
    area: "Costing",
    title: "Operations file costing",
    purpose:
      "Job-costing sheet per operations file — budget, HT / VAT / TTC (débours pass-through, §6.7). No margin: pricing lives in the margin simulator and the quotation (§2.2).",
    module: "MOD-46",
    status: "ready",
    tabs: [
      {
        label: "Costing sheet",
        columns: ["File", "Budget", "Total (HT/VAT/TTC)", "Status"],
        actions: ["New costing", "Validate", "Approve"],
      },
      {
        label: "Cost tracking",
        columns: ["Line", "Budget", "Actual", "Variance"],
      },
    ],
  },
  {
    path: "costing/cost-tracking",
    area: "Costing",
    title: "Cost tracking",
    purpose:
      "The legacy's three tabs on OUR data model (§3.4): Summary & balance (portfolio + master-ledger matrix, columns derived from the dictionary, Export), Actual costs (per-file entries + one-transaction multi-line sheet), Advances received (per FILE — owner-decided — with optional per-item earmarks).",
    module: "MOD-47",
    status: "ready",
    tabs: [
      {
        label: "Summary & balance",
        columns: ["File", "…item columns…", "TOTAL SPEND", "Advance", "TOTAL BALANCE"],
        actions: ["Export"],
      },
      {
        label: "Actual costs",
        columns: ["Item", "Category", "Date", "Amount"],
        actions: ["Record costs (sheet)"],
      },
      {
        label: "Advances received",
        columns: ["Amount", "Received", "Applied", "Earmarks"],
        actions: ["Earmark to item"],
      },
    ],
  },
  {
    path: "costing/reconciliation",
    area: "Costing",
    title: "Reconciliation",
    purpose:
      "Quoted vs budget vs actual per file (§2.1 merged record) — three questions in sequence with the offending line visible; débours stay out of the variance.",
    module: "MOD-47",
    status: "ready",
    columns: ["Item", "Budget (HT)", "Actual (HT)", "Variance", "Provenance", "Proof"],
    actions: ["Draft reconciliation", "Submit", "Validate", "Reject"],
  },
  {
    path: "costing/cash-requests",
    area: "Costing",
    title: "Cash requests",
    purpose:
      "Disbursement requests with their own approval + justification cycle (issues a régie advance). §3.5: disbursement method (CASH/BANK/CHEQUE/MOMO) with its conditional fields, per-line VAT + Just.-req flag, TOTAL PAYABLE, and the voucher's VALIDATED BY / APPROVED BY / RECEIVED BY signature blocks.",
    module: "MOD-49",
    status: "ready",
    columns: ["Ref", "Requester", "Method", "Amount", "Status", "Date"],
    actions: ["New request", "Submit", "Approve", "Disburse", "Justify"],
  },
  {
    path: "costing/regie",
    area: "Costing",
    title: "Régie d'avances",
    purpose:
      "Cash-advance register — issue advances to holders, age unjustified ones back to receivable (KB §6.8).",
    module: "MOD-49",
    status: "ready",
    columns: ["Holder", "Advance", "Justified", "Outstanding", "Status"],
    actions: ["Issue advance", "Age advances"],
  },

  /* ───────────────────────────── Finance (new) ───────────────────────────── */
  {
    path: "finance/debt",
    area: "Finance",
    title: "Financing & debt",
    purpose:
      "Loans from banks/directors/third parties — engagements, drawdowns, repayments and outstanding balance. BE basePath /financing (full CRUD + drawdown/repay).",
    module: "MOD-53",
    status: "ready",
    columns: ["Lender", "Type", "Principal", "Outstanding", "Rate", "Status"],
    actions: ["Record engagement", "Drawdown", "Repay"],
  },

  /* ───────────────────────────── Master data ───────────────────────────── */
  {
    path: "master/clients",
    area: "Master data",
    title: "Clients",
    purpose:
      "Client master — the customer registry referenced across sales, operations and receivables.",
    module: "master/client_master",
    status: "ready",
    columns: ["Code", "Name", "NIU", "Segment", "Status"],
    actions: ["New client"],
  },
  {
    path: "master/suppliers",
    area: "Master data",
    title: "Suppliers",
    purpose:
      "Supplier master — the vendor registry referenced across procurement and payables.",
    module: "master/supplier_master",
    status: "ready",
    columns: ["Code", "Name", "NIU", "Category", "Status"],
    actions: ["New supplier"],
  },
  {
    path: "master/corporate-entities",
    area: "Master data",
    title: "Corporate entities",
    purpose:
      "The legal entities the tenant operates — used by treasury, tax and document numbering.",
    module: "MOD-01",
    status: "ready",
    columns: ["Code", "Legal name", "NIU", "RCCM", "Country", "Status"],
    actions: ["New entity", "Activate"],
  },
  {
    path: "master/expense-rates",
    area: "Master data",
    title: "Expense rates",
    purpose:
      "Rate cards per financial dictionary item — scoped to a shipping line, airline or authority, and by container type — read by costing and the extra-charges simulator.",
    module: "master/expense_rate",
    status: "ready",
    columns: [
      "Item",
      "Carrier / authority",
      "Container type",
      "Rate",
      "Effective from",
    ],
    actions: ["Set rate", "Add carrier"],
  },
  {
    path: "master/financial-dictionary",
    area: "Master data",
    title: "Financial dictionary",
    purpose:
      "Business term → account/mapping lookups that drive account determination and reporting labels.",
    module: "master/financial_dictionary",
    status: "ready",
    columns: ["Term", "Account", "Mapping", "Notes"],
    actions: ["New entry"],
  },

  /* ───────────────────────────── Vault ───────────────────────────── */
  {
    path: "vault/documents",
    area: "Vault",
    title: "Document vault",
    purpose:
      "Central document store with hashes for tamper-evidence. Read-only today — upload/delete are a BE gap.",
    module: "vault/document_vault",
    status: "readonly",
    tabs: [
      {
        label: "Documents",
        columns: ["Name", "Type", "Entity", "Uploaded", "Hash"],
        actions: ["Upload"],
      },
      {
        label: "Signatures",
        columns: ["Document", "Signer", "Status", "Signed at"],
        actions: ["Request signature"],
      },
    ],
  },
  {
    path: "vault/signatures",
    area: "Vault",
    title: "Document signatures",
    purpose: "E-signature requests and their status against vault documents.",
    module: "vault/document_signature",
    status: "partial",
    columns: ["Document", "Signer", "Status", "Requested", "Signed at"],
    actions: ["Request signature"],
  },
  {
    path: "vault/compliance-flags",
    area: "Vault",
    title: "Compliance flags",
    purpose:
      "Compliance issues raised against entities and operations files, with severity and resolution tracking.",
    module: "vault/compliance_flag",
    status: "ready",
    columns: ["Entity", "Flag", "Severity", "Raised", "Status"],
    actions: ["Raise flag", "Resolve"],
  },
  {
    path: "vault/reports",
    area: "Vault",
    title: "Reports",
    purpose:
      "The reporting catalogue — run OHADA statements and operational reports, save and pin them to the dashboard.",
    module: "MOD-63",
    status: "ready",
    tabs: [
      {
        label: "Catalogue",
        columns: ["Report", "Description", "Run"],
        actions: ["Run report"],
      },
      {
        label: "Saved",
        columns: ["Name", "Report", "Owner", "Created"],
        actions: ["Save current"],
      },
      { label: "Dashboard tiles", columns: ["Tile", "Position", "Visible"] },
    ],
  },

  /* ───────────────────────────── Comms ───────────────────────────── */
  {
    path: "comms",
    area: "Communication",
    title: "Smart Comms",
    purpose:
      "Corporate messaging — channels (department/project/file/client), DMs, presence, certified export.",
    module: "smartcomm",
    status: "ready",
    tabs: [
      {
        label: "Channels",
        columns: ["Channel", "Type", "Members", "Unread", "Last activity"],
        actions: ["New channel"],
      },
      {
        label: "Direct",
        columns: ["With", "Unread", "Last activity"],
        actions: ["New message"],
      },
    ],
  },

  /* ───────────────────────────── Settings & Admin ───────────────────────────── */
  {
    path: "settings/catalogue",
    area: "Settings",
    title: "Module catalogue",
    purpose:
      "The module registry that feeds the permission grant-matrix. Read-only reference.",
    module: "MOD-67",
    status: "readonly",
    columns: ["Module", "Group", "Code", "Sort"],
  },
  {
    path: "settings/business-setup",
    area: "Settings",
    title: "Business setup",
    purpose:
      "Company profile, financial identity (NIU/RCCM), fiscal year and operational policies per corporate entity.",
    module: "MOD-01",
    status: "partial",
    tabs: [
      { label: "Profile", columns: ["Field", "Value"], actions: ["Edit"] },
      {
        label: "Financial identity",
        columns: ["Field", "Value"],
        actions: ["Edit"],
      },
      { label: "Fiscal year", columns: ["Field", "Value"], actions: ["Edit"] },
      { label: "Policies", columns: ["Policy", "Value"], actions: ["Edit"] },
    ],
  },
  {
    path: "settings/business-policies",
    area: "Settings",
    title: "Business policies",
    purpose:
      "Privacy, refund, QMS, terms and similar policy documents. No backend endpoint yet — BE dev to build.",
    module: "—",
    status: "none",
    columns: ["Policy", "Version", "Effective", "Updated"],
    actions: ["New policy"],
  },
  {
    path: "settings/custom-fields",
    area: "Settings",
    title: "Custom fields",
    purpose:
      "Per-entity custom field definitions. No backend endpoint yet — BE dev to build.",
    module: "—",
    status: "none",
    columns: ["Entity", "Field", "Type", "Required", "Default"],
    actions: ["New field"],
  },
  {
    path: "settings/factory-languages",
    area: "Settings",
    title: "Factory languages",
    purpose:
      "No-code translation manager for factory screens (FR/EN). No backend endpoint yet — BE dev to build.",
    module: "—",
    status: "none",
    columns: ["Key", "Screen", "FR", "EN"],
    actions: ["Add translation"],
  },
  {
    path: "settings/document-templates",
    area: "Settings",
    title: "Document templates",
    purpose:
      "Invoice/PO/receipt/contract letterhead templates. Only milestone/smartcomm templates exist today — BE gap.",
    module: "—",
    status: "none",
    columns: ["Template", "Type", "Entity", "Updated"],
    actions: ["New template"],
  },
  {
    path: "settings/help-center",
    area: "Settings",
    title: "Help center",
    purpose:
      "In-app guides and FAQs. No backend endpoint yet — BE dev to build (or static content).",
    module: "—",
    status: "none",
    columns: ["Guide", "Category", "Updated"],
  },
  {
    path: "portal/access",
    area: "Settings",
    title: "Portal access",
    purpose:
      "Grant scoped external access — clients see their files and invoices, investors a board terminal, auditors a time-boxed view.",
    module: "portal",
    status: "ready",
    tabs: [
      {
        label: "Grants",
        columns: ["Party", "Type", "Scope", "Expires", "Status"],
        actions: ["Grant access", "Revoke"],
      },
      {
        label: "Client view",
        columns: ["File", "Invoices", "Receivables ageing"],
      },
      {
        label: "Investor terminal",
        columns: ["Income statement", "Cash position"],
      },
    ],
  },

  /* ───────────────────────────── People & HR ───────────────────────────── */
  {
    path: "hr/employees",
    area: "People & HR",
    title: "Employees",
    purpose:
      "Employee profile 360 — record + HR history (contracts, payslips, attendance, leave, appraisals) with active/suspend lifecycle.",
    module: "MOD-16",
    status: "ready",
  },
  {
    path: "hr/payroll",
    area: "People & HR",
    title: "Payroll",
    purpose:
      "Run workstation — OPEN → Compute → Submit → Approve → Validate (posts GL) → Disburse, with segregation of duties.",
    module: "MOD-17",
    status: "ready",
  },
  {
    path: "hr/vacancies",
    area: "People & HR",
    title: "Vacancies",
    purpose:
      "Recruitment kanban — applicant pipeline across stages, with a DRAFT → OPEN → CLOSED vacancy head.",
    module: "MOD-18",
    status: "ready",
  },
  {
    path: "hr/contracts",
    area: "People & HR",
    title: "Contracts",
    purpose:
      "Contract lifecycle — issue a contract and move it DRAFT → ISSUED → SIGNED → ENDED.",
    module: "MOD-19",
    status: "ready",
  },
  {
    path: "hr/appraisals",
    area: "People & HR",
    title: "Appraisals",
    purpose:
      "Performance review + reward — score KPIs and recommend a performance reward that feeds the next payroll run.",
    module: "MOD-20",
    status: "ready",
  },
  {
    path: "hr/attendance",
    area: "People & HR",
    title: "Attendance",
    purpose:
      "Time-clock manager view — the day's geofenced clock-ins with lateness + on-site status, absences and worksite geofences.",
    module: "MOD-21",
    status: "ready",
  },
  {
    path: "hr/leave",
    area: "People & HR",
    title: "Leave & allowances",
    purpose:
      "Request queue — leave / advance / mission requests come in REQUESTED and are decided once (approve / reject); balances.",
    module: "MOD-15",
    status: "ready",
  },
  {
    path: "hr/trainings",
    area: "People & HR",
    title: "Trainings",
    purpose:
      "Session + roster — schedule a session (SCHEDULED → DONE | CANCELLED) and manage its attendance roster.",
    module: "MOD-22",
    status: "ready",
  },

  /* ───────────────────────────── Fleet & Vehicles ───────────────────────────── */
  {
    path: "fleet/vehicles",
    area: "Fleet & Vehicles",
    title: "Vehicles",
    purpose:
      "Vehicle 360 — registry card + status ladder (Active ⇄ Inactive → Disposed) and maintenance / dispatch / compliance / fuel / incident history.",
    module: "MOD-23",
    status: "ready",
  },
  {
    path: "fleet/compliance",
    area: "Fleet & Vehicles",
    title: "Vehicle compliance",
    purpose:
      "Expiry board — insurance and visite-technique records flagged valid / due-soon / expired, with one-click Renew.",
    module: "MOD-23",
    status: "ready",
  },
  {
    path: "fleet/work-orders",
    area: "Fleet & Vehicles",
    title: "Work orders",
    purpose:
      "Maintenance workstation — OPEN → IN_PROGRESS → DONE with parts logged line by line and cost rolled up.",
    module: "MOD-24",
    status: "ready",
  },
  {
    path: "fleet/dispatch",
    area: "Fleet & Vehicles",
    title: "Dispatch",
    purpose:
      "Dispatch board — assign vehicle + driver, then check out / check in (odometer) through ASSIGNED → OUT → RETURNED.",
    module: "MOD-24",
    status: "ready",
  },
  {
    path: "fleet/fuel",
    area: "Fleet & Vehicles",
    title: "Fuel log",
    purpose:
      "Fuel capture + efficiency — log fills (odometer-guarded) and a vehicle's L/100km consumption stats.",
    module: "MOD-24",
    status: "ready",
  },
  {
    path: "fleet/drivers",
    area: "Fleet & Vehicles",
    title: "Driver licences",
    purpose:
      "Licence expiry board — driver licences and certs flagged valid / due-soon / expired, with one-click Renew.",
    module: "MOD-23",
    status: "ready",
  },
  {
    path: "fleet/incidents",
    area: "Fleet & Vehicles",
    title: "Incidents",
    purpose:
      "Incident workflow — report an incident against a vehicle/driver and move it OPEN → UNDER_REVIEW → CLOSED (claims attach to a reviewed incident).",
    module: "MOD-24",
    status: "ready",
  },

  /* ───────────────────────────── Warehouse / WMS ───────────────────────────── */
  {
    path: "wms/locations",
    area: "Warehouse",
    title: "Locations",
    purpose:
      "Location 360 — slots grouped by zone; open one for its stock, parked equipment, cycle-count history and capacity utilisation.",
    module: "MOD-25",
    status: "ready",
  },
  {
    path: "wms/inventory",
    area: "Warehouse",
    title: "Inventory",
    purpose:
      "Stock ledger — on-hand by item/location with Move (receive / issue / transfer / adjust), state transitions and the append-only movement journal.",
    module: "MOD-25",
    status: "ready",
  },
  {
    path: "wms/inbound",
    area: "Warehouse",
    title: "Inbound / GRN",
    purpose:
      "Receiving + QA gate — a goods-received note opens on HOLD; QA passes it (choosing putaway) or rejects it.",
    module: "MOD-25",
    status: "ready",
  },
  {
    path: "wms/outbound",
    area: "Warehouse",
    title: "Outbound",
    purpose:
      "Pick / pack / dispatch workstation — CREATED → Picking → Packed → Dispatched with lines picked and packed item by item.",
    module: "MOD-25",
    status: "ready",
  },
  {
    path: "wms/equipment",
    area: "Warehouse",
    title: "Equipment",
    purpose:
      "Allocation board — handling equipment grouped by status; check out to an operator, return, send to maintenance or retire.",
    module: "MOD-25",
    status: "ready",
  },
  {
    path: "wms/cycle-counts",
    area: "Warehouse",
    title: "Cycle counts",
    purpose:
      "Count sheet — pick a location, count each item against expected on-hand, see variance live, submit (a discrepancy raises the reconciliation).",
    module: "MOD-25",
    status: "ready",
  },
];

export const SPECS_BY_PATH: Record<string, ScreenSpec> = SPECS.reduce(
  (acc, s) => {
    acc[s.path] = s;
    return acc;
  },
  {} as Record<string, ScreenSpec>,
);
