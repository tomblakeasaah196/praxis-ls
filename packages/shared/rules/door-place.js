"use strict";
/**
 * A place of collection or delivery: a door, never a port.
 *
 * Goods are collected at a supplier's warehouse and delivered to a client's yard.
 * The fields that ask for either searched the same list as the port fields, ports
 * first, so "bonaberi" offered the seaport of Douala and nothing else. This file
 * says, in one place, which fields are doors and what may never be offered there.
 * The API, the staff app and the website read it.
 *
 * Pure and dependency-free.
 */
const { fold } = require("./place-search");

/** The dossier columns that hold a door. */
const DOOR_COLUMNS = Object.freeze(["place_receipt", "place_delivery"]);
const DOOR_ROLES = Object.freeze(["COLLECTION", "FINAL_DELIVERY"]);

/** What the catalogue may offer at a door. */
const DOOR_KINDS = Object.freeze(["CITY", "ADDRESS", "WAREHOUSE", "INLAND", "RAIL_TERMINAL", "OTHER"]);
const PORT_KINDS = Object.freeze(["SEAPORT", "AIRPORT"]);

/**
 * Is this field of a service's form a place of collection or delivery?
 *
 * The column decides as well as the role: on a road file the place of delivery is
 * also the DESTINATION. A form that restricts the field to kinds of its own
 * (`ref_kind`) has said what it wants, and keeps the port picker.
 */
function isDoorField(field) {
  if (!field || String(field.ref_kind || "").trim()) return false;
  return DOOR_COLUMNS.includes(field.column_name) || DOOR_ROLES.includes(field.facet_role);
}

/** What a port or an airport is called, when nothing says its kind. */
const PORT_NAME = /^(sea ?port|airport|aeroport|aerodrome|port (autonome|maritime|of|de|d)|grand port|international airport)\b|\b(international airport|sea ?port)$/;
/** These are streets and quarters however they are named: "Rue du Port", "Port-Gentil". */
const NEVER_A_PORT = new Set(["CITY", "WAREHOUSE", "INLAND", "RAIL_TERMINAL"]);

/** Is this place, from the catalogue or from the map search, a port or an airport? */
function isPort(place) {
  if (!place) return false;
  if (PORT_KINDS.includes(place.kind)) return true;
  if (NEVER_A_PORT.has(place.kind) || place.result_type === "street") return false;
  return PORT_NAME.test(fold(place.name));
}

/** What the driver needs at the door, and how long each may be. */
const CONTACT_FIELDS = Object.freeze(["contact_name", "contact_phone", "gate_note"]);
const CONTACT_MAX = Object.freeze({ contact_name: 120, contact_phone: 60, gate_note: 200 });

/** The three answers, trimmed; an empty one is null. */
function contactOf(row) {
  const out = {};
  for (const k of CONTACT_FIELDS) out[k] = String((row && row[k]) || "").trim().slice(0, CONTACT_MAX[k]) || null;
  return out;
}
const hasContact = (row) => CONTACT_FIELDS.some((k) => contactOf(row)[k]);
const sameContact = (a, b) => CONTACT_FIELDS.every((k) => contactOf(a)[k] === contactOf(b)[k]);

module.exports = {
  DOOR_COLUMNS, DOOR_ROLES, DOOR_KINDS, PORT_KINDS, CONTACT_FIELDS, CONTACT_MAX,
  isDoorField, isPort, contactOf, hasContact, sameContact,
};
