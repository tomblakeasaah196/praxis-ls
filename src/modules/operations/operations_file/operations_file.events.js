"use strict";

const statusChange = (to) => "dossier.status." + String(to).toLowerCase();
module.exports = {
  MODULE: "MOD-29", CREATED: "dossier.created", UPDATED: "dossier.updated", ARCHIVED: "dossier.archived", statusChange,
  // Completed or cancelled (15758): the alert to the people whose work closed with it.
  CLOSED: "dossier.closed",
  // Somebody was put in charge of the file (15764): the alert to them.
  IN_CHARGE: "dossier.in_charge",
  // Its report was downloaded, for us or for the client (OPS-3): audited, nobody is told.
  REPORT: "dossier.report",
};
