"use strict";
/**
 * The KPIs Praxis ships: the company default every tenant starts with
 * (migration 15470) and one set for each common role in a logistics and
 * services company.
 *
 * Shared because two sides need the same list. The API proposes a role's KPIs
 * from it (hr/appraisal/appraisal.roles.js), and the client says a name that is
 * on it in the reader's language: a KPI Praxis wrote is translated, one a
 * company typed stays as typed (client/src/features/hr/kpi-names.ts). A KPI
 * added here needs its French in the same change (kpi-names.test.ts).
 *
 * Named `exports.x =` (not `module.exports = {}`): see index.js.
 */

const P = (weight) => ({ metric: "Punctuality", kind: "numeric", target_value: 95, target_unit: "percent", auto_source: "attendance_punctuality", weight });
const A = (weight) => ({ metric: "Attendance", kind: "numeric", target_value: 98, target_unit: "percent", auto_source: "attendance_absence", weight });
const C = (weight) => ({ metric: "Conduct", kind: "numeric", target_value: 0, target_unit: "count", auto_source: "rule_breaches", weight });
const N = (metric, value, unit, weight, source = null) => ({ metric, kind: "numeric", target_value: value, target_unit: unit, auto_source: source, weight });
const T = (metric, words, weight) => ({ metric, kind: "text", target_text: words, weight });

/** The roles. `also` are other names the same role goes by. Weights add up to 100 on each (a test pins it). */
const ROLES = [
  {
    name: "Accountant",
    also: ["Accounting Officer", "Accounts Assistant", "Bookkeeper", "Accounts Officer"],
    lines: [
      N("Books closed after month end", 5, "days", 25),
      N("Accounts reconciled", 100, "percent", 20),
      T("Accuracy of entries", "Entries are right first time, with their supporting documents filed.", 25),
      T("Tax and statutory filings", "Every return is filed and paid by its deadline.", 20),
      P(10),
    ],
  },
  {
    name: "Finance Manager",
    also: ["Head of Finance", "Finance Director", "Chief Financial Officer", "Financial Controller"],
    lines: [
      N("Monthly accounts delivered", 10, "days", 20),
      N("Client payments collected on time", 85, "percent", 20),
      N("Cash forecast accuracy", 90, "percent", 20),
      T("Budget control", "Spending stays within the approved budget, and every variance is explained.", 20),
      T("Team leadership", "The finance team is organised, trained and meets its deadlines.", 20),
    ],
  },
  {
    name: "Operations Officer",
    also: ["Operations Assistant", "Operations Coordinator", "Logistics Officer", "Logistics Coordinator"],
    lines: [
      N("Shipments delivered on time", 95, "percent", 30),
      N("Documents complete and correct", 98, "percent", 20),
      T("Client updates", "Clients hear about every delay before they have to ask.", 20),
      P(15),
      C(15),
    ],
  },
  {
    name: "Operations Manager",
    also: ["Head of Operations", "Logistics Manager", "Operations Director"],
    lines: [
      N("Shipments delivered on time", 95, "percent", 25),
      N("Complaints resolved within a week", 90, "percent", 20),
      N("Cost per shipment within budget", 100, "percent", 20),
      T("Process improvement", "Recurring problems are found, fixed and written into the procedure.", 20),
      T("Team leadership", "The operations team knows its priorities and is trained for them.", 15),
    ],
  },
  {
    name: "Managing Director",
    also: ["General Manager", "Chief Executive Officer", "CEO", "Country Manager", "Director"],
    lines: [
      N("Revenue against budget", 100, "percent", 30),
      N("Profit margin", 15, "percent", 20),
      T("Strategy delivered", "The year's plan is delivered, and the owners are kept informed.", 20),
      T("Key clients kept", "Key clients are retained and their complaints are resolved quickly.", 15),
      T("Leadership", "Managers have clear objectives and are developed.", 15),
    ],
  },
  {
    name: "Sales Executive",
    also: ["Sales Representative", "Sales Officer", "Business Development Officer", "Business Development Manager", "Account Manager", "Sales Manager"],
    lines: [
      N("Prospects gained", 20, "count", 30, "crm_prospects_gained"),
      N("Prospects turned into clients", 5, "count", 30, "crm_prospects_converted"),
      T("Pipeline follow up", "Every open prospect has a next step with a date.", 20),
      T("Client relationships", "Existing clients are visited and kept informed.", 10),
      P(10),
    ],
  },
  {
    name: "Customer Service Officer",
    also: ["Customer Care Officer", "Customer Service Representative", "Client Service Officer", "Customer Care Agent"],
    lines: [
      N("Enquiries answered the same day", 95, "percent", 25),
      N("First response time", 1, "hours", 20),
      N("Complaints resolved", 90, "percent", 25),
      T("Courtesy and clarity", "Clients are answered politely, clearly and with the facts.", 15),
      P(15),
    ],
  },
  {
    name: "Driver",
    also: ["Delivery Driver", "Truck Driver", "Chauffeur", "Dispatch Rider"],
    lines: [
      N("Deliveries on time", 95, "percent", 30),
      N("Accidents and incidents", 0, "count", 20),
      T("Vehicle checks", "The daily vehicle check is done and logged before each trip.", 20),
      P(15),
      C(15),
    ],
  },
  {
    name: "Warehouse Operative",
    also: ["Storekeeper", "Store Keeper", "Warehouse Assistant", "Warehouse Clerk", "Warehouse Supervisor"],
    lines: [
      N("Stock count accuracy", 99, "percent", 30),
      N("Orders picked without error", 98, "percent", 25),
      T("Safety and tidiness", "The work area is safe, clean and organised.", 15),
      P(15),
      C(15),
    ],
  },
  {
    name: "Customs Declarant",
    also: ["Customs Agent", "Clearing Agent", "Customs Officer", "Transit Agent", "Freight Forwarder"],
    lines: [
      N("Declarations cleared without query", 95, "percent", 30),
      N("Average clearance time", 2, "days", 25),
      N("Penalties and fines", 0, "count", 20),
      T("Compliance", "Declarations follow the current customs rules, with every document complete.", 15),
      P(10),
    ],
  },
  {
    name: "HR Officer",
    also: ["Human Resources Officer", "HR Assistant", "HR Manager", "Human Resources Manager"],
    lines: [
      N("Payroll inputs on time", 100, "percent", 25),
      N("Days to fill a vacancy", 30, "days", 20),
      N("Staff records complete", 100, "percent", 20),
      T("Employee relations", "Staff questions are answered quickly and fairly.", 20),
      P(15),
    ],
  },
  {
    name: "IT Support",
    also: ["IT Support Officer", "IT Officer", "IT Technician", "Systems Administrator", "IT Support Technician"],
    lines: [
      N("Tickets resolved in the agreed time", 90, "percent", 30),
      N("First response time", 1, "hours", 20),
      N("System uptime", 99, "percent", 20),
      T("Backups and security", "Backups run and are tested; accounts and devices are kept secure.", 20),
      P(10),
    ],
  },
  {
    name: "Administrative Assistant",
    also: ["Office Assistant", "Administrative Officer", "Secretary", "Receptionist", "Office Manager"],
    lines: [
      N("Tasks completed on time", 95, "percent", 30),
      T("Filing and records", "Documents are filed the same day and can be found by anyone who needs them.", 20),
      T("Visitors and calls", "Visitors and callers are welcomed and passed on promptly.", 20),
      P(15),
      A(15),
    ],
  },
  {
    name: "Procurement Officer",
    also: ["Purchasing Officer", "Buyer", "Procurement Manager"],
    lines: [
      N("Purchase orders issued on time", 95, "percent", 25),
      N("Savings against quotes", 5, "percent", 20),
      N("Purchase files complete", 100, "percent", 20),
      T("Supplier performance", "Suppliers are reviewed and problems are raised with them in writing.", 20),
      P(15),
    ],
  },
];

/** The company default, as migration 15470 seeds it. */
const COMPANY_DEFAULT = [
  P(20),
  A(20),
  C(10),
  T("Quality of Work", "Work is accurate, complete and on time.", 30),
  T("Teamwork and Communication", "Keeps colleagues and clients informed, and helps the team.", 20),
];

/** Every name and every sentence above, once: what a reader may see in their own language. */
const WORDS = new Set([...COMPANY_DEFAULT, ...ROLES.flatMap((r) => r.lines)].flatMap((l) => [l.metric, l.target_text].filter(Boolean)));

exports.ROLES = ROLES;
exports.COMPANY_DEFAULT = COMPANY_DEFAULT;
/** Did Praxis write this KPI's name, or the sentence that says what good looks like? */
exports.isShipped = (text) => WORDS.has(String(text || ""));
exports.WORDS = [...WORDS];
