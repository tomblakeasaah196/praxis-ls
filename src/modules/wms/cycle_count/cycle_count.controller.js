"use strict";
const { makeController } = require("../../../shared/crud/resource");
const { pageOf } = require("../../../shared/records/record-paper");
const service = require("./cycle_count.service");

module.exports = {
  ...makeController(service, "Cycle count"),
  get: pageOf(service.read, "CYCLE_COUNT_SHEET", "Cycle count"),
};
