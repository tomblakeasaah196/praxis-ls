"use strict";
/** The door picker's shapes live in @praxis/shared schemas/door-place.js; this turns a parse failure into the API's 422. */
const { z } = require("zod");
const { doorPlaceSchemas } = require("@praxis/shared");
const { body, query } = require("../../../shared/http/validate");

const { pin, fileContacts, confirm, knownQuery, searchQuery } = doorPlaceSchemas;
// On the assistant's path the file travels in the payload.
const aiFileContacts = fileContacts.extend({ dossier_id: z.string().guid() });

module.exports = {
  pin: body(pin),
  fileContacts: body(fileContacts),
  confirm: body(confirm),
  known: query(knownQuery),
  search: query(searchQuery),
  schemas: { pin, fileContacts, confirm, knownQuery, searchQuery, aiFileContacts },
};
