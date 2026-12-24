"use strict";
/** Costing requests (ENG-04): audited and emitted under the queue's module, Costing. */
module.exports = {
  MODULE: "MOD-46",
  /** Who may price a costing: the officers the queue assigns. */
  COSTING_MODULE: "MOD-46",
  /** Who may ask for one: whoever works the request on its lead. */
  SALES_MODULE: "MOD-20",
  /** Who may give someone the right to price: whoever approves access. */
  ACCESS_MODULE: "MOD-67",
  REQUESTED: "costing_request.requested",
  ASSIGNED: "costing_request.assigned",
  STARTED: "costing_request.started",
  REMINDED: "costing_request.reminded",
  PRICED: "costing_request.priced",
  CANCELLED: "costing_request.cancelled",
};
