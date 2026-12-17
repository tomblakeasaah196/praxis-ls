"use strict";
const service = require("./office_expense.service");
module.exports = {
  entity: "office_expense", ai_writes: false, module_key: "MOD-77", screens: [],
  reads: [
    { key: "list_office_expenses", service: service.list, permission: { module: "MOD-77", action: "view" }, describe: "List office expenses (rent, utilities, supplies…), filterable by status/category/date." },
    { key: "get_office_expense", service: service.get, permission: { module: "MOD-77", action: "view" }, describe: "Get one office expense with its posting state." },
  ],
  // No writes (15530, TRX-34): an office cost is paid by a payment request,
  // raised with draft_cash_request.
  writes: [],
};
