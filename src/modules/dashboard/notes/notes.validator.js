"use strict";
/**
 * My Notes: the API's adapter onto the shared shapes (`@praxis/shared`
 * schemas/my-note.js), which the window saves with too.
 */
const { myNote } = require("@praxis/shared");
const { body, query } = require("../../../shared/http/validate");

module.exports = { list: query(myNote.list), save: body(myNote.save), star: body(myNote.star) };
