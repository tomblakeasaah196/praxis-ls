"use strict";
/**
 * Shipment-detail field sets — the form a service type asks for.
 *
 * MODULE KEY: **MOD-79** (Master Data: Service Types), like `service_type`
 * itself since USR-02 (10/12/2026): the form a service type asks for is part
 * of the service type, and changing it changes every new file of that type.
 *
 * Publishing is audited separately from editing a draft. Editing a draft
 * changes nothing anybody sees; publishing changes the form every new file of
 * that service type will be created against, which is the event worth finding
 * in an audit trail six months later.
 */
module.exports = {
  MODULE: "MOD-79",
  SET_CREATED: "service_type_field_set.created",
  SET_PUBLISHED: "service_type_field_set.published",
  SET_UPDATED: "service_type_field_set.updated",
  FIELD_ADDED: "service_type_field.added",
  FIELD_UPDATED: "service_type_field.updated",
  FIELD_REMOVED: "service_type_field.removed",
  CONTAINERS_CONFIGURED: "service_type.containers_configured",
};
