"use strict";
/**
 * Discipline cases (MOD-71, tracker I-07): reads only. Every write stays with
 * the record it changes: hr_query (raise, answer, close) and hr_sanction
 * (sanction, issue, drop, approve, decline, lift).
 *
 * Two things belong to the person and not to a case, and live here: whether they
 * are ever asked about lateness (hr_discipline.exemption), and the morning run.
 */
const repo = require("./hr_discipline.repo");
const exemption = require("./hr_discipline.exemption");
const sanctions = require("../hr_sanction/hr_sanction.service");

/**
 * Once a day, for one company and one data environment: suspensions whose last
 * day has passed are over, and nothing waits on somebody who is never asked
 * about lateness. Safe to repeat: what is already settled is not found.
 */
async function morning(client) {
  const ended = await sanctions.endSuspensions(client);
  return { ended, ...(await exemption.settleExempt(client)) };
}

module.exports = {
  list: (client, q) => repo.list(client, q),
  summary: (client, q) => repo.summary(client, q),
  exemption: (client, employeeId) => exemption.get(client, employeeId),
  setExemption: (client, args) => exemption.set(client, args),
  morning,
};
