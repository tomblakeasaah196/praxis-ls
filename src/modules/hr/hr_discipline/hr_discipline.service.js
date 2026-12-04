"use strict";
/**
 * Discipline cases (MOD-71, tracker I-07): reads only. Every write stays with
 * the record it changes: hr_query (raise, close) and hr_sanction (sanction,
 * approve, decline, lift).
 */
const repo = require("./hr_discipline.repo");

module.exports = {
  list: (client, q) => repo.list(client, q),
  summary: (client) => repo.summary(client),
};
