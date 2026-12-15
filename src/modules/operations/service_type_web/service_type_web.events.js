/**
 * Service-type web profiles (guide §4.5 — rides the service-type module key).
 *
 * MODULE KEY: MOD-80, the website's own permission (D1, 15/12/2026). It rode
 * MOD-29 "Operations: Files", which handed every Operations user the public
 * face of each service; the service type itself is MOD-79.
 *
 * `feature: "website"` (the commercial switch) is a SEPARATE concern —
 * `requireFeature` is mounted on the public router, and the admin web routes
 * are mounted inside the service-type router which is gated on
 * `feature: "operations"`. Both halves gate on the same MOD-80 permission.
 */
"use strict";

module.exports = {
  MODULE: "MOD-80",
  CREATED: "service_type_web.profile_created",
  UPDATED: "service_type_web.profile_updated",
  PUBLISHED: "service_type_web.profile_published",
  UNPUBLISHED: "service_type_web.profile_unpublished",
  MEDIA_ADDED: "service_type_web.media_added",
  MEDIA_REMOVED: "service_type_web.media_removed",
  FAQ_UPDATED: "service_type_web.faq_updated",
  RELATED_UPDATED: "service_type_web.related_updated",
  GROUP_CREATED: "service_type_web.group_created",
  GROUP_UPDATED: "service_type_web.group_updated",
  GROUP_DELETED: "service_type_web.group_deleted",
  // 14640 — a website service's member types and the quote routing rules.
  MEMBERS_UPDATED: "service_type_web.members_updated",
  ROUTING_UPDATED: "service_type_web.routing_updated",
};
