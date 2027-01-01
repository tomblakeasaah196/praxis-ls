# API reference

**GENERATED — do not edit by hand.** `node scripts/generate-api-docs.js`

Closes API F-25. Derived from `doc/api-contract.json`, which `check-api-contract.js` builds by mounting the real routers — so this cannot drift from the code without CI failing. The previous artefact (a Postman collection) covered 19% of the surface and had already drifted; a hand-written spec would have done the same.

API version: v1.

## The out-of-band request contract

F-25 called this out specifically: none of it was documented anywhere, and a third-party integrator could not derive it from the routes.

| Header | Meaning |
|---|---|
| `Host` | **Selects the tenant.** `<slug>.<app-domain>` reaches that tenant's data. The platform hosts (`localhost`, `api.*`, `admin.*`, the apex) are NOT tenant hosts — a tenant-API request arriving on one now answers `400 WRONG_HOST` (F-4), where it used to answer 500. |
| `X-Praxis-Env: sandbox` | Selects the sandbox schema for BUSINESS data. Honoured only on a tenant that is not live. |
| `X-Request-Id` | Correlation id, echoed on the response and repeated in every error body. Generated if absent; ignored if longer than 64 chars. |
| `Authorization: Bearer <jwt>` | Access token (`typ: "access"`). A refresh or 2FA-pending token presented here is refused. |

**Identity always resolves against the LIVE schema**, whatever `X-Praxis-Env` says — so flipping to sandbox changes which business data you see and never logs you out.

## List, filter, sort

| Parameter | Meaning |
|---|---|
| `limit`, `offset` | Page window. `limit` is clamped to 200 and defaults to 50. |
| `q` | Free-text search, where the resource declares a search column. |
| `sort` | `?sort=created_at` ascending, `?sort=-created_at` descending. **Only columns the resource declares as sortable are accepted**; anything else is `422 INVALID_SORT` rather than silently ignored (F-29). |

Unknown filter keys are refused with `422 UNKNOWN_FILTER` on resources that declare their filterable set (F-28). They used to be dropped silently, so `?stat=OPEN` returned the UNFILTERED list and looked like it had worked.

Every list response carries the pre-`LIMIT` total in `X-Total-Count` (F-26).

## Access tiers

**Not published here yet (API F-23 remains open).** `doc/api-contract.json` records the auth/RBAC middleware attached to each individual route, but nearly every router applies authentication once with `router.use(authMiddleware)`, which does not appear on the route itself. Classifying tiers off those flags produces an answer that is badly wrong (it reports almost the entire surface as public), and a security tier table that lies is worse than none. Deriving it correctly requires resolving router-level middleware in `check-api-contract.js` so that CI and this document share one answer.

What IS true and worth stating: 61 authenticated routes carry no `requirePermission` and are self-scoped by construction (`/notifications/*`, `/workspace`, `/sessions/mine`, `/ai/*`, the seven `/{resource}/mine` endpoints, `/auth/*`), and 10 routes are unauthenticated by design — each reviewed under F-24. Until the tier is machine-derived, `doc/API_CONTRACT_AUDIT.md` §F-23/F-24 is the reference for both lists.

## Routes

Every mounted route, grouped by path prefix.

### `platform/ai-vendors`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/platform/ai-vendors` | — |
| PUT | `/api/platform/ai-vendors/:vendor` | — |
| PUT | `/api/platform/ai-vendors/:vendor/chat-primary` | — |
| POST | `/api/platform/ai-vendors/:vendor/test` | — |
| GET | `/api/platform/ai-vendors/gemini/dictionary-posting-model` | — |
| GET | `/api/platform/ai-vendors/gemini/model-check` | — |

### `platform/audit`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/platform/audit` | — |

### `platform/auth`

| Method | Path | Body validated |
|---|---|---|
| POST | `/api/platform/auth/login` | — |
| POST | `/api/platform/auth/pin/login` | — |
| POST | `/api/platform/auth/refresh` | — |

### `platform/backup-agent`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/platform/backup-agent/catalogue` | — |
| GET | `/api/platform/backup-agent/file` | — |
| GET | `/api/platform/backup-agent/host-settings` | — |
| POST | `/api/platform/backup-agent/report` | — |

### `platform/catalogue`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/platform/catalogue/capabilities` | — |
| GET | `/api/platform/catalogue/features` | — |
| GET | `/api/platform/catalogue/modules` | — |

### `platform/errors`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/platform/errors` | — |
| GET | `/api/platform/errors/:id` | — |
| POST | `/api/platform/errors/:id/explain` | — |
| POST | `/api/platform/errors/:id/reopen` | — |
| POST | `/api/platform/errors/:id/resolve` | — |
| GET | `/api/platform/errors/:id/share` | — |
| GET | `/api/platform/errors/:id/tell-tenant` | — |
| POST | `/api/platform/errors/:id/tell-tenant` | — |
| POST | `/api/platform/errors/brief` | — |
| GET | `/api/platform/errors/export` | — |
| GET | `/api/platform/errors/modules` | — |
| GET | `/api/platform/errors/recent` | — |
| GET | `/api/platform/errors/stats` | — |
| GET | `/api/platform/errors/trends` | — |

### `platform/escalation`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/platform/escalation/log` | — |
| GET | `/api/platform/escalation/rules` | — |
| POST | `/api/platform/escalation/rules` | — |
| DELETE | `/api/platform/escalation/rules/:id` | — |
| PATCH | `/api/platform/escalation/rules/:id` | — |
| PUT | `/api/platform/escalation/rules/:id` | — |
| POST | `/api/platform/escalation/rules/preview` | — |

### `platform/feedback`

| Method | Path | Body validated |
|---|---|---|
| POST | `/api/platform/feedback/drafts` | — |
| GET | `/api/platform/feedback/features` | — |
| GET | `/api/platform/feedback/organisations/:slug/people` | yes |
| GET | `/api/platform/feedback/surveys` | — |
| POST | `/api/platform/feedback/surveys` | — |
| DELETE | `/api/platform/feedback/surveys/:id` | yes |
| GET | `/api/platform/feedback/surveys/:id` | yes |
| PATCH | `/api/platform/feedback/surveys/:id` | yes |
| POST | `/api/platform/feedback/surveys/:id/copy` | yes |
| PATCH | `/api/platform/feedback/surveys/:id/recipients` | yes |
| POST | `/api/platform/feedback/surveys/:id/remind` | yes |
| POST | `/api/platform/feedback/surveys/:id/send` | yes |
| POST | `/api/platform/feedback/surveys/:id/summary` | yes |

### `platform/health`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/platform/health/summary` | — |

### `platform/help-videos`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/platform/help-videos/` | — |
| DELETE | `/api/platform/help-videos/:slug` | — |
| PATCH | `/api/platform/help-videos/:slug` | — |
| GET | `/api/platform/help-videos/:slug/preview` | — |
| POST | `/api/platform/help-videos/:slug/revisions` | — |
| POST | `/api/platform/help-videos/:slug/revisions/:revisionId/finish` | — |
| POST | `/api/platform/help-videos/:slug/revisions/:revisionId/uploads` | — |
| POST | `/api/platform/help-videos/:slug/uploads/:uploadId/finish` | — |
| PUT | `/api/platform/help-videos/:slug/uploads/:uploadId/pieces/:n` | — |
| GET | `/api/platform/help-videos/folders` | — |

### `platform/me`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/platform/me` | — |
| DELETE | `/api/platform/me/avatar` | — |
| GET | `/api/platform/me/avatar` | — |
| POST | `/api/platform/me/avatar` | — |
| DELETE | `/api/platform/me/pin` | — |
| GET | `/api/platform/me/pin` | — |
| PUT | `/api/platform/me/pin` | — |
| GET | `/api/platform/me/profile` | — |
| PATCH | `/api/platform/me/profile` | — |

### `platform/notifications`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/platform/notifications` | — |
| POST | `/api/platform/notifications` | — |
| POST | `/api/platform/notifications/:id/read` | — |
| POST | `/api/platform/notifications/read-all` | — |
| GET | `/api/platform/notifications/unread-count` | — |

### `platform/ops`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/platform/ops/backups` | — |
| POST | `/api/platform/ops/backups` | — |
| POST | `/api/platform/ops/backups/:slug` | — |
| GET | `/api/platform/ops/backups/overview` | — |
| GET | `/api/platform/ops/backups/preflight` | — |
| POST | `/api/platform/ops/backups/prune` | — |
| GET | `/api/platform/ops/backups/runs` | — |
| GET | `/api/platform/ops/backups/wal` | — |
| GET | `/api/platform/ops/comms/calls` | — |
| GET | `/api/platform/ops/comms/canary` | — |
| GET | `/api/platform/ops/deliverability` | — |
| POST | `/api/platform/ops/deliverability/:slug/check` | — |
| GET | `/api/platform/ops/deliverability/:slug/domains/:domain/history` | — |
| GET | `/api/platform/ops/drills` | — |
| POST | `/api/platform/ops/drills` | — |
| POST | `/api/platform/ops/drills/:slug` | — |
| GET | `/api/platform/ops/entitlements` | — |
| PUT | `/api/platform/ops/entitlements/:planId` | — |
| DELETE | `/api/platform/ops/entitlements/:planId/:metric` | — |
| GET | `/api/platform/ops/health` | — |
| GET | `/api/platform/ops/health/:tenantId` | — |
| POST | `/api/platform/ops/health/collect` | — |
| GET | `/api/platform/ops/maintenance` | — |
| POST | `/api/platform/ops/maintenance` | — |
| DELETE | `/api/platform/ops/maintenance/:id` | — |
| GET | `/api/platform/ops/monitoring/brief` | — |
| GET | `/api/platform/ops/monitoring/performance` | — |
| GET | `/api/platform/ops/monitoring/status` | — |
| GET | `/api/platform/ops/monitoring/targets` | — |
| PUT | `/api/platform/ops/monitoring/targets` | — |
| POST | `/api/platform/ops/monitoring/test-alert` | — |
| GET | `/api/platform/ops/objects` | — |
| POST | `/api/platform/ops/objects/:slug/restore` | — |
| POST | `/api/platform/ops/objects/:slug/scan` | — |
| POST | `/api/platform/ops/objects/:slug/sync` | — |
| POST | `/api/platform/ops/restore/:slug` | — |
| POST | `/api/platform/ops/standby/token` | — |
| GET | `/api/platform/ops/support/:ticketId/context` | — |
| GET | `/api/platform/ops/telemetry/:slug` | — |
| GET | `/api/platform/ops/uptime` | — |
| GET | `/api/platform/ops/uptime/incidents` | — |
| POST | `/api/platform/ops/uptime/probe` | — |
| GET | `/api/platform/ops/uptime/targets` | — |
| GET | `/api/platform/ops/usage` | — |
| GET | `/api/platform/ops/usage/:tenantId` | — |
| POST | `/api/platform/ops/usage/measure` | — |
| GET | `/api/platform/ops/usage/metrics` | — |
| GET | `/api/platform/ops/watch-pass` | — |

### `platform/plans`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/platform/plans` | — |
| POST | `/api/platform/plans` | — |
| DELETE | `/api/platform/plans/:id` | — |
| PATCH | `/api/platform/plans/:id` | — |
| GET | `/api/platform/plans/:id/features` | — |
| PUT | `/api/platform/plans/:id/features` | — |

### `platform/purge`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/platform/purge/log` | — |
| GET | `/api/platform/purge/log/:id` | — |
| GET | `/api/platform/purge/log/:id/snapshot` | — |
| GET | `/api/platform/purge/requests` | — |
| POST | `/api/platform/purge/requests` | — |
| GET | `/api/platform/purge/requests/:id` | — |
| POST | `/api/platform/purge/requests/:id/approval-document` | — |
| POST | `/api/platform/purge/requests/:id/cancel` | — |
| POST | `/api/platform/purge/requests/:id/code` | — |
| GET | `/api/platform/purge/requests/:id/files/:docId` | — |
| POST | `/api/platform/purge/requests/:id/resend` | — |
| POST | `/api/platform/purge/requests/:id/run` | — |
| POST | `/api/platform/purge/tenants/:slug/preview` | — |
| GET | `/api/platform/purge/tenants/:slug/search` | — |
| GET | `/api/platform/purge/types` | — |

### `platform/purge-approval`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/platform/purge-approval/:token` | — |
| POST | `/api/platform/purge-approval/:token` | — |

### `platform/push`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/platform/push/key` | — |
| POST | `/api/platform/push/subscribe` | — |
| POST | `/api/platform/push/unsubscribe` | — |

### `platform/reference-library`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/platform/reference-library/` | — |
| POST | `/api/platform/reference-library/` | — |
| DELETE | `/api/platform/reference-library/:documentId` | — |
| GET | `/api/platform/reference-library/:documentId` | — |
| PATCH | `/api/platform/reference-library/:documentId` | — |
| POST | `/api/platform/reference-library/:documentId/editions` | — |
| POST | `/api/platform/reference-library/:documentId/unpublish` | — |
| DELETE | `/api/platform/reference-library/editions/:editionId` | — |
| PATCH | `/api/platform/reference-library/editions/:editionId` | — |
| POST | `/api/platform/reference-library/editions/:editionId/files` | — |
| POST | `/api/platform/reference-library/editions/:editionId/publish` | — |
| DELETE | `/api/platform/reference-library/files/:fileId` | — |
| GET | `/api/platform/reference-library/files/:fileId` | — |
| PATCH | `/api/platform/reference-library/files/:fileId` | — |
| POST | `/api/platform/reference-library/files/:fileId/read` | — |
| POST | `/api/platform/reference-library/files/:fileId/scan` | — |
| POST | `/api/platform/reference-library/uploads/:uploadId/finish` | — |
| PUT | `/api/platform/reference-library/uploads/:uploadId/pieces/:n` | — |

### `platform/roles`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/platform/roles` | — |
| POST | `/api/platform/roles` | — |
| DELETE | `/api/platform/roles/:id` | — |
| PUT | `/api/platform/roles/:id/permissions` | — |

### `platform/settings`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/platform/settings` | — |
| GET | `/api/platform/settings/:section/:key` | — |
| PUT | `/api/platform/settings/:section/:key` | — |
| POST | `/api/platform/settings/:section/:key/test` | — |
| GET | `/api/platform/settings/network/turn/effective` | — |
| POST | `/api/platform/settings/network/turn/rotate` | — |
| POST | `/api/platform/settings/push/vapid/generate` | — |

### `platform/support`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/platform/support/attachments/:id` | — |
| GET | `/api/platform/support/tickets` | — |
| GET | `/api/platform/support/tickets/:id` | — |
| PATCH | `/api/platform/support/tickets/:id` | — |
| POST | `/api/platform/support/tickets/:id/attachments` | — |
| POST | `/api/platform/support/tickets/:id/replies` | — |

### `platform/tenants`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/platform/tenants` | — |
| POST | `/api/platform/tenants` | — |
| GET | `/api/platform/tenants/:slug` | — |
| POST | `/api/platform/tenants/:slug/admin` | — |
| PATCH | `/api/platform/tenants/:slug/capacity` | — |
| GET | `/api/platform/tenants/:slug/company-wall` | — |
| DELETE | `/api/platform/tenants/:slug/domains` | — |
| PATCH | `/api/platform/tenants/:slug/domains` | — |
| POST | `/api/platform/tenants/:slug/domains` | — |
| PATCH | `/api/platform/tenants/:slug/domains/base` | — |
| GET | `/api/platform/tenants/:slug/domains/dns` | — |
| GET | `/api/platform/tenants/:slug/features` | — |
| DELETE | `/api/platform/tenants/:slug/features/:featureKey` | — |
| PATCH | `/api/platform/tenants/:slug/features/:featureKey` | — |
| POST | `/api/platform/tenants/:slug/go-live` | — |
| GET | `/api/platform/tenants/:slug/languages` | — |
| PUT | `/api/platform/tenants/:slug/languages` | — |
| POST | `/api/platform/tenants/:slug/migrate` | — |
| PATCH | `/api/platform/tenants/:slug/plan` | — |
| POST | `/api/platform/tenants/:slug/resume` | — |
| PATCH | `/api/platform/tenants/:slug/sandbox` | — |
| POST | `/api/platform/tenants/:slug/sandbox/seed` | — |
| POST | `/api/platform/tenants/:slug/sandbox/wipe` | — |
| POST | `/api/platform/tenants/:slug/suspend` | — |

### `platform/users`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/platform/users` | — |
| POST | `/api/platform/users` | — |
| DELETE | `/api/platform/users/:id` | — |
| PATCH | `/api/platform/users/:id` | — |
| DELETE | `/api/platform/users/:id/avatar` | — |
| GET | `/api/platform/users/:id/avatar` | — |
| POST | `/api/platform/users/:id/avatar` | — |
| POST | `/api/platform/users/:id/password` | — |

### `tenant/ai`

| Method | Path | Body validated |
|---|---|---|
| POST | `/api/tenant/ai/actions/:id/confirm` | — |
| POST | `/api/tenant/ai/answers/:id/tables/:n/export` | — |
| POST | `/api/tenant/ai/ask` | — |
| POST | `/api/tenant/ai/ask/stream` | — |
| POST | `/api/tenant/ai/batches/:batchId/confirm` | — |
| GET | `/api/tenant/ai/conversations` | — |
| DELETE | `/api/tenant/ai/conversations/:id` | — |
| PATCH | `/api/tenant/ai/conversations/:id` | — |
| POST | `/api/tenant/ai/export/document` | — |
| POST | `/api/tenant/ai/export/tables` | — |
| POST | `/api/tenant/ai/feedback` | — |
| GET | `/api/tenant/ai/governance/budget` | — |
| POST | `/api/tenant/ai/governance/budget` | — |
| GET | `/api/tenant/ai/governance/can-use` | — |
| GET | `/api/tenant/ai/governance/features` | — |
| PATCH | `/api/tenant/ai/governance/features/:key` | — |
| GET | `/api/tenant/ai/governance/health` | — |
| GET | `/api/tenant/ai/governance/health/events` | — |
| GET | `/api/tenant/ai/governance/overview` | — |
| GET | `/api/tenant/ai/governance/usage` | — |
| GET | `/api/tenant/ai/history` | — |
| POST | `/api/tenant/ai/history/clear` | — |
| GET | `/api/tenant/ai/options` | — |

### `tenant/appraisals`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/appraisals/` | — |
| POST | `/api/tenant/appraisals/` | — |
| DELETE | `/api/tenant/appraisals/:id` | — |
| GET | `/api/tenant/appraisals/:id` | — |
| PATCH | `/api/tenant/appraisals/:id` | — |
| DELETE | `/api/tenant/appraisals/:id/reward` | — |
| POST | `/api/tenant/appraisals/:id/reward` | — |
| GET | `/api/tenant/appraisals/cycles` | — |
| POST | `/api/tenant/appraisals/cycles` | — |
| POST | `/api/tenant/appraisals/cycles/:cycleId/reviews` | — |
| POST | `/api/tenant/appraisals/cycles/:cycleId/score` | — |
| POST | `/api/tenant/appraisals/cycles/:cycleId/status` | — |
| GET | `/api/tenant/appraisals/cycles/:cycleId/targets` | — |
| POST | `/api/tenant/appraisals/cycles/:cycleId/targets` | — |
| POST | `/api/tenant/appraisals/cycles/reach` | — |
| GET | `/api/tenant/appraisals/departments` | — |
| GET | `/api/tenant/appraisals/mine` | — |
| POST | `/api/tenant/appraisals/mine/:appraisalId/self` | — |
| GET | `/api/tenant/appraisals/reviews` | — |
| DELETE | `/api/tenant/appraisals/reviews/:reviewId` | — |
| GET | `/api/tenant/appraisals/reviews/:reviewId` | — |
| POST | `/api/tenant/appraisals/reviews/:reviewId/answer` | — |
| PUT | `/api/tenant/appraisals/reviews/:reviewId/comment` | — |
| POST | `/api/tenant/appraisals/reviews/:reviewId/lines/:appraisalId/actual` | — |
| POST | `/api/tenant/appraisals/reviews/:reviewId/lines/:appraisalId/rate` | — |
| POST | `/api/tenant/appraisals/reviews/:reviewId/narrate` | — |
| POST | `/api/tenant/appraisals/reviews/:reviewId/respond` | — |
| POST | `/api/tenant/appraisals/reviews/:reviewId/send-back` | — |
| POST | `/api/tenant/appraisals/reviews/:reviewId/submit` | — |
| GET | `/api/tenant/appraisals/reviews/mine` | — |
| GET | `/api/tenant/appraisals/reviews/team` | — |
| DELETE | `/api/tenant/appraisals/targets/:targetId` | — |
| PATCH | `/api/tenant/appraisals/targets/:targetId` | — |
| GET | `/api/tenant/appraisals/templates` | — |
| POST | `/api/tenant/appraisals/templates` | — |
| DELETE | `/api/tenant/appraisals/templates/:templateId` | — |
| PUT | `/api/tenant/appraisals/templates/:templateId` | — |
| POST | `/api/tenant/appraisals/templates/draft` | — |
| POST | `/api/tenant/appraisals/templates/fill` | — |
| GET | `/api/tenant/appraisals/templates/missing-roles` | — |

### `tenant/approval-chains`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/approval-chains` | — |

### `tenant/approvals`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/approvals` | — |
| POST | `/api/tenant/approvals/:id/act` | — |
| GET | `/api/tenant/approvals/:id/review` | — |

### `tenant/assets`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/assets/` | — |
| POST | `/api/tenant/assets/` | — |
| GET | `/api/tenant/assets/:id` | — |
| PATCH | `/api/tenant/assets/:id` | — |
| POST | `/api/tenant/assets/:id/depreciate` | — |
| POST | `/api/tenant/assets/:id/dispose` | — |

### `tenant/attendance`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/attendance/` | — |
| POST | `/api/tenant/attendance/` | — |
| DELETE | `/api/tenant/attendance/:id` | — |
| GET | `/api/tenant/attendance/:id` | — |
| PATCH | `/api/tenant/attendance/:id` | — |
| POST | `/api/tenant/attendance/:id/clock-out` | — |
| POST | `/api/tenant/attendance/:id/reopen` | — |
| POST | `/api/tenant/attendance/:id/review` | — |
| GET | `/api/tenant/attendance/absence` | — |
| GET | `/api/tenant/attendance/analytics` | — |
| GET | `/api/tenant/attendance/analytics/mine` | — |
| GET | `/api/tenant/attendance/bonus` | — |
| GET | `/api/tenant/attendance/bonus-rule` | — |
| PUT | `/api/tenant/attendance/bonus-rule` | — |
| POST | `/api/tenant/attendance/bonus/confirm` | — |
| POST | `/api/tenant/attendance/bonus/withdraw` | — |
| GET | `/api/tenant/attendance/charges` | — |
| PUT | `/api/tenant/attendance/charges` | — |
| POST | `/api/tenant/attendance/clock-in` | — |
| POST | `/api/tenant/attendance/clock-out` | — |
| GET | `/api/tenant/attendance/clock-rules` | — |
| PUT | `/api/tenant/attendance/clock-rules` | — |
| GET | `/api/tenant/attendance/days` | — |
| POST | `/api/tenant/attendance/days/:dayId/correct` | — |
| POST | `/api/tenant/attendance/days/:dayId/justify` | — |
| GET | `/api/tenant/attendance/days/mine` | — |
| GET | `/api/tenant/attendance/devices` | — |
| POST | `/api/tenant/attendance/devices` | — |
| PATCH | `/api/tenant/attendance/devices/:deviceId` | — |
| PATCH | `/api/tenant/attendance/devices/:deviceId/name` | — |
| GET | `/api/tenant/attendance/export` | — |
| GET | `/api/tenant/attendance/export/mine` | — |
| POST | `/api/tenant/attendance/fix` | — |
| GET | `/api/tenant/attendance/map` | — |
| GET | `/api/tenant/attendance/me` | — |
| GET | `/api/tenant/attendance/open` | — |
| GET | `/api/tenant/attendance/place-search` | — |
| GET | `/api/tenant/attendance/punches/mine` | — |
| POST | `/api/tenant/attendance/reconcile` | — |
| POST | `/api/tenant/attendance/reminder/snooze` | — |
| GET | `/api/tenant/attendance/review` | — |
| POST | `/api/tenant/attendance/undo-clock-out` | — |
| POST | `/api/tenant/attendance/weekly-summaries` | — |
| GET | `/api/tenant/attendance/work-sites` | — |
| POST | `/api/tenant/attendance/work-sites` | — |
| PATCH | `/api/tenant/attendance/work-sites/:siteId` | — |

### `tenant/audit`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/audit/` | — |
| GET | `/api/tenant/audit/:id` | — |
| GET | `/api/tenant/audit/events` | — |
| GET | `/api/tenant/audit/my-feed` | — |
| GET | `/api/tenant/audit/reviews` | — |
| POST | `/api/tenant/audit/reviews` | — |
| GET | `/api/tenant/audit/reviews/:id` | — |
| PATCH | `/api/tenant/audit/reviews/:id` | — |
| PATCH | `/api/tenant/audit/reviews/:id/entries/:entryId` | — |
| GET | `/api/tenant/audit/soft-deletes` | — |
| POST | `/api/tenant/audit/soft-deletes/:id/request-restore` | — |
| POST | `/api/tenant/audit/soft-deletes/:id/restore` | — |

### `tenant/auth`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/auth/2fa` | — |
| POST | `/api/tenant/auth/2fa/disable` | — |
| POST | `/api/tenant/auth/2fa/enable` | — |
| PUT | `/api/tenant/auth/2fa/frequency` | — |
| POST | `/api/tenant/auth/2fa/setup` | — |
| POST | `/api/tenant/auth/2fa/verify` | — |
| DELETE | `/api/tenant/auth/avatar` | — |
| POST | `/api/tenant/auth/avatar` | — |
| POST | `/api/tenant/auth/change-password` | — |
| GET | `/api/tenant/auth/device` | — |
| POST | `/api/tenant/auth/forgot-password` | — |
| POST | `/api/tenant/auth/login` | — |
| POST | `/api/tenant/auth/logout` | — |
| GET | `/api/tenant/auth/me` | — |
| GET | `/api/tenant/auth/passkey/credentials` | — |
| DELETE | `/api/tenant/auth/passkey/credentials/:credentialId` | — |
| POST | `/api/tenant/auth/passkey/login/options` | — |
| POST | `/api/tenant/auth/passkey/login/verify` | — |
| POST | `/api/tenant/auth/passkey/register/options` | — |
| POST | `/api/tenant/auth/passkey/register/verify` | — |
| DELETE | `/api/tenant/auth/pin` | — |
| GET | `/api/tenant/auth/pin` | — |
| PUT | `/api/tenant/auth/pin` | — |
| GET | `/api/tenant/auth/pin/devices` | yes |
| DELETE | `/api/tenant/auth/pin/devices/:deviceId` | yes |
| POST | `/api/tenant/auth/pin/login` | — |
| POST | `/api/tenant/auth/pin/register` | yes |
| POST | `/api/tenant/auth/refresh` | — |
| POST | `/api/tenant/auth/reset-password` | — |

### `tenant/branding`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/branding/` | — |
| PUT | `/api/tenant/branding/` | — |
| GET | `/api/tenant/branding/login` | — |
| PUT | `/api/tenant/branding/login` | — |
| POST | `/api/tenant/branding/login/background` | — |
| POST | `/api/tenant/branding/logo` | — |
| GET | `/api/tenant/branding/pwa` | — |
| PUT | `/api/tenant/branding/pwa` | — |
| POST | `/api/tenant/branding/pwa/icon` | — |
| POST | `/api/tenant/branding/pwa/titlebar` | — |
| POST | `/api/tenant/branding/site/hero` | — |

### `tenant/candidates`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/candidates/` | — |
| GET | `/api/tenant/candidates/:id` | — |
| PATCH | `/api/tenant/candidates/:id` | — |
| GET | `/api/tenant/candidates/:id/access` | — |
| DELETE | `/api/tenant/candidates/:id/access/:grantId` | — |
| GET | `/api/tenant/candidates/:id/cv` | — |
| GET | `/api/tenant/candidates/:id/cv/preview` | — |
| POST | `/api/tenant/candidates/:id/document-requests` | — |
| DELETE | `/api/tenant/candidates/:id/document-requests/:requestId` | — |
| GET | `/api/tenant/candidates/:id/documents` | — |
| POST | `/api/tenant/candidates/:id/documents` | — |
| DELETE | `/api/tenant/candidates/:id/documents/:documentId` | — |
| GET | `/api/tenant/candidates/:id/documents/:documentId/file` | — |
| GET | `/api/tenant/candidates/:id/documents/:documentId/preview` | — |
| POST | `/api/tenant/candidates/:id/email` | — |
| GET | `/api/tenant/candidates/:id/followups` | — |
| POST | `/api/tenant/candidates/:id/followups` | — |
| POST | `/api/tenant/candidates/:id/followups/:taskId/done` | — |
| GET | `/api/tenant/candidates/:id/interviews` | — |
| POST | `/api/tenant/candidates/:id/interviews` | — |
| PATCH | `/api/tenant/candidates/:id/interviews/:interviewId` | — |
| PUT | `/api/tenant/candidates/:id/interviews/:interviewId/feedback` | — |
| GET | `/api/tenant/candidates/:id/notes` | — |
| POST | `/api/tenant/candidates/:id/notes` | — |
| DELETE | `/api/tenant/candidates/:id/notes/:noteId` | — |
| PATCH | `/api/tenant/candidates/:id/notes/:noteId` | — |
| POST | `/api/tenant/candidates/:id/status` | — |
| GET | `/api/tenant/candidates/:id/timeline` | — |
| POST | `/api/tenant/candidates/bulk-status` | — |
| GET | `/api/tenant/candidates/people` | — |
| GET | `/api/tenant/candidates/stage-counts` | — |
| GET | `/api/tenant/candidates/templates` | — |
| DELETE | `/api/tenant/candidates/templates/:key/:language` | — |
| PUT | `/api/tenant/candidates/templates/:key/:language` | — |

### `tenant/capabilities`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/capabilities/` | — |
| POST | `/api/tenant/capabilities/` | — |
| DELETE | `/api/tenant/capabilities/:id` | — |
| GET | `/api/tenant/capabilities/:id` | — |
| PATCH | `/api/tenant/capabilities/:id` | — |
| GET | `/api/tenant/capabilities/users/:userId` | — |
| PUT | `/api/tenant/capabilities/users/:userId` | — |

### `tenant/careers`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/careers/` | — |
| GET | `/api/tenant/careers/:token` | — |
| POST | `/api/tenant/careers/:token/apply` | yes |
| POST | `/api/tenant/careers/alerts` | — |
| POST | `/api/tenant/careers/alerts/unsubscribe/:token` | — |
| GET | `/api/tenant/careers/documents/:token` | — |
| POST | `/api/tenant/careers/documents/:token/items/:itemId` | — |
| POST | `/api/tenant/careers/open-application` | yes |
| GET | `/api/tenant/careers/settings/public` | — |
| GET | `/api/tenant/careers/staff/:token` | — |
| POST | `/api/tenant/careers/staff/:token/items/:requestId` | — |

### `tenant/cash-requests`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/cash-requests/` | — |
| POST | `/api/tenant/cash-requests/` | — |
| GET | `/api/tenant/cash-requests/:id` | — |
| PATCH | `/api/tenant/cash-requests/:id` | — |
| POST | `/api/tenant/cash-requests/:id/cash-advance` | — |
| POST | `/api/tenant/cash-requests/:id/close-balance` | — |
| POST | `/api/tenant/cash-requests/:id/disburse` | — |
| POST | `/api/tenant/cash-requests/:id/import-costing` | — |
| POST | `/api/tenant/cash-requests/:id/justification/confirm` | — |
| POST | `/api/tenant/cash-requests/:id/justification/return` | — |
| POST | `/api/tenant/cash-requests/:id/justify` | — |
| POST | `/api/tenant/cash-requests/:id/payments/:paymentId/receipt` | — |
| POST | `/api/tenant/cash-requests/:id/transition` | — |
| GET | `/api/tenant/cash-requests/asked-bills` | — |
| POST | `/api/tenant/cash-requests/from-source` | — |
| GET | `/api/tenant/cash-requests/kpis` | — |
| GET | `/api/tenant/cash-requests/paying-accounts` | — |

### `tenant/catalogue`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/catalogue/modules` | — |
| GET | `/api/tenant/catalogue/status` | — |

### `tenant/chart-of-accounts`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/chart-of-accounts/` | — |
| POST | `/api/tenant/chart-of-accounts/` | — |
| DELETE | `/api/tenant/chart-of-accounts/:code` | — |
| GET | `/api/tenant/chart-of-accounts/:code` | — |
| PATCH | `/api/tenant/chart-of-accounts/:code` | — |

### `tenant/client-applications`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/client-applications/` | — |
| GET | `/api/tenant/client-applications/:id` | — |
| POST | `/api/tenant/client-applications/:id/approve` | — |
| GET | `/api/tenant/client-applications/:id/documents/:documentId` | — |
| POST | `/api/tenant/client-applications/:id/emails` | — |
| GET | `/api/tenant/client-applications/:id/pdf` | — |
| POST | `/api/tenant/client-applications/:id/reject` | — |
| POST | `/api/tenant/client-applications/:id/return` | — |
| GET | `/api/tenant/client-applications/count` | — |
| GET | `/api/tenant/client-applications/forms` | — |
| POST | `/api/tenant/client-applications/forms/:entityId` | — |
| PUT | `/api/tenant/client-applications/forms/:entityId` | — |
| GET | `/api/tenant/client-applications/forms/:entityId/blank.pdf` | — |
| GET | `/api/tenant/client-applications/forms/:entityId/editor` | — |
| PUT | `/api/tenant/client-applications/forms/:entityId/layout` | — |
| POST | `/api/tenant/client-applications/forms/:entityId/rotate` | — |
| GET | `/api/tenant/client-applications/forms/:entityId/share` | — |

### `tenant/client-types`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/client-types/` | — |
| POST | `/api/tenant/client-types/` | — |
| DELETE | `/api/tenant/client-types/:id` | — |
| GET | `/api/tenant/client-types/:id` | — |
| PATCH | `/api/tenant/client-types/:id` | — |

### `tenant/clients`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/clients/` | — |
| POST | `/api/tenant/clients/` | — |
| DELETE | `/api/tenant/clients/:id` | — |
| GET | `/api/tenant/clients/:id` | — |
| PATCH | `/api/tenant/clients/:id` | — |
| GET | `/api/tenant/clients/:id/360` | — |
| GET | `/api/tenant/clients/:id/account-manager` | — |
| PUT | `/api/tenant/clients/:id/account-manager` | — |
| GET | `/api/tenant/clients/:id/addresses` | — |
| POST | `/api/tenant/clients/:id/addresses` | — |
| DELETE | `/api/tenant/clients/:id/addresses/:childId` | — |
| PATCH | `/api/tenant/clients/:id/addresses/:childId` | — |
| GET | `/api/tenant/clients/:id/aging` | — |
| PUT | `/api/tenant/clients/:id/also-notify` | — |
| GET | `/api/tenant/clients/:id/banks` | — |
| POST | `/api/tenant/clients/:id/banks` | — |
| POST | `/api/tenant/clients/:id/banks/:bankId/reveal` | — |
| DELETE | `/api/tenant/clients/:id/banks/:childId` | — |
| PATCH | `/api/tenant/clients/:id/banks/:childId` | — |
| GET | `/api/tenant/clients/:id/beneficial-owners` | — |
| POST | `/api/tenant/clients/:id/beneficial-owners` | — |
| DELETE | `/api/tenant/clients/:id/beneficial-owners/:childId` | — |
| PATCH | `/api/tenant/clients/:id/beneficial-owners/:childId` | — |
| POST | `/api/tenant/clients/:id/block` | — |
| POST | `/api/tenant/clients/:id/change-requests/:crid/approve` | — |
| POST | `/api/tenant/clients/:id/change-requests/:crid/reject` | — |
| GET | `/api/tenant/clients/:id/contacts` | — |
| POST | `/api/tenant/clients/:id/contacts` | — |
| DELETE | `/api/tenant/clients/:id/contacts/:childId` | — |
| PATCH | `/api/tenant/clients/:id/contacts/:childId` | — |
| POST | `/api/tenant/clients/:id/copy-from-origin` | — |
| GET | `/api/tenant/clients/:id/credit` | — |
| GET | `/api/tenant/clients/:id/discard-check` | — |
| GET | `/api/tenant/clients/:id/documents` | — |
| POST | `/api/tenant/clients/:id/documents` | — |
| DELETE | `/api/tenant/clients/:id/documents/:childId` | — |
| PATCH | `/api/tenant/clients/:id/documents/:childId` | — |
| POST | `/api/tenant/clients/:id/documents/:childId/verify` | — |
| POST | `/api/tenant/clients/:id/merge` | — |
| POST | `/api/tenant/clients/:id/merge-preview` | — |
| PUT | `/api/tenant/clients/:id/public-reference-consent` | — |
| GET | `/api/tenant/clients/:id/registrations` | — |
| POST | `/api/tenant/clients/:id/registrations` | — |
| DELETE | `/api/tenant/clients/:id/registrations/:childId` | — |
| PATCH | `/api/tenant/clients/:id/registrations/:childId` | — |
| GET | `/api/tenant/clients/:id/signatories` | — |
| POST | `/api/tenant/clients/:id/signatories` | — |
| DELETE | `/api/tenant/clients/:id/signatories/:itemId` | — |
| PATCH | `/api/tenant/clients/:id/signatories/:itemId` | — |
| GET | `/api/tenant/clients/:id/told` | — |
| POST | `/api/tenant/clients/:id/unblock` | — |
| POST | `/api/tenant/clients/:id/verify` | — |
| GET | `/api/tenant/clients/account-manager-candidates` | — |
| POST | `/api/tenant/clients/convert-from-supplier/:id` | — |
| POST | `/api/tenant/clients/dedupe-check` | — |
| POST | `/api/tenant/clients/import/commit` | — |
| POST | `/api/tenant/clients/import/preview` | — |
| GET | `/api/tenant/clients/import/template` | — |

### `tenant/compliance`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/compliance/` | — |
| POST | `/api/tenant/compliance/:id/resolve` | yes |
| POST | `/api/tenant/compliance/:id/waive` | — |
| GET | `/api/tenant/compliance/board` | — |
| GET | `/api/tenant/compliance/catalogue` | — |
| GET | `/api/tenant/compliance/parties/:kind/:partyId/request-options` | — |
| POST | `/api/tenant/compliance/parties/:kind/:partyId/requests` | — |
| POST | `/api/tenant/compliance/parties/:kind/:partyId/sync` | — |
| GET | `/api/tenant/compliance/parties/client/:partyId/email-papers` | — |
| POST | `/api/tenant/compliance/parties/client/:partyId/email-papers/:attachmentId/dismiss` | — |
| GET | `/api/tenant/compliance/parties/client/:partyId/email-papers/:attachmentId/download` | — |
| POST | `/api/tenant/compliance/parties/client/:partyId/email-papers/:attachmentId/match` | — |
| GET | `/api/tenant/compliance/parties/client/:partyId/email-papers/:attachmentId/preview` | — |
| GET | `/api/tenant/compliance/parties/client/:partyId/request-options` | — |
| POST | `/api/tenant/compliance/parties/client/:partyId/requests` | — |
| POST | `/api/tenant/compliance/received/:id/approve` | — |
| POST | `/api/tenant/compliance/received/:id/send-back` | — |
| GET | `/api/tenant/compliance/requests/:id/chase` | — |
| POST | `/api/tenant/compliance/requests/:id/chase` | — |
| POST | `/api/tenant/compliance/run` | — |
| GET | `/api/tenant/compliance/waivers` | — |
| POST | `/api/tenant/compliance/waivers/:id/revoke` | — |

### `tenant/contracts`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/contracts/` | — |
| POST | `/api/tenant/contracts/` | — |
| DELETE | `/api/tenant/contracts/:id` | — |
| GET | `/api/tenant/contracts/:id` | — |
| PATCH | `/api/tenant/contracts/:id` | — |
| GET | `/api/tenant/contracts/:id/dossier` | — |
| POST | `/api/tenant/contracts/:id/draft` | — |
| POST | `/api/tenant/contracts/:id/preview` | — |
| POST | `/api/tenant/contracts/:id/preview/pdf` | — |
| POST | `/api/tenant/contracts/:id/renew` | — |
| POST | `/api/tenant/contracts/:id/review` | yes |
| GET | `/api/tenant/contracts/:id/send-to-sign` | — |
| POST | `/api/tenant/contracts/:id/send-to-sign` | — |
| POST | `/api/tenant/contracts/:id/sign` | — |
| POST | `/api/tenant/contracts/:id/status` | — |
| GET | `/api/tenant/contracts/:id/workspace` | — |
| GET | `/api/tenant/contracts/config` | — |
| PUT | `/api/tenant/contracts/config` | — |
| GET | `/api/tenant/contracts/lapsing` | — |
| GET | `/api/tenant/contracts/mine` | — |
| GET | `/api/tenant/contracts/mine/:id` | — |
| GET | `/api/tenant/contracts/mine/:id/pdf` | — |
| POST | `/api/tenant/contracts/mine/:id/sign` | — |
| GET | `/api/tenant/contracts/templates` | — |
| DELETE | `/api/tenant/contracts/templates/:kind/:language` | — |
| GET | `/api/tenant/contracts/templates/:kind/:language` | — |
| PUT | `/api/tenant/contracts/templates/:kind/:language` | — |
| POST | `/api/tenant/contracts/templates/:kind/:language/preview` | — |
| POST | `/api/tenant/contracts/templates/:kind/:language/preview/pdf` | — |

### `tenant/cost-tracking`

| Method | Path | Body validated |
|---|---|---|
| POST | `/api/tenant/cost-tracking/` | — |
| POST | `/api/tenant/cost-tracking/advances/:advanceId/allocations` | — |
| DELETE | `/api/tenant/cost-tracking/allocations/:allocationId` | — |
| POST | `/api/tenant/cost-tracking/bulk` | — |
| GET | `/api/tenant/cost-tracking/dossier/:dossierId` | — |
| GET | `/api/tenant/cost-tracking/dossier/:dossierId/advances` | — |
| GET | `/api/tenant/cost-tracking/dossier/:dossierId/money` | — |
| GET | `/api/tenant/cost-tracking/dossier/:dossierId/reconcile` | — |
| GET | `/api/tenant/cost-tracking/kpis` | — |
| GET | `/api/tenant/cost-tracking/matrix` | — |
| GET | `/api/tenant/cost-tracking/portfolio` | — |

### `tenant/costing`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/costing/reconciliations/:dossierId` | — |
| POST | `/api/tenant/costing/reconciliations/:dossierId/day` | — |
| PATCH | `/api/tenant/costing/reconciliations/:dossierId/lines/:costingLineId` | — |
| POST | `/api/tenant/costing/reconciliations/:dossierId/lines/:costingLineId/documents` | — |
| DELETE | `/api/tenant/costing/reconciliations/:dossierId/lines/:costingLineId/documents/:docId` | — |
| POST | `/api/tenant/costing/reconciliations/:dossierId/reasons` | — |
| POST | `/api/tenant/costing/reconciliations/:dossierId/reject` | — |
| POST | `/api/tenant/costing/reconciliations/:dossierId/settle` | — |
| POST | `/api/tenant/costing/reconciliations/:dossierId/settle/preview` | — |
| GET | `/api/tenant/costing/reconciliations/:dossierId/statement` | — |
| POST | `/api/tenant/costing/reconciliations/:dossierId/statement/send` | — |
| POST | `/api/tenant/costing/reconciliations/:dossierId/submit` | — |
| GET | `/api/tenant/costing/reconciliations/:dossierId/timeline` | — |
| GET | `/api/tenant/costing/reconciliations/:dossierId/unaccounted/:costEntryId` | — |
| POST | `/api/tenant/costing/reconciliations/:dossierId/unaccounted/:costEntryId/map` | — |
| GET | `/api/tenant/costing/reconciliations/owed` | — |
| GET | `/api/tenant/costing/reconciliations/owed/all` | — |
| GET | `/api/tenant/costing/reconciliations/variance` | — |

### `tenant/costing-requests`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/costing-requests/` | — |
| POST | `/api/tenant/costing-requests/` | — |
| GET | `/api/tenant/costing-requests/:id` | — |
| POST | `/api/tenant/costing-requests/:id/assign` | — |
| POST | `/api/tenant/costing-requests/:id/cancel` | — |
| GET | `/api/tenant/costing-requests/:id/documents/:docId/download` | — |
| GET | `/api/tenant/costing-requests/:id/documents/:docId/preview` | — |
| POST | `/api/tenant/costing-requests/:id/remind` | — |
| POST | `/api/tenant/costing-requests/:id/start` | — |
| GET | `/api/tenant/costing-requests/file-form` | — |
| GET | `/api/tenant/costing-requests/for-lead/:leadId` | — |
| GET | `/api/tenant/costing-requests/kpis` | — |
| GET | `/api/tenant/costing-requests/officers` | — |
| GET | `/api/tenant/costing-requests/who-can-price` | — |

### `tenant/costings`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/costings/` | — |
| POST | `/api/tenant/costings/` | — |
| GET | `/api/tenant/costings/:id` | — |
| PATCH | `/api/tenant/costings/:id` | — |
| GET | `/api/tenant/costings/:id/budget` | — |
| POST | `/api/tenant/costings/:id/nudge` | — |
| POST | `/api/tenant/costings/:id/status` | — |
| POST | `/api/tenant/costings/:id/unlock` | — |
| GET | `/api/tenant/costings/fx-rate` | — |
| GET | `/api/tenant/costings/gate` | — |
| GET | `/api/tenant/costings/kpis` | — |
| GET | `/api/tenant/costings/price-line` | — |
| GET | `/api/tenant/costings/suggest` | — |
| GET | `/api/tenant/costings/validators` | — |

### `tenant/countries`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/countries/` | — |
| GET | `/api/tenant/countries/:code` | — |

### `tenant/credit-notes`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/credit-notes/` | — |
| POST | `/api/tenant/credit-notes/` | — |
| GET | `/api/tenant/credit-notes/:id` | — |
| PATCH | `/api/tenant/credit-notes/:id` | — |
| POST | `/api/tenant/credit-notes/:id/post` | — |
| POST | `/api/tenant/credit-notes/:id/submit` | — |
| GET | `/api/tenant/credit-notes/:id/totals` | — |

### `tenant/currencies`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/currencies/` | — |
| POST | `/api/tenant/currencies/` | — |
| DELETE | `/api/tenant/currencies/:code` | — |
| PATCH | `/api/tenant/currencies/:code` | — |
| GET | `/api/tenant/currencies/:code/360` | — |
| POST | `/api/tenant/currencies/base` | — |
| GET | `/api/tenant/currencies/convert` | — |
| GET | `/api/tenant/currencies/rate` | — |
| GET | `/api/tenant/currencies/rate-history` | — |
| GET | `/api/tenant/currencies/rates` | — |
| POST | `/api/tenant/currencies/rates` | — |
| POST | `/api/tenant/currencies/rates/release` | — |
| POST | `/api/tenant/currencies/sync` | — |
| GET | `/api/tenant/currencies/sync-status` | — |

### `tenant/cycle-counts`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/cycle-counts/` | — |
| POST | `/api/tenant/cycle-counts/` | — |
| DELETE | `/api/tenant/cycle-counts/:id` | — |
| GET | `/api/tenant/cycle-counts/:id` | — |
| PATCH | `/api/tenant/cycle-counts/:id` | — |

### `tenant/dashboard`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/dashboard/` | — |
| GET | `/api/tenant/dashboard/control-tower` | — |
| GET | `/api/tenant/dashboard/getting-started` | — |
| GET | `/api/tenant/dashboard/kpi-catalog` | — |
| GET | `/api/tenant/dashboard/kpis` | — |

### `tenant/delivery-notes`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/delivery-notes/` | — |
| POST | `/api/tenant/delivery-notes/` | — |
| GET | `/api/tenant/delivery-notes/:id` | — |
| PATCH | `/api/tenant/delivery-notes/:id` | — |
| POST | `/api/tenant/delivery-notes/:id/cancel` | — |
| GET | `/api/tenant/delivery-notes/:id/conversations` | — |
| POST | `/api/tenant/delivery-notes/:id/correct` | — |
| POST | `/api/tenant/delivery-notes/:id/deliver` | — |
| GET | `/api/tenant/delivery-notes/:id/history` | — |
| POST | `/api/tenant/delivery-notes/:id/issue` | — |
| POST | `/api/tenant/delivery-notes/:id/let-through` | — |
| POST | `/api/tenant/delivery-notes/:id/send` | — |
| GET | `/api/tenant/delivery-notes/:id/send-defaults` | — |
| POST | `/api/tenant/delivery-notes/:id/signed-copy` | — |
| POST | `/api/tenant/delivery-notes/:id/submit-for-approval` | — |
| POST | `/api/tenant/delivery-notes/:id/transition` | — |
| POST | `/api/tenant/delivery-notes/:id/unlock` | — |
| POST | `/api/tenant/delivery-notes/:id/withdraw-approval` | — |
| GET | `/api/tenant/delivery-notes/available-containers` | — |
| GET | `/api/tenant/delivery-notes/file-summary` | — |
| GET | `/api/tenant/delivery-notes/prefill` | — |
| GET | `/api/tenant/delivery-notes/progress` | — |
| GET | `/api/tenant/delivery-notes/summary` | — |

### `tenant/deposit-invoices`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/deposit-invoices/` | — |
| POST | `/api/tenant/deposit-invoices/` | — |
| GET | `/api/tenant/deposit-invoices/:id` | — |
| POST | `/api/tenant/deposit-invoices/:id/cancel` | — |
| GET | `/api/tenant/deposit-invoices/:id/standing` | — |
| GET | `/api/tenant/deposit-invoices/covers` | — |
| GET | `/api/tenant/deposit-invoices/totals` | — |

### `tenant/dispatch`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/dispatch/` | — |
| POST | `/api/tenant/dispatch/` | — |
| DELETE | `/api/tenant/dispatch/:id` | — |
| GET | `/api/tenant/dispatch/:id` | — |
| PATCH | `/api/tenant/dispatch/:id` | — |
| POST | `/api/tenant/dispatch/:id/status` | — |

### `tenant/document-templates`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/document-templates/` | — |
| POST | `/api/tenant/document-templates/:docType/:id/ask-approval` | — |
| POST | `/api/tenant/document-templates/:docType/:id/compose` | — |
| GET | `/api/tenant/document-templates/:docType/:id/pdf` | — |
| POST | `/api/tenant/document-templates/:docType/:id/send` | — |
| GET | `/api/tenant/document-templates/:docType/:id/view` | — |
| GET | `/api/tenant/document-templates/:docType/config` | — |
| PUT | `/api/tenant/document-templates/:docType/config` | — |
| POST | `/api/tenant/document-templates/:docType/generate` | — |
| POST | `/api/tenant/document-templates/:docType/preview` | — |
| GET | `/api/tenant/document-templates/:docType/records` | — |
| POST | `/api/tenant/document-templates/:docType/studio-pdf` | — |
| GET | `/api/tenant/document-templates/languages` | — |

### `tenant/documents`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/documents/` | — |
| POST | `/api/tenant/documents/` | — |
| DELETE | `/api/tenant/documents/:id` | yes |
| GET | `/api/tenant/documents/:id` | — |
| GET | `/api/tenant/documents/:id/activity` | — |
| GET | `/api/tenant/documents/:id/download` | — |
| DELETE | `/api/tenant/documents/:id/forever` | — |
| GET | `/api/tenant/documents/:id/preview` | — |
| POST | `/api/tenant/documents/:id/restore` | — |
| GET | `/api/tenant/documents/:id/versions` | — |
| GET | `/api/tenant/documents/activity` | — |
| POST | `/api/tenant/documents/remove` | — |
| GET | `/api/tenant/documents/tiles` | — |
| GET | `/api/tenant/documents/types` | — |

### `tenant/door-places`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/door-places/` | — |
| POST | `/api/tenant/door-places/confirm` | — |
| PUT | `/api/tenant/door-places/files/:dossierId` | — |
| POST | `/api/tenant/door-places/pin` | — |
| GET | `/api/tenant/door-places/search` | — |

### `tenant/drivers`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/drivers/` | — |
| POST | `/api/tenant/drivers/` | — |
| DELETE | `/api/tenant/drivers/:id` | — |
| GET | `/api/tenant/drivers/:id` | — |
| PATCH | `/api/tenant/drivers/:id` | — |
| GET | `/api/tenant/drivers/expiring` | — |
| POST | `/api/tenant/drivers/scan` | — |

### `tenant/employees`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/employees/` | — |
| POST | `/api/tenant/employees/` | — |
| DELETE | `/api/tenant/employees/:id` | — |
| GET | `/api/tenant/employees/:id` | — |
| PATCH | `/api/tenant/employees/:id` | — |
| GET | `/api/tenant/employees/:id/account` | — |
| POST | `/api/tenant/employees/:id/active` | — |
| GET | `/api/tenant/employees/:id/allowances` | — |
| POST | `/api/tenant/employees/:id/allowances` | — |
| DELETE | `/api/tenant/employees/:id/allowances/:allowanceId` | — |
| PATCH | `/api/tenant/employees/:id/allowances/:allowanceId` | — |
| GET | `/api/tenant/employees/:id/documents` | — |
| POST | `/api/tenant/employees/:id/documents` | — |
| DELETE | `/api/tenant/employees/:id/documents/:documentId` | — |
| PATCH | `/api/tenant/employees/:id/documents/:documentId` | — |
| GET | `/api/tenant/employees/:id/documents/:documentId/download` | — |
| GET | `/api/tenant/employees/:id/documents/:documentId/preview` | — |
| POST | `/api/tenant/employees/:id/documents/:documentId/review` | — |
| POST | `/api/tenant/employees/:id/documents/:documentId/use-as-avatar` | — |
| DELETE | `/api/tenant/employees/:id/end-employment` | — |
| GET | `/api/tenant/employees/:id/end-employment` | — |
| POST | `/api/tenant/employees/:id/end-employment` | — |
| GET | `/api/tenant/employees/:id/managers` | — |
| GET | `/api/tenant/employees/:id/papers` | — |
| POST | `/api/tenant/employees/:id/papers/link` | — |
| POST | `/api/tenant/employees/:id/papers/merge` | — |
| POST | `/api/tenant/employees/:id/papers/requests` | — |
| POST | `/api/tenant/employees/:id/papers/requests/:requestId/cancel` | — |
| GET | `/api/tenant/employees/:id/papers/requests/options` | — |
| GET | `/api/tenant/employees/:id/pay` | — |
| GET | `/api/tenant/employees/:id/readiness` | — |
| GET | `/api/tenant/employees/:id/references` | — |
| GET | `/api/tenant/employees/:id/reports` | — |
| POST | `/api/tenant/employees/:id/status` | — |
| GET | `/api/tenant/employees/:id/team` | — |
| GET | `/api/tenant/employees/departments` | — |
| GET | `/api/tenant/employees/document-types` | — |
| GET | `/api/tenant/employees/drivers` | — |
| POST | `/api/tenant/employees/import/commit` | — |
| POST | `/api/tenant/employees/import/preview` | — |
| GET | `/api/tenant/employees/import/template` | — |
| GET | `/api/tenant/employees/mine` | — |
| PATCH | `/api/tenant/employees/mine` | — |
| GET | `/api/tenant/employees/mine/papers` | — |
| POST | `/api/tenant/employees/mine/papers` | — |
| GET | `/api/tenant/employees/mine/papers/:documentId/download` | — |
| GET | `/api/tenant/employees/mine/papers/:documentId/preview` | — |
| GET | `/api/tenant/employees/org-chart` | — |
| GET | `/api/tenant/employees/org-chart/pdf` | — |
| GET | `/api/tenant/employees/org-chart/people/:employeeId` | — |
| GET | `/api/tenant/employees/org-chart/presence` | — |
| GET | `/api/tenant/employees/papers/counts` | — |
| GET | `/api/tenant/employees/papers/settings` | — |
| PUT | `/api/tenant/employees/papers/settings` | — |
| GET | `/api/tenant/employees/readiness-requirements` | — |
| GET | `/api/tenant/employees/roster` | — |
| POST | `/api/tenant/employees/same-person` | — |

### `tenant/entities`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/entities/` | — |
| POST | `/api/tenant/entities/` | — |
| GET | `/api/tenant/entities/:id` | — |
| PATCH | `/api/tenant/entities/:id` | — |
| GET | `/api/tenant/entities/:id/360` | — |
| POST | `/api/tenant/entities/:id/active` | — |
| GET | `/api/tenant/entities/:id/addresses` | — |
| POST | `/api/tenant/entities/:id/addresses` | — |
| DELETE | `/api/tenant/entities/:id/addresses/:childId` | — |
| PATCH | `/api/tenant/entities/:id/addresses/:childId` | — |
| GET | `/api/tenant/entities/:id/cap-table` | — |
| POST | `/api/tenant/entities/:id/change-requests/:crid/approve` | — |
| POST | `/api/tenant/entities/:id/change-requests/:crid/reject` | — |
| GET | `/api/tenant/entities/:id/contacts` | — |
| POST | `/api/tenant/entities/:id/contacts` | — |
| DELETE | `/api/tenant/entities/:id/contacts/:childId` | — |
| PATCH | `/api/tenant/entities/:id/contacts/:childId` | — |
| GET | `/api/tenant/entities/:id/documents` | — |
| POST | `/api/tenant/entities/:id/documents` | — |
| DELETE | `/api/tenant/entities/:id/documents/:childId` | — |
| PATCH | `/api/tenant/entities/:id/documents/:childId` | — |
| POST | `/api/tenant/entities/:id/documents/:childId/verify` | — |
| GET | `/api/tenant/entities/:id/establishments` | — |
| POST | `/api/tenant/entities/:id/establishments` | — |
| DELETE | `/api/tenant/entities/:id/establishments/:childId` | — |
| PATCH | `/api/tenant/entities/:id/establishments/:childId` | — |
| GET | `/api/tenant/entities/:id/letterhead` | — |
| PUT | `/api/tenant/entities/:id/letterhead` | — |
| POST | `/api/tenant/entities/:id/letterhead/lines` | — |
| DELETE | `/api/tenant/entities/:id/letterhead/lines/:lineId` | — |
| PUT | `/api/tenant/entities/:id/letterhead/lines/:lineId` | — |
| POST | `/api/tenant/entities/:id/logo` | — |
| POST | `/api/tenant/entities/:id/ops-reference-prefix` | — |
| GET | `/api/tenant/entities/:id/people` | — |
| POST | `/api/tenant/entities/:id/people` | — |
| DELETE | `/api/tenant/entities/:id/people/:childId` | — |
| PATCH | `/api/tenant/entities/:id/people/:childId` | — |
| GET | `/api/tenant/entities/:id/registrations` | — |
| POST | `/api/tenant/entities/:id/registrations` | — |
| DELETE | `/api/tenant/entities/:id/registrations/:childId` | — |
| PATCH | `/api/tenant/entities/:id/registrations/:childId` | — |
| POST | `/api/tenant/entities/:id/registrations/:childId/unverify` | — |
| POST | `/api/tenant/entities/:id/registrations/:childId/verify` | — |
| GET | `/api/tenant/entities/:id/renewals` | — |
| POST | `/api/tenant/entities/:id/status` | — |
| POST | `/api/tenant/entities/:id/structure` | — |
| GET | `/api/tenant/entities/:id/tax-obligations` | — |
| POST | `/api/tenant/entities/:id/tax-obligations/:obligationId/assign` | — |
| POST | `/api/tenant/entities/:id/tax-obligations/:obligationId/status` | — |
| POST | `/api/tenant/entities/:id/tax-obligations/generate` | — |
| GET | `/api/tenant/entities/:id/tax-registrations` | — |
| POST | `/api/tenant/entities/:id/tax-registrations` | — |
| DELETE | `/api/tenant/entities/:id/tax-registrations/:childId` | — |
| PATCH | `/api/tenant/entities/:id/tax-registrations/:childId` | — |
| GET | `/api/tenant/entities/:id/working-calendar` | — |
| PUT | `/api/tenant/entities/:id/working-calendar` | — |
| POST | `/api/tenant/entities/:id/working-calendar/reset` | — |

### `tenant/equipment`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/equipment/` | — |
| POST | `/api/tenant/equipment/` | — |
| DELETE | `/api/tenant/equipment/:id` | — |
| GET | `/api/tenant/equipment/:id` | — |
| PATCH | `/api/tenant/equipment/:id` | — |
| POST | `/api/tenant/equipment/:id/status` | — |

### `tenant/event-types`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/event-types` | — |
| POST | `/api/tenant/event-types` | — |
| PATCH | `/api/tenant/event-types/:key/approval` | — |

### `tenant/expense-rates`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/expense-rates/` | — |
| POST | `/api/tenant/expense-rates/` | — |
| DELETE | `/api/tenant/expense-rates/:id` | — |
| GET | `/api/tenant/expense-rates/:id` | — |
| PATCH | `/api/tenant/expense-rates/:id` | — |
| POST | `/api/tenant/expense-rates/import/commit` | — |
| GET | `/api/tenant/expense-rates/import/template` | — |
| POST | `/api/tenant/expense-rates/import/validate` | — |
| GET | `/api/tenant/expense-rates/resolve` | — |
| GET | `/api/tenant/expense-rates/vat-basis` | — |
| GET | `/api/tenant/expense-rates/vat-review` | — |

### `tenant/extra-charge-simulations`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/extra-charge-simulations/` | — |
| POST | `/api/tenant/extra-charge-simulations/` | — |
| GET | `/api/tenant/extra-charge-simulations/:id` | — |
| PATCH | `/api/tenant/extra-charge-simulations/:id` | — |
| POST | `/api/tenant/extra-charge-simulations/file/:dossierId` | — |
| PUT | `/api/tenant/extra-charge-simulations/file/:dossierId` | — |
| GET | `/api/tenant/extra-charge-simulations/file/:dossierId/costing` | — |
| POST | `/api/tenant/extra-charge-simulations/file/:dossierId/costing` | — |
| POST | `/api/tenant/extra-charge-simulations/file/:dossierId/quotation` | — |
| POST | `/api/tenant/extra-charge-simulations/preview` | — |
| POST | `/api/tenant/extra-charge-simulations/quotation` | — |
| GET | `/api/tenant/extra-charge-simulations/rates` | — |
| PUT | `/api/tenant/extra-charge-simulations/rates/line` | — |
| PUT | `/api/tenant/extra-charge-simulations/rates/port` | — |

### `tenant/field-visibility`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/field-visibility/` | — |
| POST | `/api/tenant/field-visibility/` | — |
| DELETE | `/api/tenant/field-visibility/:id` | — |
| GET | `/api/tenant/field-visibility/:id` | — |
| PATCH | `/api/tenant/field-visibility/:id` | — |

### `tenant/final-invoices`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/final-invoices/` | — |
| POST | `/api/tenant/final-invoices/` | — |
| GET | `/api/tenant/final-invoices/:id` | — |
| PATCH | `/api/tenant/final-invoices/:id` | — |
| POST | `/api/tenant/final-invoices/:id/submit` | — |
| GET | `/api/tenant/final-invoices/:id/totals` | — |
| GET | `/api/tenant/final-invoices/already-billed` | — |
| GET | `/api/tenant/final-invoices/by-file` | — |
| GET | `/api/tenant/final-invoices/by-file/totals` | — |
| GET | `/api/tenant/final-invoices/real-costs` | — |
| GET | `/api/tenant/final-invoices/sales-vat` | — |
| GET | `/api/tenant/final-invoices/to-bill` | — |

### `tenant/financial-dictionary`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/financial-dictionary/` | — |
| POST | `/api/tenant/financial-dictionary/` | — |
| GET | `/api/tenant/financial-dictionary/:id` | — |
| PATCH | `/api/tenant/financial-dictionary/:id` | — |
| GET | `/api/tenant/financial-dictionary/:id/360` | — |
| GET | `/api/tenant/financial-dictionary/:id/rate-history` | — |
| DELETE | `/api/tenant/financial-dictionary/:id/rates/:rateId` | — |
| POST | `/api/tenant/financial-dictionary/:id/rates/apply-all` | — |
| POST | `/api/tenant/financial-dictionary/:id/rates/supersede` | — |
| POST | `/api/tenant/financial-dictionary/:id/siblings` | — |
| GET | `/api/tenant/financial-dictionary/:id/spend` | — |
| GET | `/api/tenant/financial-dictionary/:id/spend/documents` | — |
| GET | `/api/tenant/financial-dictionary/:id/usage/:kind` | — |
| POST | `/api/tenant/financial-dictionary/import/commit` | — |
| POST | `/api/tenant/financial-dictionary/import/errors` | — |
| GET | `/api/tenant/financial-dictionary/import/template` | — |
| POST | `/api/tenant/financial-dictionary/import/validate` | — |
| GET | `/api/tenant/financial-dictionary/posting-review` | — |
| POST | `/api/tenant/financial-dictionary/posting-review` | — |
| POST | `/api/tenant/financial-dictionary/posting-suggestion` | — |
| GET | `/api/tenant/financial-dictionary/refs` | — |
| POST | `/api/tenant/financial-dictionary/refs` | — |
| PATCH | `/api/tenant/financial-dictionary/refs/:id` | — |
| GET | `/api/tenant/financial-dictionary/search` | — |
| GET | `/api/tenant/financial-dictionary/siblings` | — |
| GET | `/api/tenant/financial-dictionary/siblings/unpaired` | — |

### `tenant/financing`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/financing/` | — |
| POST | `/api/tenant/financing/` | — |
| GET | `/api/tenant/financing/:id` | — |
| PATCH | `/api/tenant/financing/:id` | — |
| PUT | `/api/tenant/financing/:id` | — |
| POST | `/api/tenant/financing/:id/approve` | — |
| POST | `/api/tenant/financing/:id/ask` | — |
| POST | `/api/tenant/financing/:id/ask-fee` | — |
| POST | `/api/tenant/financing/:id/cancel` | — |
| POST | `/api/tenant/financing/:id/changes/:changeId/approve` | — |
| POST | `/api/tenant/financing/:id/changes/:changeId/reject` | — |
| POST | `/api/tenant/financing/:id/changes/:changeId/withdraw` | — |
| POST | `/api/tenant/financing/:id/close` | — |
| PUT | `/api/tenant/financing/:id/files` | — |
| GET | `/api/tenant/financing/:id/history` | — |
| POST | `/api/tenant/financing/:id/interest` | — |
| POST | `/api/tenant/financing/:id/penalty` | — |
| GET | `/api/tenant/financing/:id/proposal` | — |
| POST | `/api/tenant/financing/:id/rate` | — |
| POST | `/api/tenant/financing/:id/receive` | — |
| POST | `/api/tenant/financing/:id/reject` | — |
| PUT | `/api/tenant/financing/:id/reminders` | — |
| POST | `/api/tenant/financing/:id/repayments` | — |
| POST | `/api/tenant/financing/:id/repayments/:repaymentId/approve` | — |
| POST | `/api/tenant/financing/:id/repayments/:repaymentId/reject` | — |
| POST | `/api/tenant/financing/:id/repayments/:repaymentId/withdraw` | — |
| POST | `/api/tenant/financing/:id/requests/:requestId/bank-took` | — |
| PUT | `/api/tenant/financing/:id/schedule` | — |
| POST | `/api/tenant/financing/:id/undo-receive` | — |
| GET | `/api/tenant/financing/accounts` | — |
| PUT | `/api/tenant/financing/accounts` | — |
| GET | `/api/tenant/financing/choices` | — |
| GET | `/api/tenant/financing/due` | — |
| GET | `/api/tenant/financing/parties` | — |
| PATCH | `/api/tenant/financing/parties/:id` | — |
| GET | `/api/tenant/financing/summary` | — |

### `tenant/fuel`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/fuel/` | — |
| POST | `/api/tenant/fuel/` | — |
| DELETE | `/api/tenant/fuel/:id` | — |
| GET | `/api/tenant/fuel/:id` | — |
| PATCH | `/api/tenant/fuel/:id` | — |

### `tenant/geo-places`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/geo-places/` | — |
| POST | `/api/tenant/geo-places/` | — |
| POST | `/api/tenant/geo-places/confirm` | — |
| GET | `/api/tenant/geo-places/search` | — |
| GET | `/api/tenant/geo-places/starter` | — |

### `tenant/goods-received`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/goods-received/` | — |
| POST | `/api/tenant/goods-received/` | — |
| GET | `/api/tenant/goods-received/:id` | — |
| POST | `/api/tenant/goods-received/:id/delivery-note` | — |
| POST | `/api/tenant/goods-received/:id/send-to-warehouse` | — |
| GET | `/api/tenant/goods-received/delivery-notes` | — |

### `tenant/help`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/help/` | — |
| POST | `/api/tenant/help/answer` | — |
| GET | `/api/tenant/help/chapters/:slug` | — |
| GET | `/api/tenant/help/for-screen` | — |
| GET | `/api/tenant/help/images/:chapter/:file` | — |
| POST | `/api/tenant/help/search` | — |
| GET | `/api/tenant/help/videos/` | — |
| GET | `/api/tenant/help/videos/:slug` | — |
| GET | `/api/tenant/help/videos/:slug/captions/:lang` | — |
| GET | `/api/tenant/help/videos/:slug/poster` | — |
| GET | `/api/tenant/help/videos/:slug/stream` | — |
| GET | `/api/tenant/help/videos/:slug/viewers` | — |
| POST | `/api/tenant/help/videos/:slug/views` | — |
| PATCH | `/api/tenant/help/videos/:slug/views/:viewId` | — |

### `tenant/hr`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/hr/discipline/` | — |
| GET | `/api/tenant/hr/discipline/exemptions/:employeeId` | — |
| PUT | `/api/tenant/hr/discipline/exemptions/:employeeId` | — |
| GET | `/api/tenant/hr/discipline/summary` | — |
| GET | `/api/tenant/hr/queries/` | — |
| POST | `/api/tenant/hr/queries/` | — |
| DELETE | `/api/tenant/hr/queries/:id` | — |
| GET | `/api/tenant/hr/queries/:id` | — |
| PATCH | `/api/tenant/hr/queries/:id` | — |
| POST | `/api/tenant/hr/queries/:id/answer` | — |
| POST | `/api/tenant/hr/queries/:id/close` | — |
| POST | `/api/tenant/hr/queries/:id/respond` | — |
| GET | `/api/tenant/hr/queries/deadline` | — |
| GET | `/api/tenant/hr/queries/mine` | — |
| GET | `/api/tenant/hr/sanctions/` | — |
| POST | `/api/tenant/hr/sanctions/` | — |
| DELETE | `/api/tenant/hr/sanctions/:id` | — |
| GET | `/api/tenant/hr/sanctions/:id` | — |
| PATCH | `/api/tenant/hr/sanctions/:id` | — |
| POST | `/api/tenant/hr/sanctions/:id/approve` | — |
| POST | `/api/tenant/hr/sanctions/:id/drop` | — |
| POST | `/api/tenant/hr/sanctions/:id/issue` | — |
| POST | `/api/tenant/hr/sanctions/:id/lift` | — |
| POST | `/api/tenant/hr/sanctions/:id/reject` | — |
| GET | `/api/tenant/hr/sanctions/mine` | — |

### `tenant/inbound`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/inbound/` | — |
| POST | `/api/tenant/inbound/` | — |
| DELETE | `/api/tenant/inbound/:id` | — |
| GET | `/api/tenant/inbound/:id` | — |
| PATCH | `/api/tenant/inbound/:id` | — |
| POST | `/api/tenant/inbound/:id/qa` | — |

### `tenant/incidents`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/incidents/` | — |
| POST | `/api/tenant/incidents/` | — |
| DELETE | `/api/tenant/incidents/:id` | — |
| GET | `/api/tenant/incidents/:id` | — |
| PATCH | `/api/tenant/incidents/:id` | — |
| POST | `/api/tenant/incidents/:id/status` | — |

### `tenant/insights`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/insights/` | — |
| POST | `/api/tenant/insights/` | — |
| DELETE | `/api/tenant/insights/:id` | yes |
| GET | `/api/tenant/insights/:id` | — |
| PATCH | `/api/tenant/insights/:id` | — |
| DELETE | `/api/tenant/insights/:id/byline-photo` | yes |
| POST | `/api/tenant/insights/:id/byline-photo` | — |
| DELETE | `/api/tenant/insights/:id/cover` | yes |
| POST | `/api/tenant/insights/:id/cover` | — |
| POST | `/api/tenant/insights/:id/gallery` | — |
| PUT | `/api/tenant/insights/:id/gallery` | — |
| POST | `/api/tenant/insights/:id/pin` | — |
| POST | `/api/tenant/insights/:id/publish` | — |
| POST | `/api/tenant/insights/import` | — |

### `tenant/intake`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/intake/enquiries` | — |
| POST | `/api/tenant/intake/enquiries` | — |
| GET | `/api/tenant/intake/enquiries/:id` | — |
| PATCH | `/api/tenant/intake/enquiries/:id` | — |
| GET | `/api/tenant/intake/enquiries/:id/attachments/:docId` | — |
| POST | `/api/tenant/intake/enquiries/:id/read` | — |
| POST | `/api/tenant/intake/enquiries/:id/reply-attachments` | — |
| GET | `/api/tenant/intake/enquiries/:id/reply-window` | — |
| POST | `/api/tenant/intake/enquiries/:id/respond` | — |
| POST | `/api/tenant/intake/enquiries/:id/transition` | — |
| POST | `/api/tenant/intake/enquiries/:id/triage` | — |
| GET | `/api/tenant/intake/enquiries/export.csv` | — |
| GET | `/api/tenant/intake/enquiries/tiles` | — |
| POST | `/api/tenant/intake/website-mail/test` | — |

### `tenant/inventory`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/inventory/` | — |
| POST | `/api/tenant/inventory/` | — |
| DELETE | `/api/tenant/inventory/:id` | — |
| GET | `/api/tenant/inventory/:id` | — |
| PATCH | `/api/tenant/inventory/:id` | — |
| POST | `/api/tenant/inventory/:id/move` | — |
| GET | `/api/tenant/inventory/:id/movements` | — |
| POST | `/api/tenant/inventory/:id/state` | — |

### `tenant/invoice-packages`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/invoice-packages/:id` | — |
| POST | `/api/tenant/invoice-packages/:id/bills` | — |
| DELETE | `/api/tenant/invoice-packages/:id/bills/:docId` | — |
| PATCH | `/api/tenant/invoice-packages/:id/bills/:docId` | — |
| POST | `/api/tenant/invoice-packages/:id/bills/upload` | — |
| GET | `/api/tenant/invoice-packages/:id/check` | — |
| GET | `/api/tenant/invoice-packages/:id/conversations` | — |
| GET | `/api/tenant/invoice-packages/:id/documents` | — |
| GET | `/api/tenant/invoice-packages/:id/pdf` | — |
| PUT | `/api/tenant/invoice-packages/:id/reasons` | — |
| GET | `/api/tenant/invoice-packages/:id/send` | — |
| POST | `/api/tenant/invoice-packages/:id/send` | — |
| GET | `/api/tenant/invoice-packages/:id/sent/:sendId` | — |
| POST | `/api/tenant/invoice-packages/:id/submit` | — |
| POST | `/api/tenant/invoice-packages/:id/withdraw` | — |
| GET | `/api/tenant/invoice-packages/file-ready` | — |

### `tenant/journal-entries`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/journal-entries/` | — |
| POST | `/api/tenant/journal-entries/` | — |
| GET | `/api/tenant/journal-entries/:id` | — |
| POST | `/api/tenant/journal-entries/:id/reverse` | — |

### `tenant/leads`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/leads/` | — |
| POST | `/api/tenant/leads/` | — |
| GET | `/api/tenant/leads/:id` | — |
| PATCH | `/api/tenant/leads/:id` | — |
| GET | `/api/tenant/leads/:id/360` | — |
| POST | `/api/tenant/leads/:id/activities` | — |
| POST | `/api/tenant/leads/:id/archive` | — |
| GET | `/api/tenant/leads/:id/document-request` | — |
| GET | `/api/tenant/leads/:id/mails` | — |
| GET | `/api/tenant/leads/:id/mails/:threadId` | — |
| GET | `/api/tenant/leads/:id/mails/attachments/:attachmentId` | — |
| GET | `/api/tenant/leads/:id/mails/messages/:messageId/remote-image` | — |
| POST | `/api/tenant/leads/:id/make-client` | — |
| PUT | `/api/tenant/leads/:id/next-step` | — |
| POST | `/api/tenant/leads/:id/next-step/done` | — |
| POST | `/api/tenant/leads/:id/reopen` | — |
| GET | `/api/tenant/leads/:id/signatories` | — |
| POST | `/api/tenant/leads/:id/signatories` | — |
| DELETE | `/api/tenant/leads/:id/signatories/:itemId` | — |
| PATCH | `/api/tenant/leads/:id/signatories/:itemId` | — |
| POST | `/api/tenant/leads/clients/:clientId/row` | — |
| GET | `/api/tenant/leads/duplicates` | — |

### `tenant/leave`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/leave/` | — |
| POST | `/api/tenant/leave/` | — |
| DELETE | `/api/tenant/leave/:id` | — |
| GET | `/api/tenant/leave/:id` | — |
| PATCH | `/api/tenant/leave/:id` | — |
| POST | `/api/tenant/leave/:id/cancel` | — |
| POST | `/api/tenant/leave/:id/decision` | — |
| GET | `/api/tenant/leave/:id/document` | — |
| POST | `/api/tenant/leave/adjustments` | — |
| GET | `/api/tenant/leave/approval/:taskId` | — |
| GET | `/api/tenant/leave/approval/:taskId/document` | — |
| GET | `/api/tenant/leave/balances/:employeeId` | — |
| POST | `/api/tenant/leave/evidence` | — |
| GET | `/api/tenant/leave/holidays` | — |
| POST | `/api/tenant/leave/holidays` | — |
| DELETE | `/api/tenant/leave/holidays/:id` | — |
| GET | `/api/tenant/leave/ledger/:employeeId` | — |
| GET | `/api/tenant/leave/mine` | — |
| POST | `/api/tenant/leave/mine` | — |
| POST | `/api/tenant/leave/mine/:id/cancel` | — |
| GET | `/api/tenant/leave/mine/balances` | — |
| POST | `/api/tenant/leave/mine/evidence` | — |
| GET | `/api/tenant/leave/mine/quote` | — |
| GET | `/api/tenant/leave/overrides` | — |
| PUT | `/api/tenant/leave/overrides` | — |
| DELETE | `/api/tenant/leave/overrides/:id` | — |
| GET | `/api/tenant/leave/quote` | — |
| GET | `/api/tenant/leave/types` | — |
| POST | `/api/tenant/leave/types` | — |
| PATCH | `/api/tenant/leave/types/:id` | — |

### `tenant/legal-forms`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/legal-forms/` | — |
| GET | `/api/tenant/legal-forms/:source/:country/:code` | — |

### `tenant/locations`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/locations/` | — |
| POST | `/api/tenant/locations/` | — |
| DELETE | `/api/tenant/locations/:id` | — |
| GET | `/api/tenant/locations/:id` | — |
| PATCH | `/api/tenant/locations/:id` | — |

### `tenant/mail`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/mail/access-log` | — |
| GET | `/api/tenant/mail/archive/verify` | — |
| POST | `/api/tenant/mail/assist/compose` | — |
| POST | `/api/tenant/mail/assist/draft` | — |
| POST | `/api/tenant/mail/assist/extractions/:id/dismiss` | — |
| POST | `/api/tenant/mail/assist/extractions/:id/review` | — |
| POST | `/api/tenant/mail/assist/guardrails` | — |
| POST | `/api/tenant/mail/assist/ocr/:attachmentId` | — |
| GET | `/api/tenant/mail/assist/ocr/pending` | — |
| POST | `/api/tenant/mail/assist/rewrite` | — |
| POST | `/api/tenant/mail/assist/search` | — |
| POST | `/api/tenant/mail/assist/summary` | — |
| POST | `/api/tenant/mail/assist/transcribe` | — |
| POST | `/api/tenant/mail/assist/translate` | — |
| POST | `/api/tenant/mail/assist/voice` | — |
| GET | `/api/tenant/mail/attachments/:attachmentId/download` | — |
| POST | `/api/tenant/mail/attachments/from-vault` | — |
| POST | `/api/tenant/mail/attachments/upload` | — |
| GET | `/api/tenant/mail/autodiscover` | — |
| GET | `/api/tenant/mail/bounces` | — |
| POST | `/api/tenant/mail/bounces/check` | — |
| GET | `/api/tenant/mail/business-hours` | — |
| PUT | `/api/tenant/mail/business-hours` | — |
| GET | `/api/tenant/mail/catalogue` | — |
| POST | `/api/tenant/mail/catalogue` | — |
| PATCH | `/api/tenant/mail/catalogue/:key` | — |
| GET | `/api/tenant/mail/client/:id/timeline` | — |
| GET | `/api/tenant/mail/commands` | — |
| POST | `/api/tenant/mail/commands/:key` | — |
| GET | `/api/tenant/mail/connect-methods` | — |
| GET | `/api/tenant/mail/connections` | — |
| POST | `/api/tenant/mail/connections` | — |
| PATCH | `/api/tenant/mail/connections/:id` | — |
| POST | `/api/tenant/mail/connections/:id/default` | — |
| POST | `/api/tenant/mail/connections/:id/disconnect` | — |
| GET | `/api/tenant/mail/connections/:id/sync` | — |
| POST | `/api/tenant/mail/connections/:id/sync` | — |
| POST | `/api/tenant/mail/connections/:id/test` | — |
| GET | `/api/tenant/mail/context` | — |
| GET | `/api/tenant/mail/context/:tab` | — |
| GET | `/api/tenant/mail/conversations` | — |
| GET | `/api/tenant/mail/cpanel-preset` | — |
| GET | `/api/tenant/mail/drafts` | — |
| POST | `/api/tenant/mail/drafts` | — |
| DELETE | `/api/tenant/mail/drafts/:id` | — |
| GET | `/api/tenant/mail/drafts/:id` | — |
| GET | `/api/tenant/mail/drafts/:id/attachments` | — |
| DELETE | `/api/tenant/mail/drafts/:id/attachments/:attachmentId` | — |
| GET | `/api/tenant/mail/folders` | — |
| POST | `/api/tenant/mail/folders/empty` | — |
| DELETE | `/api/tenant/mail/followup/:id` | — |
| GET | `/api/tenant/mail/followups` | — |
| PUT | `/api/tenant/mail/holidays` | — |
| GET | `/api/tenant/mail/image-trust` | — |
| POST | `/api/tenant/mail/image-trust` | — |
| DELETE | `/api/tenant/mail/image-trust/:id` | — |
| GET | `/api/tenant/mail/inbox` | — |
| POST | `/api/tenant/mail/intake/:id/file` | — |
| POST | `/api/tenant/mail/intake/:id/reject` | — |
| GET | `/api/tenant/mail/intake/chase/:clientId` | — |
| GET | `/api/tenant/mail/mailboxes` | — |
| GET | `/api/tenant/mail/mailboxes/:id/allowance` | — |
| POST | `/api/tenant/mail/mailboxes/:id/archive` | — |
| POST | `/api/tenant/mail/mailboxes/:id/handover` | — |
| PATCH | `/api/tenant/mail/mailboxes/:id/limits` | — |
| GET | `/api/tenant/mail/mailboxes/:id/members` | — |
| POST | `/api/tenant/mail/mailboxes/:id/members` | — |
| DELETE | `/api/tenant/mail/mailboxes/:id/members/:userId` | — |
| GET | `/api/tenant/mail/mailboxes/mine` | — |
| POST | `/api/tenant/mail/mailboxes/shared` | — |
| GET | `/api/tenant/mail/me` | — |
| GET | `/api/tenant/mail/messages/:id/extractions` | — |
| GET | `/api/tenant/mail/oauth/google/callback` | — |
| GET | `/api/tenant/mail/oauth/google/start` | — |
| GET | `/api/tenant/mail/oauth/google/start/shared` | — |
| GET | `/api/tenant/mail/oauth/microsoft/admin-consent` | — |
| GET | `/api/tenant/mail/oauth/microsoft/admin-consent/callback` | — |
| GET | `/api/tenant/mail/oauth/microsoft/callback` | — |
| GET | `/api/tenant/mail/oauth/microsoft/start` | — |
| GET | `/api/tenant/mail/oauth/microsoft/start/shared` | — |
| GET | `/api/tenant/mail/outbox` | — |
| GET | `/api/tenant/mail/recipients` | — |
| GET | `/api/tenant/mail/secure-links` | — |
| POST | `/api/tenant/mail/secure-links` | — |
| POST | `/api/tenant/mail/secure-links/:id/revoke` | — |
| GET | `/api/tenant/mail/secure-links/:id/views` | — |
| POST | `/api/tenant/mail/send` | — |
| GET | `/api/tenant/mail/send-points` | — |
| DELETE | `/api/tenant/mail/send-points/:key` | — |
| PUT | `/api/tenant/mail/send-points/:key` | — |
| POST | `/api/tenant/mail/send/:id/cancel` | — |
| POST | `/api/tenant/mail/send/:id/retry` | — |
| GET | `/api/tenant/mail/senders` | — |
| POST | `/api/tenant/mail/senders` | — |
| PATCH | `/api/tenant/mail/senders/:id` | — |
| GET | `/api/tenant/mail/sent` | — |
| GET | `/api/tenant/mail/server-drafts` | — |
| POST | `/api/tenant/mail/server-drafts/:id/continue` | — |
| GET | `/api/tenant/mail/settings/undo-window` | — |
| PUT | `/api/tenant/mail/settings/undo-window` | — |
| GET | `/api/tenant/mail/signature` | — |
| PUT | `/api/tenant/mail/signature` | — |
| GET | `/api/tenant/mail/signature/addresses` | — |
| PUT | `/api/tenant/mail/signature/addresses` | — |
| POST | `/api/tenant/mail/signature/batch` | — |
| GET | `/api/tenant/mail/signature/card` | — |
| GET | `/api/tenant/mail/signature/copy` | — |
| GET | `/api/tenant/mail/signature/diagnose` | — |
| GET | `/api/tenant/mail/signature/palette` | — |
| GET | `/api/tenant/mail/signature/png` | — |
| POST | `/api/tenant/mail/signature/png` | — |
| GET | `/api/tenant/mail/signature/preview` | — |
| GET | `/api/tenant/mail/signature/staff` | — |
| GET | `/api/tenant/mail/signature/staff/:userId/copy` | — |
| POST | `/api/tenant/mail/signature/staff/:userId/send` | — |
| GET | `/api/tenant/mail/signature/templates` | — |
| PATCH | `/api/tenant/mail/signature/templates/:id` | — |
| GET | `/api/tenant/mail/signature/templates/:id/motto` | — |
| POST | `/api/tenant/mail/signature/templates/:id/motto` | — |
| GET | `/api/tenant/mail/signature/templates/:id/notices` | — |
| POST | `/api/tenant/mail/signature/templates/:id/notices` | — |
| PUT | `/api/tenant/mail/signature/templates/:id/palette` | — |
| GET | `/api/tenant/mail/sla-policies` | — |
| POST | `/api/tenant/mail/sla-policies` | — |
| PATCH | `/api/tenant/mail/sla-policies/:id` | — |
| POST | `/api/tenant/mail/suggestions/accept-batch` | — |
| GET | `/api/tenant/mail/thread` | — |
| GET | `/api/tenant/mail/thread/:id` | — |
| GET | `/api/tenant/mail/thread/:id/attachments` | — |
| GET | `/api/tenant/mail/thread/:id/body` | — |
| POST | `/api/tenant/mail/thread/:id/link` | — |
| POST | `/api/tenant/mail/thread/:id/read` | — |
| GET | `/api/tenant/mail/thread/:id/remote-image` | — |
| POST | `/api/tenant/mail/thread/:id/reply` | — |
| GET | `/api/tenant/mail/thread/:id/source` | — |
| GET | `/api/tenant/mail/threads` | — |
| DELETE | `/api/tenant/mail/threads/:id` | — |
| GET | `/api/tenant/mail/threads/:id` | — |
| POST | `/api/tenant/mail/threads/:id/assign` | — |
| DELETE | `/api/tenant/mail/threads/:id/bind` | — |
| POST | `/api/tenant/mail/threads/:id/bind` | — |
| POST | `/api/tenant/mail/threads/:id/breakglass` | — |
| GET | `/api/tenant/mail/threads/:id/cards` | — |
| GET | `/api/tenant/mail/threads/:id/cards/:card/readiness` | — |
| GET | `/api/tenant/mail/threads/:id/certified-copies` | — |
| POST | `/api/tenant/mail/threads/:id/certified-copies` | — |
| GET | `/api/tenant/mail/threads/:id/certified-copies/:copyId/download` | — |
| POST | `/api/tenant/mail/threads/:id/certified-copies/:copyId/retry` | — |
| POST | `/api/tenant/mail/threads/:id/certified-copies/:copyId/withdraw` | — |
| POST | `/api/tenant/mail/threads/:id/claim` | — |
| POST | `/api/tenant/mail/threads/:id/convert` | — |
| POST | `/api/tenant/mail/threads/:id/converted` | — |
| POST | `/api/tenant/mail/threads/:id/followup` | — |
| GET | `/api/tenant/mail/threads/:id/intake` | — |
| DELETE | `/api/tenant/mail/threads/:id/lock` | — |
| POST | `/api/tenant/mail/threads/:id/lock` | — |
| POST | `/api/tenant/mail/threads/:id/move` | — |
| GET | `/api/tenant/mail/threads/:id/notes` | — |
| POST | `/api/tenant/mail/threads/:id/notes` | — |
| POST | `/api/tenant/mail/threads/:id/read` | — |
| POST | `/api/tenant/mail/threads/:id/share` | — |
| DELETE | `/api/tenant/mail/threads/:id/share/:userId` | — |
| GET | `/api/tenant/mail/threads/:id/shares` | — |
| POST | `/api/tenant/mail/threads/:id/snooze` | — |
| POST | `/api/tenant/mail/threads/:id/star` | — |
| POST | `/api/tenant/mail/threads/:id/status` | — |
| POST | `/api/tenant/mail/threads/:id/stream` | — |
| GET | `/api/tenant/mail/threads/:id/suggestions` | — |
| POST | `/api/tenant/mail/threads/:id/suggestions/:sid/accept` | — |
| POST | `/api/tenant/mail/threads/:id/suggestions/:sid/reject` | — |
| PATCH | `/api/tenant/mail/threads/:id/visibility` | — |
| POST | `/api/tenant/mail/threads/bulk` | — |
| GET | `/api/tenant/mail/unread` | — |
| GET | `/api/tenant/mail/verified-domains` | — |
| POST | `/api/tenant/mail/verified-domains` | — |
| DELETE | `/api/tenant/mail/verified-domains/:id` | — |
| POST | `/api/tenant/mail/webhook/google` | — |
| POST | `/api/tenant/mail/webhook/microsoft` | — |
| GET | `/api/tenant/mail/zoho-preset` | — |

### `tenant/master-config`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/master-config/:appliesTo` | — |
| PUT | `/api/tenant/master-config/:appliesTo` | — |

### `tenant/me`

| Method | Path | Body validated |
|---|---|---|
| DELETE | `/api/tenant/me/preferences/appearance` | — |
| GET | `/api/tenant/me/preferences/appearance` | — |
| PUT | `/api/tenant/me/preferences/appearance` | yes |
| GET | `/api/tenant/me/preferences/calls` | — |
| PUT | `/api/tenant/me/preferences/calls` | yes |
| GET | `/api/tenant/me/preferences/language` | — |
| PUT | `/api/tenant/me/preferences/language` | yes |
| GET | `/api/tenant/me/preferences/mail` | — |
| PUT | `/api/tenant/me/preferences/mail` | yes |
| GET | `/api/tenant/me/preferences/shell` | — |
| PUT | `/api/tenant/me/preferences/shell` | yes |

### `tenant/meetings`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/meetings/` | — |
| POST | `/api/tenant/meetings/` | — |
| GET | `/api/tenant/meetings/:id` | — |
| PATCH | `/api/tenant/meetings/:id` | — |
| GET | `/api/tenant/meetings/:id/discovery` | — |
| PUT | `/api/tenant/meetings/:id/discovery/:sectionKey` | — |
| POST | `/api/tenant/meetings/:id/discovery/:sectionKey/dictate` | — |
| POST | `/api/tenant/meetings/:id/notes` | — |
| GET | `/api/tenant/meetings/discovery/client/:clientId` | — |
| GET | `/api/tenant/meetings/discovery/lead/:leadId` | — |
| GET | `/api/tenant/meetings/discovery/prompts` | — |
| POST | `/api/tenant/meetings/discovery/prompts` | — |
| PATCH | `/api/tenant/meetings/discovery/prompts/:promptId` | — |

### `tenant/milestone-owners`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/milestone-owners/` | — |
| POST | `/api/tenant/milestone-owners/` | — |
| DELETE | `/api/tenant/milestone-owners/:id` | — |
| GET | `/api/tenant/milestone-owners/:id` | — |
| PATCH | `/api/tenant/milestone-owners/:id` | — |

### `tenant/milestones`

| Method | Path | Body validated |
|---|---|---|
| POST | `/api/tenant/milestones/:id/advance` | — |
| PUT | `/api/tenant/milestones/:id/document` | — |
| PUT | `/api/tenant/milestones/:id/document/shown` | — |
| PUT | `/api/tenant/milestones/:id/free-days` | — |
| PUT | `/api/tenant/milestones/:id/note` | — |
| PUT | `/api/tenant/milestones/:id/place` | — |
| PATCH | `/api/tenant/milestones/:id/public-details` | — |
| POST | `/api/tenant/milestones/:id/put-back` | — |
| POST | `/api/tenant/milestones/:id/reopen` | — |
| PATCH | `/api/tenant/milestones/:id/stage` | — |
| POST | `/api/tenant/milestones/:id/take-off` | — |
| GET | `/api/tenant/milestones/alert-roles` | — |
| POST | `/api/tenant/milestones/apply-to-open-files` | — |
| GET | `/api/tenant/milestones/assumptions/:serviceTypeId` | — |
| PUT | `/api/tenant/milestones/assumptions/:serviceTypeId` | — |
| GET | `/api/tenant/milestones/attribution` | — |
| GET | `/api/tenant/milestones/dossier/:dossierId` | — |
| GET | `/api/tenant/milestones/dossier/:dossierId/commitment` | — |
| PUT | `/api/tenant/milestones/dossier/:dossierId/committed-date` | — |
| GET | `/api/tenant/milestones/dossier/:dossierId/documents` | — |
| POST | `/api/tenant/milestones/dossier/:dossierId/recalculate` | — |
| POST | `/api/tenant/milestones/dossier/:dossierId/stages` | — |
| GET | `/api/tenant/milestones/dossier/:dossierId/taken-off` | — |
| POST | `/api/tenant/milestones/instantiate` | — |
| GET | `/api/tenant/milestones/results` | — |
| PUT | `/api/tenant/milestones/services/:serviceTypeId/stages` | — |
| GET | `/api/tenant/milestones/system-default/:serviceTypeId` | — |
| GET | `/api/tenant/milestones/templates` | — |

### `tenant/my-notes`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/my-notes/` | — |
| DELETE | `/api/tenant/my-notes/:id` | — |
| GET | `/api/tenant/my-notes/:id` | — |
| PUT | `/api/tenant/my-notes/:id` | — |
| DELETE | `/api/tenant/my-notes/:id/for-good` | — |
| GET | `/api/tenant/my-notes/:id/pdf` | — |
| PUT | `/api/tenant/my-notes/:id/reminder` | — |
| POST | `/api/tenant/my-notes/:id/restore` | — |
| PUT | `/api/tenant/my-notes/:id/star` | — |
| GET | `/api/tenant/my-notes/:id/tasks` | — |
| POST | `/api/tenant/my-notes/:id/tidy` | — |
| POST | `/api/tenant/my-notes/:id/tidy/keep` | — |
| POST | `/api/tenant/my-notes/:id/tidy/undo` | — |
| GET | `/api/tenant/my-notes/around` | — |
| GET | `/api/tenant/my-notes/starred-lines` | — |
| POST | `/api/tenant/my-notes/transcribe` | — |

### `tenant/my-signature`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/my-signature/` | — |
| GET | `/api/tenant/my-signature/apply-options` | — |
| GET | `/api/tenant/my-signature/history` | — |
| POST | `/api/tenant/my-signature/history/:id/disown` | — |
| POST | `/api/tenant/my-signature/marks/:kind` | — |
| POST | `/api/tenant/my-signature/marks/:kind/remove` | — |
| GET | `/api/tenant/my-signature/seals` | — |
| POST | `/api/tenant/my-signature/seals/:entityId` | — |
| PUT | `/api/tenant/my-signature/seals/:entityId/holders` | — |
| POST | `/api/tenant/my-signature/seals/:entityId/preview` | — |

### `tenant/notifications`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/notifications/` | — |
| POST | `/api/tenant/notifications/:id/read` | — |
| GET | `/api/tenant/notifications/categories` | — |
| GET | `/api/tenant/notifications/note-people` | — |
| GET | `/api/tenant/notifications/preferences` | — |
| PUT | `/api/tenant/notifications/preferences` | — |
| GET | `/api/tenant/notifications/push/devices` | — |
| GET | `/api/tenant/notifications/push/public-key` | — |
| POST | `/api/tenant/notifications/push/rotate` | — |
| DELETE | `/api/tenant/notifications/push/subscribe` | — |
| POST | `/api/tenant/notifications/push/subscribe` | — |
| POST | `/api/tenant/notifications/push/test` | — |
| POST | `/api/tenant/notifications/read-all` | — |
| GET | `/api/tenant/notifications/summary` | — |
| GET | `/api/tenant/notifications/unread-count` | — |

### `tenant/numbering-schemes`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/numbering-schemes/:moduleKey` | — |
| PUT | `/api/tenant/numbering-schemes/:moduleKey` | — |
| GET | `/api/tenant/numbering-schemes/:moduleKey/renumber` | — |
| POST | `/api/tenant/numbering-schemes/:moduleKey/renumber` | — |
| PUT | `/api/tenant/numbering-schemes/:moduleKey/start` | — |

### `tenant/office-expenses`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/office-expenses/` | — |
| GET | `/api/tenant/office-expenses/:id` | — |
| GET | `/api/tenant/office-expenses/totals` | — |

### `tenant/onboarding`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/onboarding/` | — |
| POST | `/api/tenant/onboarding/` | — |
| DELETE | `/api/tenant/onboarding/:id` | — |
| GET | `/api/tenant/onboarding/:id` | — |
| POST | `/api/tenant/onboarding/:id/cancel` | — |
| POST | `/api/tenant/onboarding/:id/complete` | — |
| POST | `/api/tenant/onboarding/:id/items` | — |
| POST | `/api/tenant/onboarding/:id/reschedule` | — |
| PATCH | `/api/tenant/onboarding/items/:itemId` | — |
| GET | `/api/tenant/onboarding/outstanding` | — |
| GET | `/api/tenant/onboarding/templates` | — |
| POST | `/api/tenant/onboarding/templates` | — |
| GET | `/api/tenant/onboarding/templates/:templateId` | — |
| PATCH | `/api/tenant/onboarding/templates/:templateId` | — |
| POST | `/api/tenant/onboarding/templates/:templateId/items` | — |
| DELETE | `/api/tenant/onboarding/templates/items/:itemId` | — |
| PATCH | `/api/tenant/onboarding/templates/items/:itemId` | — |

### `tenant/operations`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/operations/` | — |
| POST | `/api/tenant/operations/` | — |
| GET | `/api/tenant/operations/:id` | — |
| PATCH | `/api/tenant/operations/:id` | — |
| GET | `/api/tenant/operations/:id/360` | — |
| GET | `/api/tenant/operations/:id/closing` | — |
| GET | `/api/tenant/operations/:id/containers` | — |
| POST | `/api/tenant/operations/:id/containers` | — |
| PUT | `/api/tenant/operations/:id/containers` | — |
| GET | `/api/tenant/operations/:id/documents` | — |
| GET | `/api/tenant/operations/:id/history` | — |
| GET | `/api/tenant/operations/:id/itinerary` | — |
| PUT | `/api/tenant/operations/:id/itinerary` | — |
| POST | `/api/tenant/operations/:id/itinerary/legs` | — |
| DELETE | `/api/tenant/operations/:id/itinerary/legs/:legId` | — |
| PATCH | `/api/tenant/operations/:id/itinerary/legs/:legId` | — |
| POST | `/api/tenant/operations/:id/promote` | — |
| GET | `/api/tenant/operations/:id/report` | — |
| GET | `/api/tenant/operations/:id/shipment-details` | — |
| GET | `/api/tenant/operations/:id/supporting-documents` | — |
| GET | `/api/tenant/operations/:id/supporting-documents/download` | — |
| POST | `/api/tenant/operations/:id/transition` | — |
| POST | `/api/tenant/operations/drafts` | — |
| PUT | `/api/tenant/operations/drafts/:id` | — |
| GET | `/api/tenant/operations/in-charge-candidates` | — |

### `tenant/outbound`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/outbound/` | — |
| POST | `/api/tenant/outbound/` | — |
| DELETE | `/api/tenant/outbound/:id` | — |
| GET | `/api/tenant/outbound/:id` | — |
| PATCH | `/api/tenant/outbound/:id` | — |
| GET | `/api/tenant/outbound/:id/lines` | — |
| POST | `/api/tenant/outbound/:id/lines` | — |
| PATCH | `/api/tenant/outbound/:id/lines/:lineId` | — |
| POST | `/api/tenant/outbound/:id/status` | — |

### `tenant/outflows`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/outflows/` | — |
| POST | `/api/tenant/outflows/lines/:lineKey/reclassify` | — |
| GET | `/api/tenant/outflows/reconciliation` | — |
| GET | `/api/tenant/outflows/summary` | — |

### `tenant/party-document-types`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/party-document-types/` | — |
| POST | `/api/tenant/party-document-types/` | — |
| DELETE | `/api/tenant/party-document-types/:id` | — |
| GET | `/api/tenant/party-document-types/:id` | — |
| PATCH | `/api/tenant/party-document-types/:id` | — |

### `tenant/payment-requests`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/payment-requests/mine/` | — |
| POST | `/api/tenant/payment-requests/mine/` | — |
| GET | `/api/tenant/payment-requests/mine/:id` | — |
| PATCH | `/api/tenant/payment-requests/mine/:id` | — |
| GET | `/api/tenant/payment-requests/mine/:id/budget` | — |
| POST | `/api/tenant/payment-requests/mine/:id/import-costing` | — |
| POST | `/api/tenant/payment-requests/mine/:id/justify` | — |
| POST | `/api/tenant/payment-requests/mine/:id/payments/:paymentId/receipt` | — |
| POST | `/api/tenant/payment-requests/mine/:id/receipts` | — |
| POST | `/api/tenant/payment-requests/mine/:id/transition` | — |
| GET | `/api/tenant/payment-requests/mine/files` | — |
| GET | `/api/tenant/payment-requests/mine/files/:dossierId/costing` | — |
| GET | `/api/tenant/payment-requests/mine/kpis` | — |

### `tenant/payroll`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/payroll/` | — |
| POST | `/api/tenant/payroll/` | — |
| DELETE | `/api/tenant/payroll/:id` | — |
| GET | `/api/tenant/payroll/:id` | — |
| POST | `/api/tenant/payroll/:id/cancel` | — |
| POST | `/api/tenant/payroll/:id/compute` | — |
| GET | `/api/tenant/payroll/:id/pay-list` | — |
| POST | `/api/tenant/payroll/:id/payslips/send` | — |
| POST | `/api/tenant/payroll/:id/post` | — |
| POST | `/api/tenant/payroll/:id/status` | — |
| GET | `/api/tenant/payroll/advance-requests` | — |
| GET | `/api/tenant/payroll/advance-requests/:requestId` | — |
| GET | `/api/tenant/payroll/advance-requests/:requestId/agreement` | — |
| GET | `/api/tenant/payroll/advance-requests/:requestId/agreement/view` | — |
| POST | `/api/tenant/payroll/advance-requests/:requestId/approve` | — |
| POST | `/api/tenant/payroll/advance-requests/:requestId/decline` | — |
| GET | `/api/tenant/payroll/advance-requests/mine` | — |
| POST | `/api/tenant/payroll/advance-requests/mine` | — |
| GET | `/api/tenant/payroll/advance-requests/mine/:requestId/agreement` | — |
| GET | `/api/tenant/payroll/advance-requests/mine/:requestId/agreement/view` | — |
| POST | `/api/tenant/payroll/advance-requests/mine/:requestId/cancel` | — |
| POST | `/api/tenant/payroll/advance-requests/mine/:requestId/sign` | — |
| GET | `/api/tenant/payroll/advances` | — |
| POST | `/api/tenant/payroll/advances` | — |
| GET | `/api/tenant/payroll/advances/:advanceId` | — |
| PATCH | `/api/tenant/payroll/advances/:advanceId` | — |
| POST | `/api/tenant/payroll/advances/:advanceId/cancel` | — |
| GET | `/api/tenant/payroll/advances/:advanceId/evidence` | — |
| POST | `/api/tenant/payroll/advances/:advanceId/evidence` | — |
| GET | `/api/tenant/payroll/advances/mine` | — |
| GET | `/api/tenant/payroll/advances/summary` | — |
| GET | `/api/tenant/payroll/config` | — |
| POST | `/api/tenant/payroll/config` | — |
| GET | `/api/tenant/payroll/config/effective` | — |
| GET | `/api/tenant/payroll/employees/:employeeId/payslips` | — |
| GET | `/api/tenant/payroll/mine` | — |
| POST | `/api/tenant/payroll/mine/:runItemId/acknowledge` | — |
| GET | `/api/tenant/payroll/mine/:runItemId/pdf` | — |
| DELETE | `/api/tenant/payroll/payslips/:runItemId/arrears` | — |
| POST | `/api/tenant/payroll/payslips/:runItemId/corrections` | — |
| GET | `/api/tenant/payroll/rates` | — |

### `tenant/permissions`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/permissions/` | — |
| POST | `/api/tenant/permissions/` | — |
| DELETE | `/api/tenant/permissions/:id` | — |
| GET | `/api/tenant/permissions/:id` | — |
| PATCH | `/api/tenant/permissions/:id` | — |
| POST | `/api/tenant/permissions/copy` | — |
| PUT | `/api/tenant/permissions/grant` | — |
| PUT | `/api/tenant/permissions/level` | — |
| GET | `/api/tenant/permissions/matrix` | — |
| GET | `/api/tenant/permissions/mine` | — |

### `tenant/portal`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/portal/auditor/audit-log` | — |
| GET | `/api/tenant/portal/auditor/conversations` | — |
| POST | `/api/tenant/portal/auditor/conversations` | — |
| GET | `/api/tenant/portal/auditor/conversations/:groupId/files/:attachmentId` | — |
| GET | `/api/tenant/portal/auditor/conversations/:groupId/messages` | — |
| POST | `/api/tenant/portal/auditor/conversations/:groupId/messages` | — |
| POST | `/api/tenant/portal/auditor/conversations/:groupId/read` | — |
| GET | `/api/tenant/portal/auditor/people` | — |
| POST | `/api/tenant/portal/auth/accept` | — |
| POST | `/api/tenant/portal/auth/code` | — |
| POST | `/api/tenant/portal/auth/code/verify` | — |
| POST | `/api/tenant/portal/auth/forgot` | — |
| POST | `/api/tenant/portal/auth/login` | — |
| POST | `/api/tenant/portal/auth/logout` | — |
| POST | `/api/tenant/portal/auth/passkey/login/options` | — |
| POST | `/api/tenant/portal/auth/passkey/login/verify` | — |
| POST | `/api/tenant/portal/auth/passkey/register/options` | — |
| POST | `/api/tenant/portal/auth/passkey/register/verify` | — |
| GET | `/api/tenant/portal/auth/passkeys` | — |
| DELETE | `/api/tenant/portal/auth/passkeys/:id` | — |
| POST | `/api/tenant/portal/auth/refresh` | — |
| GET | `/api/tenant/portal/auth/sessions` | — |
| POST | `/api/tenant/portal/auth/sessions/:id/revoke` | — |
| GET | `/api/tenant/portal/chat/attachments/:attachmentId` | — |
| GET | `/api/tenant/portal/chat/certificate/messages` | — |
| GET | `/api/tenant/portal/chat/certificate/summary` | — |
| GET | `/api/tenant/portal/chat/certificates` | — |
| POST | `/api/tenant/portal/chat/certificates` | — |
| GET | `/api/tenant/portal/chat/certificates/:id/file` | — |
| GET | `/api/tenant/portal/chat/inbox` | — |
| GET | `/api/tenant/portal/chat/messages` | — |
| POST | `/api/tenant/portal/chat/messages` | — |
| POST | `/api/tenant/portal/chat/messages/:messageId/email` | — |
| GET | `/api/tenant/portal/chat/messages/:messageId/recipients` | — |
| GET | `/api/tenant/portal/chat/milestones` | — |
| POST | `/api/tenant/portal/chat/read` | — |
| GET | `/api/tenant/portal/chat/threads` | — |
| GET | `/api/tenant/portal/client` | — |
| GET | `/api/tenant/portal/client-requests` | — |
| POST | `/api/tenant/portal/client-requests` | — |
| GET | `/api/tenant/portal/client-requests/:id/file` | — |
| POST | `/api/tenant/portal/client-requests/:id/review` | — |
| GET | `/api/tenant/portal/client-requests/document-types` | — |
| GET | `/api/tenant/portal/client/billing` | — |
| GET | `/api/tenant/portal/client/chat/attachments/:attachmentId` | — |
| GET | `/api/tenant/portal/client/chat/messages` | — |
| POST | `/api/tenant/portal/client/chat/messages` | — |
| POST | `/api/tenant/portal/client/chat/read` | — |
| GET | `/api/tenant/portal/client/chat/threads` | — |
| GET | `/api/tenant/portal/client/chat/unread` | — |
| GET | `/api/tenant/portal/client/document-types` | — |
| GET | `/api/tenant/portal/client/documents` | — |
| POST | `/api/tenant/portal/client/documents` | — |
| GET | `/api/tenant/portal/client/documents/:id/download` | — |
| GET | `/api/tenant/portal/client/dossier/:dossierId` | — |
| GET | `/api/tenant/portal/client/home` | — |
| GET | `/api/tenant/portal/client/invoice/:invoiceId` | — |
| GET | `/api/tenant/portal/client/invoice/:invoiceId/documents` | — |
| GET | `/api/tenant/portal/client/invoice/:invoiceId/documents/:docId` | — |
| GET | `/api/tenant/portal/client/invoice/:invoiceId/documents/package` | — |
| GET | `/api/tenant/portal/client/invoice/:invoiceId/documents/zip` | — |
| GET | `/api/tenant/portal/client/invoice/:invoiceId/pdf` | — |
| GET | `/api/tenant/portal/client/messages` | — |
| POST | `/api/tenant/portal/client/messages` | — |
| GET | `/api/tenant/portal/client/messages/export` | — |
| GET | `/api/tenant/portal/client/notifications` | — |
| POST | `/api/tenant/portal/client/notifications` | — |
| GET | `/api/tenant/portal/client/onboarding` | — |
| POST | `/api/tenant/portal/client/payment-proofs` | — |
| GET | `/api/tenant/portal/client/payment-proofs/:id/file` | — |
| POST | `/api/tenant/portal/client/push/subscribe` | — |
| POST | `/api/tenant/portal/client/push/test` | — |
| POST | `/api/tenant/portal/client/push/unsubscribe` | — |
| GET | `/api/tenant/portal/client/quotations` | — |
| GET | `/api/tenant/portal/client/quotations/:id` | — |
| POST | `/api/tenant/portal/client/quotations/:id/accept` | — |
| POST | `/api/tenant/portal/client/quotations/:id/decline` | — |
| POST | `/api/tenant/portal/client/quotations/:id/decline/start` | — |
| GET | `/api/tenant/portal/client/quotations/:id/pdf` | — |
| POST | `/api/tenant/portal/client/quotations/:id/shipment` | — |
| POST | `/api/tenant/portal/client/quotations/:id/sign` | — |
| POST | `/api/tenant/portal/client/quotations/:id/sign/complete` | — |
| POST | `/api/tenant/portal/client/quotations/:id/sign/resend` | — |
| GET | `/api/tenant/portal/client/quote-form` | — |
| GET | `/api/tenant/portal/client/quote-requests` | — |
| POST | `/api/tenant/portal/client/quote-requests` | — |
| GET | `/api/tenant/portal/client/quote-requests/:id` | — |
| POST | `/api/tenant/portal/client/quote-requests/:id/documents` | — |
| GET | `/api/tenant/portal/client/quote-requests/:id/documents/:attachmentId` | — |
| POST | `/api/tenant/portal/client/quote-requests/documents` | — |
| GET | `/api/tenant/portal/client/requests` | — |
| POST | `/api/tenant/portal/client/requests/:id/answer` | — |
| GET | `/api/tenant/portal/client/requests/:id/file` | — |
| POST | `/api/tenant/portal/client/requests/:id/upload` | — |
| GET | `/api/tenant/portal/client/shipments` | — |
| GET | `/api/tenant/portal/client/shipments/:id` | — |
| GET | `/api/tenant/portal/client/shipments/:id/stages/:stageId/document` | — |
| GET | `/api/tenant/portal/client/team` | — |
| POST | `/api/tenant/portal/client/team` | — |
| POST | `/api/tenant/portal/client/team/:id` | — |
| POST | `/api/tenant/portal/client/team/:id/remove` | — |
| GET | `/api/tenant/portal/client/tickets` | — |
| POST | `/api/tenant/portal/client/tickets` | — |
| GET | `/api/tenant/portal/client/tickets/:id` | — |
| POST | `/api/tenant/portal/client/tickets/:id/replies` | — |
| GET | `/api/tenant/portal/clients/:clientId/ask-options` | — |
| POST | `/api/tenant/portal/clients/:clientId/document-requests` | — |
| GET | `/api/tenant/portal/clients/:clientId/document-status` | — |
| GET | `/api/tenant/portal/clients/:clientId/onboarding` | — |
| POST | `/api/tenant/portal/clients/:clientId/onboarding/:stepKey` | — |
| GET | `/api/tenant/portal/clients/:clientId/people` | — |
| POST | `/api/tenant/portal/clients/:clientId/people` | — |
| POST | `/api/tenant/portal/clients/:clientId/people/:id` | — |
| POST | `/api/tenant/portal/clients/:clientId/people/:id/invite` | — |
| POST | `/api/tenant/portal/clients/:clientId/people/:id/revoke` | — |
| GET | `/api/tenant/portal/clients/:clientId/people/invite-options` | — |
| GET | `/api/tenant/portal/invoice-bundles/:invoiceId` | — |
| POST | `/api/tenant/portal/invoice-bundles/:invoiceId` | yes |
| POST | `/api/tenant/portal/invoice-bundles/:invoiceId/withdraw` | — |
| GET | `/api/tenant/portal/me` | — |
| POST | `/api/tenant/portal/me/profile` | — |
| GET | `/api/tenant/portal/messages` | — |
| POST | `/api/tenant/portal/messages` | — |
| GET | `/api/tenant/portal/onboarding` | yes |
| POST | `/api/tenant/portal/onboarding/:clientId/:stepKey` | yes |
| GET | `/api/tenant/portal/payment-proofs` | — |
| POST | `/api/tenant/portal/payment-proofs/:id/confirm` | — |
| GET | `/api/tenant/portal/payment-proofs/:id/file` | — |
| POST | `/api/tenant/portal/payment-proofs/:id/reject` | — |
| GET | `/api/tenant/portal/settings` | — |
| POST | `/api/tenant/portal/settings/invite-defaults` | — |
| POST | `/api/tenant/portal/settings/onboarding-steps` | — |
| POST | `/api/tenant/portal/settings/onboarding-steps/:stepKey` | — |
| POST | `/api/tenant/portal/settings/onboarding-steps/:stepKey/move` | — |
| GET | `/api/tenant/portal/users` | — |
| POST | `/api/tenant/portal/users` | — |
| POST | `/api/tenant/portal/users/:id/password` | — |
| POST | `/api/tenant/portal/users/:id/status` | — |
| POST | `/api/tenant/portal/users/invite` | — |
| GET | `/api/tenant/portal/users/invite-options` | — |

### `tenant/portals`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/portals/access` | — |
| POST | `/api/tenant/portals/access` | — |
| POST | `/api/tenant/portals/access/:id/auditor` | — |
| GET | `/api/tenant/portals/access/:id/conversations` | — |
| GET | `/api/tenant/portals/access/:id/conversations/:groupId/files/:attachmentId` | — |
| GET | `/api/tenant/portals/access/:id/conversations/:groupId/messages` | — |
| POST | `/api/tenant/portals/access/:id/revoke` | — |
| POST | `/api/tenant/portals/access/:id/team` | — |
| GET | `/api/tenant/portals/access/check` | — |
| GET | `/api/tenant/portals/access/portals` | — |
| GET | `/api/tenant/portals/client` | — |
| GET | `/api/tenant/portals/client/dossier/:dossierId` | — |
| GET | `/api/tenant/portals/client/invoice/:invoiceId` | — |

### `tenant/proformas`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/proformas/` | — |
| GET | `/api/tenant/proformas/advances` | — |
| GET | `/api/tenant/proformas/advances/:id` | — |
| GET | `/api/tenant/proformas/deposit-cover` | — |
| POST | `/api/tenant/proformas/pay` | — |

### `tenant/public`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/public/account-opening/:token` | — |
| POST | `/api/tenant/public/account-opening/:token/applications` | yes |
| GET | `/api/tenant/public/account-opening/:token/blank.pdf` | — |
| GET | `/api/tenant/public/account-opening/:token/countries/:country` | — |
| GET | `/api/tenant/public/account-opening/a/:token` | — |
| PUT | `/api/tenant/public/account-opening/a/:token` | — |
| GET | `/api/tenant/public/account-opening/a/:token/countries/:country` | — |
| POST | `/api/tenant/public/account-opening/a/:token/documents` | — |
| DELETE | `/api/tenant/public/account-opening/a/:token/documents/:documentId` | — |
| GET | `/api/tenant/public/account-opening/a/:token/pdf` | — |
| POST | `/api/tenant/public/account-opening/a/:token/sign/complete` | — |
| POST | `/api/tenant/public/account-opening/a/:token/sign/resend` | — |
| POST | `/api/tenant/public/account-opening/a/:token/sign/start` | — |
| GET | `/api/tenant/public/account-opening/companies` | — |
| GET | `/api/tenant/public/corridors/` | — |
| GET | `/api/tenant/public/insights/` | — |
| GET | `/api/tenant/public/insights/:slug` | — |
| GET | `/api/tenant/public/insights/media/:id` | — |
| GET | `/api/tenant/public/intake/attachments/:token` | — |
| GET | `/api/tenant/public/intake/config` | — |
| POST | `/api/tenant/public/intake/contact-enquiries` | yes |
| POST | `/api/tenant/public/intake/messages` | yes |
| POST | `/api/tenant/public/intake/quote-requests` | yes |
| GET | `/api/tenant/public/places/` | — |
| GET | `/api/tenant/public/places/starter` | — |
| GET | `/api/tenant/public/portfolio/` | — |
| GET | `/api/tenant/public/portfolio/:slug` | — |
| GET | `/api/tenant/public/portfolio/media/:id` | — |
| GET | `/api/tenant/public/quotations/:token` | — |
| POST | `/api/tenant/public/quotations/:token/accept` | — |
| POST | `/api/tenant/public/quotations/:token/accept/complete` | — |
| POST | `/api/tenant/public/quotations/:token/accept/resend` | — |
| POST | `/api/tenant/public/quotations/:token/accept/start` | — |
| POST | `/api/tenant/public/quotations/:token/decline` | — |
| POST | `/api/tenant/public/quotations/:token/decline/start` | — |
| GET | `/api/tenant/public/quotations/:token/pages` | — |
| GET | `/api/tenant/public/quotations/:token/pdf` | — |
| POST | `/api/tenant/public/quotations/:token/shipment` | — |
| GET | `/api/tenant/public/secure/:token` | — |
| GET | `/api/tenant/public/secure/:token/download` | — |
| GET | `/api/tenant/public/services/` | — |
| GET | `/api/tenant/public/services/:slug` | — |
| GET | `/api/tenant/public/services/media/:id` | — |
| GET | `/api/tenant/public/sign/:token` | — |
| POST | `/api/tenant/public/sign/:token/complete` | — |
| POST | `/api/tenant/public/sign/:token/decline` | — |
| GET | `/api/tenant/public/sign/:token/document` | — |
| POST | `/api/tenant/public/sign/:token/otp` | — |
| GET | `/api/tenant/public/sign/:token/pages` | — |
| GET | `/api/tenant/public/sign/:token/print` | — |
| POST | `/api/tenant/public/sign/:token/scan` | — |
| POST | `/api/tenant/public/sign/:token/verify` | — |
| GET | `/api/tenant/public/site/about` | — |
| GET | `/api/tenant/public/site/announcements` | — |
| GET | `/api/tenant/public/site/card.jpg` | — |
| GET | `/api/tenant/public/site/copy` | — |
| GET | `/api/tenant/public/site/documents` | — |
| GET | `/api/tenant/public/site/documents/:key` | — |
| GET | `/api/tenant/public/site/documents/:key/pdf` | — |
| GET | `/api/tenant/public/site/entities` | — |
| GET | `/api/tenant/public/site/images` | — |
| GET | `/api/tenant/public/site/legal` | — |
| GET | `/api/tenant/public/site/media/:id` | — |
| GET | `/api/tenant/public/site/media/:id/:variant` | — |
| GET | `/api/tenant/public/site/pages/:key` | — |
| GET | `/api/tenant/public/site/partners` | — |
| GET | `/api/tenant/public/site/preview/entities` | — |
| GET | `/api/tenant/public/site/preview/media/:id` | — |
| GET | `/api/tenant/public/site/preview/media/:id/:variant` | — |
| GET | `/api/tenant/public/site/social` | — |
| GET | `/api/tenant/public/site/theme` | — |
| GET | `/api/tenant/public/tracking/:reference` | — |

### `tenant/purchase-orders`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/purchase-orders/` | — |
| POST | `/api/tenant/purchase-orders/` | — |
| GET | `/api/tenant/purchase-orders/:id` | — |
| PATCH | `/api/tenant/purchase-orders/:id` | — |
| POST | `/api/tenant/purchase-orders/:id/transition` | — |
| POST | `/api/tenant/purchase-orders/:id/unlock` | — |
| GET | `/api/tenant/purchase-orders/requests` | — |
| GET | `/api/tenant/purchase-orders/requests/:id` | — |

### `tenant/purchase-requests`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/purchase-requests/` | — |
| POST | `/api/tenant/purchase-requests/` | — |
| GET | `/api/tenant/purchase-requests/:id` | — |
| PATCH | `/api/tenant/purchase-requests/:id` | — |
| POST | `/api/tenant/purchase-requests/:id/transition` | — |
| GET | `/api/tenant/purchase-requests/mine` | — |
| POST | `/api/tenant/purchase-requests/mine` | — |
| GET | `/api/tenant/purchase-requests/mine/:id` | — |
| PATCH | `/api/tenant/purchase-requests/mine/:id` | — |
| POST | `/api/tenant/purchase-requests/mine/:id/submit` | — |

### `tenant/q-tickets`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/q-tickets/` | — |
| POST | `/api/tenant/q-tickets/` | — |
| GET | `/api/tenant/q-tickets/:id` | — |
| POST | `/api/tenant/q-tickets/:id/replies` | — |
| POST | `/api/tenant/q-tickets/:id/resolve` | — |
| GET | `/api/tenant/q-tickets/stages/:dossierId/:milestoneId` | — |
| POST | `/api/tenant/q-tickets/stages/:dossierId/:milestoneId/read` | — |
| POST | `/api/tenant/q-tickets/stages/:dossierId/:milestoneId/replies` | — |

### `tenant/quotations`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/quotations/` | — |
| POST | `/api/tenant/quotations/` | — |
| GET | `/api/tenant/quotations/:id` | — |
| PATCH | `/api/tenant/quotations/:id` | — |
| POST | `/api/tenant/quotations/:id/accept` | — |
| GET | `/api/tenant/quotations/:id/acceptance-emails` | — |
| POST | `/api/tenant/quotations/:id/acceptance-file` | — |
| GET | `/api/tenant/quotations/:id/conversations` | — |
| POST | `/api/tenant/quotations/:id/convert` | — |
| POST | `/api/tenant/quotations/:id/decline` | — |
| PUT | `/api/tenant/quotations/:id/deposit` | — |
| POST | `/api/tenant/quotations/:id/draft-sections` | — |
| GET | `/api/tenant/quotations/:id/pdf` | — |
| GET | `/api/tenant/quotations/:id/preview` | — |
| POST | `/api/tenant/quotations/:id/preview` | — |
| POST | `/api/tenant/quotations/:id/revise` | — |
| POST | `/api/tenant/quotations/:id/send` | — |
| GET | `/api/tenant/quotations/:id/send-defaults` | — |
| POST | `/api/tenant/quotations/:id/share` | — |
| POST | `/api/tenant/quotations/:id/share/revoke` | — |
| POST | `/api/tenant/quotations/:id/submit-for-approval` | — |
| POST | `/api/tenant/quotations/:id/transition` | — |
| GET | `/api/tenant/quotations/:id/views` | — |
| POST | `/api/tenant/quotations/:id/withdraw-approval` | — |
| GET | `/api/tenant/quotations/decline-reasons` | — |
| GET | `/api/tenant/quotations/from-costing/:costingId` | — |
| POST | `/api/tenant/quotations/from-costing/:costingId` | — |
| GET | `/api/tenant/quotations/margins` | — |
| GET | `/api/tenant/quotations/pro-formas` | — |
| GET | `/api/tenant/quotations/refusals` | — |
| GET | `/api/tenant/quotations/settings` | — |
| PUT | `/api/tenant/quotations/settings` | — |
| GET | `/api/tenant/quotations/templates` | — |
| POST | `/api/tenant/quotations/templates` | — |
| GET | `/api/tenant/quotations/templates/:templateId` | — |
| PATCH | `/api/tenant/quotations/templates/:templateId` | — |
| GET | `/api/tenant/quotations/templates/:templateId/preview` | — |

### `tenant/quote-requests`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/quote-requests/` | — |
| POST | `/api/tenant/quote-requests/` | — |
| GET | `/api/tenant/quote-requests/:id` | — |
| PATCH | `/api/tenant/quote-requests/:id` | — |
| GET | `/api/tenant/quote-requests/:id/360` | — |
| GET | `/api/tenant/quote-requests/:id/attachments` | — |
| POST | `/api/tenant/quote-requests/:id/attachments` | — |
| DELETE | `/api/tenant/quote-requests/:id/attachments/:attachmentId` | — |
| POST | `/api/tenant/quote-requests/:id/attachments/from-chat` | — |
| POST | `/api/tenant/quote-requests/:id/attachments/from-mail` | — |
| GET | `/api/tenant/quote-requests/:id/mail-files` | — |
| POST | `/api/tenant/quote-requests/:id/mark-won` | — |
| POST | `/api/tenant/quote-requests/:id/open-file` | — |
| POST | `/api/tenant/quote-requests/:id/stage` | — |
| GET | `/api/tenant/quote-requests/client-match` | — |
| GET | `/api/tenant/quote-requests/export.csv` | — |
| GET | `/api/tenant/quote-requests/services` | — |
| GET | `/api/tenant/quote-requests/tiles` | — |

### `tenant/rate-providers`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/rate-providers/` | — |
| POST | `/api/tenant/rate-providers/` | — |
| GET | `/api/tenant/rate-providers/:id` | — |
| PATCH | `/api/tenant/rate-providers/:id` | — |
| POST | `/api/tenant/rate-providers/from-file` | — |

### `tenant/receivables`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/receivables/` | — |
| POST | `/api/tenant/receivables/` | — |
| GET | `/api/tenant/receivables/:id` | — |
| POST | `/api/tenant/receivables/:id/allocations` | — |
| POST | `/api/tenant/receivables/:id/post` | — |
| GET | `/api/tenant/receivables/ageing` | — |
| GET | `/api/tenant/receivables/overdue` | — |
| POST | `/api/tenant/receivables/reminder-letters` | — |
| GET | `/api/tenant/receivables/reminders` | — |

### `tenant/reconciliation`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/reconciliation/` | — |
| POST | `/api/tenant/reconciliation/` | — |
| GET | `/api/tenant/reconciliation/:id` | — |
| POST | `/api/tenant/reconciliation/:id/approve` | — |
| POST | `/api/tenant/reconciliation/:id/document` | — |
| GET | `/api/tenant/reconciliation/cash-counts` | — |
| POST | `/api/tenant/reconciliation/cash-counts` | — |
| POST | `/api/tenant/reconciliation/cash-counts/:id/approve` | — |
| POST | `/api/tenant/reconciliation/cash-counts/:id/attest` | — |
| POST | `/api/tenant/reconciliation/cash-counts/:id/cancel` | — |
| POST | `/api/tenant/reconciliation/cash-counts/:id/document` | — |
| POST | `/api/tenant/reconciliation/lines/:lineId/ignore` | — |
| GET | `/api/tenant/reconciliation/lines/:lineId/matches` | — |
| POST | `/api/tenant/reconciliation/lines/:lineId/propose-entry` | — |
| POST | `/api/tenant/reconciliation/lines/:lineId/record-payment` | — |
| POST | `/api/tenant/reconciliation/matches` | — |
| POST | `/api/tenant/reconciliation/matches/:matchId/confirm` | — |
| POST | `/api/tenant/reconciliation/matches/:matchId/reject` | — |
| GET | `/api/tenant/reconciliation/profiles` | — |
| POST | `/api/tenant/reconciliation/profiles` | — |
| GET | `/api/tenant/reconciliation/statements` | — |
| POST | `/api/tenant/reconciliation/statements` | — |
| GET | `/api/tenant/reconciliation/statements/:id` | — |
| POST | `/api/tenant/reconciliation/statements/:id/match` | — |
| POST | `/api/tenant/reconciliation/statements/preview` | — |
| GET | `/api/tenant/reconciliation/workspace` | — |

### `tenant/record-details`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/record-details/:kind/:id` | — |

### `tenant/reference`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/reference/` | — |
| GET | `/api/tenant/reference/:scope/:documentId` | — |
| GET | `/api/tenant/reference/:scope/files/:fileId` | — |
| GET | `/api/tenant/reference/:scope/files/:fileId/find` | — |
| GET | `/api/tenant/reference/:scope/files/:fileId/map` | — |
| GET | `/api/tenant/reference/:scope/files/:fileId/pages/:page/words` | — |
| POST | `/api/tenant/reference/ask` | — |
| GET | `/api/tenant/reference/asks` | — |
| POST | `/api/tenant/reference/asks` | — |
| GET | `/api/tenant/reference/asks/:requestId` | — |
| POST | `/api/tenant/reference/asks/:requestId/read` | — |
| POST | `/api/tenant/reference/asks/:requestId/stop` | — |
| GET | `/api/tenant/reference/asks/people` | — |
| GET | `/api/tenant/reference/asks/to-read` | — |
| POST | `/api/tenant/reference/own/` | — |
| DELETE | `/api/tenant/reference/own/:documentId` | — |
| PATCH | `/api/tenant/reference/own/:documentId` | — |
| GET | `/api/tenant/reference/own/:documentId/asked` | — |
| POST | `/api/tenant/reference/own/:documentId/editions` | — |
| DELETE | `/api/tenant/reference/own/:documentId/forever` | — |
| POST | `/api/tenant/reference/own/:documentId/restore` | — |
| POST | `/api/tenant/reference/own/:documentId/unpublish` | — |
| DELETE | `/api/tenant/reference/own/editions/:editionId` | — |
| PATCH | `/api/tenant/reference/own/editions/:editionId` | — |
| POST | `/api/tenant/reference/own/editions/:editionId/files` | — |
| POST | `/api/tenant/reference/own/editions/:editionId/publish` | — |
| DELETE | `/api/tenant/reference/own/files/:fileId` | — |
| PATCH | `/api/tenant/reference/own/files/:fileId` | — |
| POST | `/api/tenant/reference/own/files/:fileId/read` | — |
| POST | `/api/tenant/reference/own/files/:fileId/scan` | — |
| POST | `/api/tenant/reference/own/from-document` | — |
| GET | `/api/tenant/reference/own/removed` | — |
| POST | `/api/tenant/reference/own/uploads/:uploadId/finish` | — |
| PUT | `/api/tenant/reference/own/uploads/:uploadId/pieces/:n` | — |
| GET | `/api/tenant/reference/reading/:shelf/:itemId` | — |
| PUT | `/api/tenant/reference/reading/:shelf/:itemId` | — |
| POST | `/api/tenant/reference/reading/:shelf/:itemId/highlights` | — |
| DELETE | `/api/tenant/reference/reading/highlights/:highlightId` | — |
| PATCH | `/api/tenant/reference/reading/highlights/:highlightId` | — |

### `tenant/regie`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/regie/` | — |
| GET | `/api/tenant/regie/:id` | — |
| POST | `/api/tenant/regie/:id/query` | — |
| POST | `/api/tenant/regie/:id/retire` | — |
| POST | `/api/tenant/regie/:id/return-cash` | — |
| POST | `/api/tenant/regie/:id/unage` | — |
| POST | `/api/tenant/regie/:id/write-off` | — |
| POST | `/api/tenant/regie/age-due` | — |
| POST | `/api/tenant/regie/claims/:claimId/confirm` | — |
| POST | `/api/tenant/regie/claims/:claimId/return` | — |
| GET | `/api/tenant/regie/kpis` | — |
| GET | `/api/tenant/regie/mine` | — |
| GET | `/api/tenant/regie/mine/:id` | — |
| POST | `/api/tenant/regie/mine/:id/claims` | — |
| POST | `/api/tenant/regie/mine/:id/proof` | — |
| POST | `/api/tenant/regie/mine/:id/retire` | yes |
| POST | `/api/tenant/regie/mine/:id/return-cash` | yes |
| GET | `/api/tenant/regie/mine/cash-boxes` | — |
| GET | `/api/tenant/regie/watchlist` | — |

### `tenant/reports`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/reports/catalogue` | — |
| GET | `/api/tenant/reports/run/:key` | — |
| GET | `/api/tenant/reports/run/:key/export` | — |
| POST | `/api/tenant/reports/run/:key/pdf` | — |
| GET | `/api/tenant/reports/saved` | — |
| POST | `/api/tenant/reports/saved` | — |
| DELETE | `/api/tenant/reports/saved/:id` | — |
| GET | `/api/tenant/reports/saved/:id/run` | — |
| GET | `/api/tenant/reports/tiles` | — |
| PUT | `/api/tenant/reports/tiles` | — |

### `tenant/roles`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/roles/` | — |
| POST | `/api/tenant/roles/` | — |
| DELETE | `/api/tenant/roles/:id` | — |
| GET | `/api/tenant/roles/:id` | — |
| PATCH | `/api/tenant/roles/:id` | — |
| GET | `/api/tenant/roles/:id/kpi` | — |
| PUT | `/api/tenant/roles/:id/kpi` | yes |

### `tenant/scopes`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/scopes/` | — |
| POST | `/api/tenant/scopes/` | — |
| DELETE | `/api/tenant/scopes/:id` | — |
| GET | `/api/tenant/scopes/:id` | — |
| PATCH | `/api/tenant/scopes/:id` | — |
| PUT | `/api/tenant/scopes/:id/head` | — |
| GET | `/api/tenant/scopes/:id/members` | — |
| POST | `/api/tenant/scopes/:id/members` | — |
| DELETE | `/api/tenant/scopes/:id/members/:userId` | — |
| GET | `/api/tenant/scopes/entities` | — |
| GET | `/api/tenant/scopes/options` | — |
| GET | `/api/tenant/scopes/tree` | — |

### `tenant/search`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/search/` | — |

### `tenant/service-types`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/service-types/` | — |
| POST | `/api/tenant/service-types/` | — |
| DELETE | `/api/tenant/service-types/:id` | — |
| GET | `/api/tenant/service-types/:id` | — |
| PATCH | `/api/tenant/service-types/:id` | — |
| GET | `/api/tenant/service-types/:id/360` | — |
| GET | `/api/tenant/service-types/:id/commercial` | — |
| GET | `/api/tenant/service-types/:id/commercial/:block` | — |
| PUT | `/api/tenant/service-types/:id/containers` | — |
| GET | `/api/tenant/service-types/:id/detail-form` | — |
| DELETE | `/api/tenant/service-types/:id/dictionary/:itemId` | — |
| PUT | `/api/tenant/service-types/:id/dictionary/:itemId` | — |
| GET | `/api/tenant/service-types/:id/field-sets` | — |
| POST | `/api/tenant/service-types/:id/field-sets` | — |
| GET | `/api/tenant/service-types/:id/field-sets/:setId` | — |
| POST | `/api/tenant/service-types/:id/field-sets/:setId/fields` | — |
| DELETE | `/api/tenant/service-types/:id/field-sets/:setId/fields/:fieldId` | — |
| PATCH | `/api/tenant/service-types/:id/field-sets/:setId/fields/:fieldId` | — |
| POST | `/api/tenant/service-types/:id/field-sets/:setId/publish` | — |
| GET | `/api/tenant/service-types/:id/web` | — |
| PUT | `/api/tenant/service-types/:id/web` | — |
| POST | `/api/tenant/service-types/:id/web/ai-copy` | yes |
| PUT | `/api/tenant/service-types/:id/web/faq` | — |
| POST | `/api/tenant/service-types/:id/web/media` | — |
| DELETE | `/api/tenant/service-types/:id/web/media/:docId` | — |
| PUT | `/api/tenant/service-types/:id/web/members` | — |
| POST | `/api/tenant/service-types/:id/web/publish` | — |
| PUT | `/api/tenant/service-types/:id/web/related` | — |
| PUT | `/api/tenant/service-types/:id/web/routing` | — |
| POST | `/api/tenant/service-types/:id/web/unpublish` | — |
| GET | `/api/tenant/service-types/web/groups` | — |
| POST | `/api/tenant/service-types/web/groups` | — |
| DELETE | `/api/tenant/service-types/web/groups/:groupId` | — |
| PATCH | `/api/tenant/service-types/web/groups/:groupId` | — |
| GET | `/api/tenant/service-types/web/routing` | — |
| PUT | `/api/tenant/service-types/web/routing` | — |

### `tenant/sessions`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/sessions/` | — |
| POST | `/api/tenant/sessions/` | — |
| DELETE | `/api/tenant/sessions/:id` | — |
| GET | `/api/tenant/sessions/:id` | — |
| PATCH | `/api/tenant/sessions/:id` | — |
| POST | `/api/tenant/sessions/:id/kill` | — |
| GET | `/api/tenant/sessions/mine` | — |
| POST | `/api/tenant/sessions/mine/revoke-all` | — |
| GET | `/api/tenant/sessions/users/:userId` | — |

### `tenant/settings`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/settings/` | — |
| GET | `/api/tenant/settings/:section` | — |
| DELETE | `/api/tenant/settings/:section/:key` | — |
| GET | `/api/tenant/settings/:section/:key` | — |
| PUT | `/api/tenant/settings/:section/:key` | — |
| POST | `/api/tenant/settings/integration_secret/:key/test` | — |
| GET | `/api/tenant/settings/sections` | — |

### `tenant/signature-boxes`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/signature-boxes/` | — |
| PUT | `/api/tenant/signature-boxes/:docType` | — |

### `tenant/signature-requests`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/signature-requests/` | — |
| POST | `/api/tenant/signature-requests/` | — |
| GET | `/api/tenant/signature-requests/:id` | — |
| POST | `/api/tenant/signature-requests/:id/certificate` | — |
| POST | `/api/tenant/signature-requests/:id/dispatch` | — |
| POST | `/api/tenant/signature-requests/:id/void` | — |
| GET | `/api/tenant/signature-requests/candidates` | — |
| GET | `/api/tenant/signature-requests/email-window` | — |
| POST | `/api/tenant/signature-requests/signatories` | — |

### `tenant/signatures`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/signatures/` | — |
| GET | `/api/tenant/signatures/:id` | — |
| POST | `/api/tenant/signatures/:id/revoke` | — |
| GET | `/api/tenant/signatures/:id/scans` | — |
| POST | `/api/tenant/signatures/copies/:id/confirm` | — |
| POST | `/api/tenant/signatures/copies/:id/refuse` | — |
| POST | `/api/tenant/signatures/ingest` | — |
| POST | `/api/tenant/signatures/ingest/:id/bind` | — |
| POST | `/api/tenant/signatures/ingest/:id/decode` | — |
| POST | `/api/tenant/signatures/ingest/:id/reject` | — |
| GET | `/api/tenant/signatures/ingest/queue` | — |
| POST | `/api/tenant/signatures/internal` | — |
| GET | `/api/tenant/signatures/menu` | — |
| GET | `/api/tenant/signatures/portal` | — |
| POST | `/api/tenant/signatures/print-jobs` | — |
| GET | `/api/tenant/signatures/print-jobs/:id/barcode` | — |
| POST | `/api/tenant/signatures/print-jobs/:id/printed` | — |
| POST | `/api/tenant/signatures/print-jobs/:id/reprint` | — |
| POST | `/api/tenant/signatures/proof/options` | — |
| POST | `/api/tenant/signatures/proof/otp` | — |
| GET | `/api/tenant/signatures/proof/window` | — |
| POST | `/api/tenant/signatures/proof/window/end` | — |
| GET | `/api/tenant/signatures/reasons` | — |
| GET | `/api/tenant/signatures/stats` | — |

### `tenant/site`

| Method | Path | Body validated |
|---|---|---|
| DELETE | `/api/tenant/site/blocks/:blockId` | yes |
| PATCH | `/api/tenant/site/blocks/:blockId` | — |
| GET | `/api/tenant/site/copy/catalogue` | — |
| GET | `/api/tenant/site/meta` | — |
| GET | `/api/tenant/site/pages` | — |
| POST | `/api/tenant/site/pages` | — |
| DELETE | `/api/tenant/site/pages/:pageId` | yes |
| GET | `/api/tenant/site/pages/:pageId` | — |
| PATCH | `/api/tenant/site/pages/:pageId` | — |
| POST | `/api/tenant/site/pages/:pageId/blocks` | — |
| POST | `/api/tenant/site/pages/:pageId/blocks/reorder` | — |
| POST | `/api/tenant/site/pages/:pageId/publish` | — |

### `tenant/site-brand`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/site-brand/documents` | — |
| POST | `/api/tenant/site-brand/documents` | — |
| DELETE | `/api/tenant/site-brand/documents/:id` | — |
| GET | `/api/tenant/site-brand/documents/:id` | — |
| PATCH | `/api/tenant/site-brand/documents/:id` | — |
| GET | `/api/tenant/site-brand/documents/:id/preview.pdf` | — |
| POST | `/api/tenant/site-brand/documents/:id/publish` | — |
| POST | `/api/tenant/site-brand/documents/privacy-draft` | — |
| GET | `/api/tenant/site-brand/images` | — |
| POST | `/api/tenant/site-brand/images/:slot` | — |
| PUT | `/api/tenant/site-brand/images/:slot` | — |
| DELETE | `/api/tenant/site-brand/images/:slot/file` | — |

### `tenant/site-settings`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/site-settings/about` | — |
| PUT | `/api/tenant/site-settings/about` | — |
| GET | `/api/tenant/site-settings/ai-profile` | — |
| PUT | `/api/tenant/site-settings/ai-profile` | — |
| GET | `/api/tenant/site-settings/careers` | — |
| PUT | `/api/tenant/site-settings/careers` | — |
| GET | `/api/tenant/site-settings/credentials` | — |
| POST | `/api/tenant/site-settings/credentials` | — |
| DELETE | `/api/tenant/site-settings/credentials/:id` | — |
| PATCH | `/api/tenant/site-settings/credentials/:id` | — |
| GET | `/api/tenant/site-settings/entities/:id/story` | — |
| PUT | `/api/tenant/site-settings/entities/:id/story` | — |
| GET | `/api/tenant/site-settings/leaders` | — |
| POST | `/api/tenant/site-settings/leaders` | — |
| DELETE | `/api/tenant/site-settings/leaders/:id` | — |
| PATCH | `/api/tenant/site-settings/leaders/:id` | — |
| POST | `/api/tenant/site-settings/media` | — |
| DELETE | `/api/tenant/site-settings/media/:slot/:ownerId` | — |
| GET | `/api/tenant/site-settings/partners` | — |
| POST | `/api/tenant/site-settings/partners` | — |
| DELETE | `/api/tenant/site-settings/partners/:id` | — |
| PATCH | `/api/tenant/site-settings/partners/:id` | — |
| GET | `/api/tenant/site-settings/service-types` | — |
| GET | `/api/tenant/site-settings/social` | — |
| PUT | `/api/tenant/site-settings/social` | — |
| GET | `/api/tenant/site-settings/switches` | — |
| PUT | `/api/tenant/site-settings/switches` | — |
| GET | `/api/tenant/site-settings/theme` | — |
| PUT | `/api/tenant/site-settings/theme` | — |
| GET | `/api/tenant/site-settings/theme/preview` | — |

### `tenant/smartcomm`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/smartcomm/calls` | — |
| POST | `/api/tenant/smartcomm/calls` | — |
| GET | `/api/tenant/smartcomm/calls/:id` | — |
| POST | `/api/tenant/smartcomm/calls/:id/accept` | — |
| POST | `/api/tenant/smartcomm/calls/:id/alive` | — |
| POST | `/api/tenant/smartcomm/calls/:id/decline` | — |
| POST | `/api/tenant/smartcomm/calls/:id/end` | — |
| POST | `/api/tenant/smartcomm/calls/:id/fail` | — |
| POST | `/api/tenant/smartcomm/calls/:id/hangup` | — |
| POST | `/api/tenant/smartcomm/calls/:id/hold` | — |
| POST | `/api/tenant/smartcomm/calls/:id/host` | — |
| POST | `/api/tenant/smartcomm/calls/:id/join` | — |
| POST | `/api/tenant/smartcomm/calls/:id/leave` | — |
| POST | `/api/tenant/smartcomm/calls/:id/live-log` | — |
| POST | `/api/tenant/smartcomm/calls/:id/lock` | — |
| POST | `/api/tenant/smartcomm/calls/:id/mute-all` | — |
| POST | `/api/tenant/smartcomm/calls/:id/people` | — |
| DELETE | `/api/tenant/smartcomm/calls/:id/people/:userId` | — |
| POST | `/api/tenant/smartcomm/calls/:id/people/:userId/mute` | — |
| POST | `/api/tenant/smartcomm/calls/:id/record` | — |
| POST | `/api/tenant/smartcomm/calls/:id/recording` | — |
| POST | `/api/tenant/smartcomm/calls/:id/recording/:side/:part/rerun` | — |
| POST | `/api/tenant/smartcomm/calls/:id/recording/complete` | — |
| POST | `/api/tenant/smartcomm/calls/:id/rejoin` | — |
| POST | `/api/tenant/smartcomm/calls/:id/resume` | — |
| POST | `/api/tenant/smartcomm/calls/:id/screen` | — |
| POST | `/api/tenant/smartcomm/calls/:id/show` | — |
| GET | `/api/tenant/smartcomm/calls/:id/summary` | — |
| POST | `/api/tenant/smartcomm/calls/:id/summary/discard` | — |
| POST | `/api/tenant/smartcomm/calls/:id/summary/later` | — |
| POST | `/api/tenant/smartcomm/calls/:id/summary/regenerate` | — |
| POST | `/api/tenant/smartcomm/calls/:id/summary/send` | — |
| POST | `/api/tenant/smartcomm/calls/:id/switch` | — |
| GET | `/api/tenant/smartcomm/calls/:id/transcript` | — |
| GET | `/api/tenant/smartcomm/calls/:id/turn` | — |
| POST | `/api/tenant/smartcomm/calls/:id/view` | — |
| GET | `/api/tenant/smartcomm/calls/capabilities` | — |
| GET | `/api/tenant/smartcomm/calls/company-settings` | — |
| GET | `/api/tenant/smartcomm/calls/current` | — |
| POST | `/api/tenant/smartcomm/calls/erase-user` | — |
| POST | `/api/tenant/smartcomm/calls/group` | — |
| GET | `/api/tenant/smartcomm/calls/processing` | — |
| GET | `/api/tenant/smartcomm/calls/ringing` | — |
| PUT | `/api/tenant/smartcomm/calls/screen` | — |
| POST | `/api/tenant/smartcomm/calls/test-ring` | — |
| GET | `/api/tenant/smartcomm/certificates/:id/file` | — |
| GET | `/api/tenant/smartcomm/channels` | — |
| POST | `/api/tenant/smartcomm/channels` | — |
| GET | `/api/tenant/smartcomm/channels/:id` | — |
| PATCH | `/api/tenant/smartcomm/channels/:id` | — |
| POST | `/api/tenant/smartcomm/channels/:id/archive` | — |
| GET | `/api/tenant/smartcomm/channels/:id/certificate/messages` | — |
| GET | `/api/tenant/smartcomm/channels/:id/certificate/summary` | — |
| GET | `/api/tenant/smartcomm/channels/:id/certificates` | — |
| POST | `/api/tenant/smartcomm/channels/:id/certificates` | — |
| POST | `/api/tenant/smartcomm/channels/:id/clean-up` | — |
| DELETE | `/api/tenant/smartcomm/channels/:id/draft` | — |
| GET | `/api/tenant/smartcomm/channels/:id/draft` | — |
| PUT | `/api/tenant/smartcomm/channels/:id/draft` | — |
| POST | `/api/tenant/smartcomm/channels/:id/leave` | — |
| POST | `/api/tenant/smartcomm/channels/:id/media` | — |
| GET | `/api/tenant/smartcomm/channels/:id/members` | — |
| POST | `/api/tenant/smartcomm/channels/:id/members` | — |
| DELETE | `/api/tenant/smartcomm/channels/:id/members/:userId` | — |
| PUT | `/api/tenant/smartcomm/channels/:id/members/:userId/role` | — |
| GET | `/api/tenant/smartcomm/channels/:id/messages` | — |
| POST | `/api/tenant/smartcomm/channels/:id/messages` | — |
| POST | `/api/tenant/smartcomm/channels/:id/mute` | yes |
| DELETE | `/api/tenant/smartcomm/channels/:id/photo` | — |
| POST | `/api/tenant/smartcomm/channels/:id/photo` | — |
| POST | `/api/tenant/smartcomm/channels/:id/pin` | — |
| POST | `/api/tenant/smartcomm/channels/:id/read` | — |
| GET | `/api/tenant/smartcomm/channels/:id/scheduled` | — |
| POST | `/api/tenant/smartcomm/channels/:id/scheduled` | — |
| GET | `/api/tenant/smartcomm/channels/:id/shared` | — |
| GET | `/api/tenant/smartcomm/colleagues` | — |
| GET | `/api/tenant/smartcomm/config` | — |
| PUT | `/api/tenant/smartcomm/config/email` | — |
| POST | `/api/tenant/smartcomm/config/email/dns-check` | — |
| POST | `/api/tenant/smartcomm/config/email/test` | — |
| POST | `/api/tenant/smartcomm/config/email/test-send` | — |
| PUT | `/api/tenant/smartcomm/config/whatsapp` | — |
| POST | `/api/tenant/smartcomm/config/whatsapp/test` | — |
| GET | `/api/tenant/smartcomm/diagnostics/runs` | — |
| POST | `/api/tenant/smartcomm/diagnostics/runs` | — |
| GET | `/api/tenant/smartcomm/diagnostics/runs/:id` | — |
| POST | `/api/tenant/smartcomm/diagnostics/runs/:id/finish` | — |
| GET | `/api/tenant/smartcomm/diagnostics/runs/:id/ice` | — |
| POST | `/api/tenant/smartcomm/diagnostics/runs/:id/parts` | — |
| POST | `/api/tenant/smartcomm/diagnostics/runs/:id/ring` | — |
| POST | `/api/tenant/smartcomm/diagnostics/runs/:id/room` | — |
| POST | `/api/tenant/smartcomm/diagnostics/runs/:id/signal` | — |
| PUT | `/api/tenant/smartcomm/diagnostics/runs/:id/steps/:key` | — |
| GET | `/api/tenant/smartcomm/erp/:kind/:id` | — |
| GET | `/api/tenant/smartcomm/erp/kinds` | — |
| GET | `/api/tenant/smartcomm/erp/search` | — |
| GET | `/api/tenant/smartcomm/files/:vaultId` | — |
| GET | `/api/tenant/smartcomm/held-call/` | — |
| POST | `/api/tenant/smartcomm/held-call/alive` | — |
| POST | `/api/tenant/smartcomm/held-call/fail` | — |
| POST | `/api/tenant/smartcomm/held-call/hangup` | — |
| POST | `/api/tenant/smartcomm/held-call/hold` | — |
| POST | `/api/tenant/smartcomm/held-call/join` | — |
| POST | `/api/tenant/smartcomm/held-call/leave` | — |
| POST | `/api/tenant/smartcomm/held-call/recording` | — |
| POST | `/api/tenant/smartcomm/held-call/recording/complete` | — |
| POST | `/api/tenant/smartcomm/held-call/rejoin` | — |
| POST | `/api/tenant/smartcomm/held-call/resume` | — |
| POST | `/api/tenant/smartcomm/held-call/screen` | — |
| POST | `/api/tenant/smartcomm/held-call/show` | — |
| POST | `/api/tenant/smartcomm/held-call/view` | — |
| GET | `/api/tenant/smartcomm/links/image` | — |
| POST | `/api/tenant/smartcomm/links/preview` | — |
| GET | `/api/tenant/smartcomm/media/:mediaId` | — |
| POST | `/api/tenant/smartcomm/media/:mediaId/promote` | — |
| POST | `/api/tenant/smartcomm/media/:mediaId/transcribe` | — |
| GET | `/api/tenant/smartcomm/messages/:id/history` | — |
| DELETE | `/api/tenant/smartcomm/messages/:messageId` | — |
| PATCH | `/api/tenant/smartcomm/messages/:messageId` | — |
| POST | `/api/tenant/smartcomm/messages/:messageId/acknowledge` | — |
| GET | `/api/tenant/smartcomm/messages/:messageId/info` | — |
| POST | `/api/tenant/smartcomm/messages/:messageId/react` | — |
| POST | `/api/tenant/smartcomm/messages/:messageId/star` | — |
| GET | `/api/tenant/smartcomm/people/:userId` | — |
| GET | `/api/tenant/smartcomm/quick-replies` | — |
| POST | `/api/tenant/smartcomm/quick-replies` | — |
| DELETE | `/api/tenant/smartcomm/quick-replies/:id` | — |
| PATCH | `/api/tenant/smartcomm/quick-replies/:id` | — |
| DELETE | `/api/tenant/smartcomm/scheduled/:id` | — |
| PATCH | `/api/tenant/smartcomm/scheduled/:id` | — |
| GET | `/api/tenant/smartcomm/search` | — |
| GET | `/api/tenant/smartcomm/starred` | — |
| GET | `/api/tenant/smartcomm/unread` | — |

### `tenant/sops`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/sops/` | — |
| POST | `/api/tenant/sops/` | — |
| DELETE | `/api/tenant/sops/:id` | — |
| GET | `/api/tenant/sops/:id` | — |
| PATCH | `/api/tenant/sops/:id` | — |
| POST | `/api/tenant/sops/:id/draft` | — |
| POST | `/api/tenant/sops/:id/render` | — |
| POST | `/api/tenant/sops/:id/versions` | — |
| GET | `/api/tenant/sops/rules` | — |
| POST | `/api/tenant/sops/rules` | — |
| DELETE | `/api/tenant/sops/rules/:id` | — |
| GET | `/api/tenant/sops/rules/:id` | — |
| PATCH | `/api/tenant/sops/rules/:id` | — |
| GET | `/api/tenant/sops/summary` | — |

### `tenant/statements`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/statements/balance-sheet` | yes |
| GET | `/api/tenant/statements/cash-flow` | yes |
| GET | `/api/tenant/statements/grand-livre` | yes |
| GET | `/api/tenant/statements/income-statement` | yes |
| GET | `/api/tenant/statements/notes` | yes |
| GET | `/api/tenant/statements/periods` | yes |
| POST | `/api/tenant/statements/periods/close` | — |
| GET | `/api/tenant/statements/trial-balance` | yes |

### `tenant/success-stories`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/success-stories/` | — |
| POST | `/api/tenant/success-stories/` | — |
| GET | `/api/tenant/success-stories/:id` | — |
| PATCH | `/api/tenant/success-stories/:id` | — |
| POST | `/api/tenant/success-stories/:id/media` | — |
| DELETE | `/api/tenant/success-stories/:id/media/:documentId` | — |
| POST | `/api/tenant/success-stories/:id/publish` | — |
| POST | `/api/tenant/success-stories/:id/sign-off` | — |
| POST | `/api/tenant/success-stories/:id/unpublish` | — |
| GET | `/api/tenant/success-stories/eligible-dossiers` | — |
| POST | `/api/tenant/success-stories/generate` | — |

### `tenant/succession`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/succession/` | — |
| POST | `/api/tenant/succession/` | — |
| DELETE | `/api/tenant/succession/:id` | — |
| GET | `/api/tenant/succession/:id` | — |
| PATCH | `/api/tenant/succession/:id` | — |

### `tenant/supplier-invoices`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/supplier-invoices/` | — |
| POST | `/api/tenant/supplier-invoices/` | — |
| GET | `/api/tenant/supplier-invoices/:id` | — |
| PATCH | `/api/tenant/supplier-invoices/:id` | — |
| POST | `/api/tenant/supplier-invoices/:id/match` | — |
| POST | `/api/tenant/supplier-invoices/:id/post` | — |
| POST | `/api/tenant/supplier-invoices/:id/refuse` | — |
| POST | `/api/tenant/supplier-invoices/:id/reverse` | — |
| POST | `/api/tenant/supplier-invoices/:id/submit` | — |
| GET | `/api/tenant/supplier-invoices/budget-lines` | — |
| GET | `/api/tenant/supplier-invoices/charges/:id` | — |
| GET | `/api/tenant/supplier-invoices/orders` | — |
| GET | `/api/tenant/supplier-invoices/orders/:id` | — |

### `tenant/supplier-types`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/supplier-types/` | — |
| POST | `/api/tenant/supplier-types/` | — |
| DELETE | `/api/tenant/supplier-types/:id` | — |
| GET | `/api/tenant/supplier-types/:id` | — |
| PATCH | `/api/tenant/supplier-types/:id` | — |

### `tenant/suppliers`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/suppliers/` | — |
| POST | `/api/tenant/suppliers/` | — |
| DELETE | `/api/tenant/suppliers/:id` | — |
| GET | `/api/tenant/suppliers/:id` | — |
| PATCH | `/api/tenant/suppliers/:id` | — |
| GET | `/api/tenant/suppliers/:id/360` | — |
| GET | `/api/tenant/suppliers/:id/addresses` | — |
| POST | `/api/tenant/suppliers/:id/addresses` | — |
| DELETE | `/api/tenant/suppliers/:id/addresses/:childId` | — |
| PATCH | `/api/tenant/suppliers/:id/addresses/:childId` | — |
| GET | `/api/tenant/suppliers/:id/aging` | — |
| GET | `/api/tenant/suppliers/:id/banks` | — |
| POST | `/api/tenant/suppliers/:id/banks` | — |
| POST | `/api/tenant/suppliers/:id/banks/:bankId/reveal` | — |
| DELETE | `/api/tenant/suppliers/:id/banks/:childId` | — |
| PATCH | `/api/tenant/suppliers/:id/banks/:childId` | — |
| GET | `/api/tenant/suppliers/:id/beneficial-owners` | — |
| POST | `/api/tenant/suppliers/:id/beneficial-owners` | — |
| DELETE | `/api/tenant/suppliers/:id/beneficial-owners/:childId` | — |
| PATCH | `/api/tenant/suppliers/:id/beneficial-owners/:childId` | — |
| POST | `/api/tenant/suppliers/:id/block` | — |
| POST | `/api/tenant/suppliers/:id/change-requests/:crid/approve` | — |
| POST | `/api/tenant/suppliers/:id/change-requests/:crid/reject` | — |
| GET | `/api/tenant/suppliers/:id/contacts` | — |
| POST | `/api/tenant/suppliers/:id/contacts` | — |
| DELETE | `/api/tenant/suppliers/:id/contacts/:childId` | — |
| PATCH | `/api/tenant/suppliers/:id/contacts/:childId` | — |
| POST | `/api/tenant/suppliers/:id/copy-from-origin` | — |
| GET | `/api/tenant/suppliers/:id/discard-check` | — |
| GET | `/api/tenant/suppliers/:id/documents` | — |
| POST | `/api/tenant/suppliers/:id/documents` | — |
| DELETE | `/api/tenant/suppliers/:id/documents/:childId` | — |
| PATCH | `/api/tenant/suppliers/:id/documents/:childId` | — |
| POST | `/api/tenant/suppliers/:id/documents/:childId/verify` | — |
| POST | `/api/tenant/suppliers/:id/merge` | — |
| POST | `/api/tenant/suppliers/:id/merge-preview` | — |
| GET | `/api/tenant/suppliers/:id/registrations` | — |
| POST | `/api/tenant/suppliers/:id/registrations` | — |
| DELETE | `/api/tenant/suppliers/:id/registrations/:childId` | — |
| PATCH | `/api/tenant/suppliers/:id/registrations/:childId` | — |
| POST | `/api/tenant/suppliers/:id/unblock` | — |
| POST | `/api/tenant/suppliers/:id/verify` | — |
| POST | `/api/tenant/suppliers/convert-from-client/:id` | — |
| POST | `/api/tenant/suppliers/dedupe-check` | — |
| POST | `/api/tenant/suppliers/import/commit` | — |
| POST | `/api/tenant/suppliers/import/preview` | — |
| GET | `/api/tenant/suppliers/import/template` | — |

### `tenant/support`

| Method | Path | Body validated |
|---|---|---|
| POST | `/api/tenant/support/attachments` | — |
| GET | `/api/tenant/support/attachments/:id` | — |
| GET | `/api/tenant/support/surveys` | — |
| GET | `/api/tenant/support/surveys/:id` | yes |
| GET | `/api/tenant/support/surveys/:id/colleagues` | yes |
| POST | `/api/tenant/support/surveys/:id/forward` | yes |
| POST | `/api/tenant/support/surveys/:id/responses` | yes |
| GET | `/api/tenant/support/tickets` | — |
| POST | `/api/tenant/support/tickets` | — |
| GET | `/api/tenant/support/tickets/:id` | — |
| POST | `/api/tenant/support/tickets/:id/csat` | — |
| POST | `/api/tenant/support/tickets/:id/replies` | — |

### `tenant/talent-pool`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/talent-pool/` | — |
| POST | `/api/tenant/talent-pool/` | — |
| DELETE | `/api/tenant/talent-pool/:id` | — |
| GET | `/api/tenant/talent-pool/:id` | — |
| PATCH | `/api/tenant/talent-pool/:id` | — |

### `tenant/tax`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/tax/cnps-declaration` | yes |
| GET | `/api/tenant/tax/corporate-tax` | yes |
| GET | `/api/tenant/tax/declarations` | — |
| POST | `/api/tenant/tax/declarations` | — |
| GET | `/api/tenant/tax/declarations/:id` | — |
| POST | `/api/tenant/tax/declarations/:id/approve` | — |
| POST | `/api/tenant/tax/declarations/:id/submit` | — |
| GET | `/api/tenant/tax/dsf-dataset` | yes |
| GET | `/api/tenant/tax/vat-return` | yes |
| GET | `/api/tenant/tax/withholding-return` | yes |

### `tenant/tax-jurisdictions`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/tax-jurisdictions/` | — |
| POST | `/api/tenant/tax-jurisdictions/` | — |
| GET | `/api/tenant/tax-jurisdictions/:id` | — |
| PATCH | `/api/tenant/tax-jurisdictions/:id` | — |
| POST | `/api/tenant/tax-jurisdictions/:id/active` | — |
| GET | `/api/tenant/tax-jurisdictions/:id/codes` | — |
| POST | `/api/tenant/tax-jurisdictions/:id/codes` | — |
| DELETE | `/api/tenant/tax-jurisdictions/:id/codes/:codeId` | — |
| POST | `/api/tenant/tax-jurisdictions/:id/codes/supersede` | — |
| GET | `/api/tenant/tax-jurisdictions/:id/effective` | — |
| GET | `/api/tenant/tax-jurisdictions/unmapped` | — |

### `tenant/timezones`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/timezones/` | — |
| GET | `/api/tenant/timezones/*` | — |

### `tenant/trainings`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/trainings/` | — |
| POST | `/api/tenant/trainings/` | — |
| DELETE | `/api/tenant/trainings/:id` | — |
| GET | `/api/tenant/trainings/:id` | — |
| PATCH | `/api/tenant/trainings/:id` | — |
| GET | `/api/tenant/trainings/:id/attendees` | — |
| POST | `/api/tenant/trainings/:id/attendees` | — |
| DELETE | `/api/tenant/trainings/:id/attendees/:attendeeId` | — |
| PATCH | `/api/tenant/trainings/:id/attendees/:attendeeId` | — |
| POST | `/api/tenant/trainings/:id/dictate` | — |
| POST | `/api/tenant/trainings/:id/join` | — |
| POST | `/api/tenant/trainings/:id/leave` | — |
| POST | `/api/tenant/trainings/:id/notes` | — |
| POST | `/api/tenant/trainings/:id/status` | — |
| POST | `/api/tenant/trainings/:id/summarise` | — |
| GET | `/api/tenant/trainings/certificates/expiring` | — |
| GET | `/api/tenant/trainings/mine` | — |
| GET | `/api/tenant/trainings/requirements` | — |
| POST | `/api/tenant/trainings/requirements` | — |
| PATCH | `/api/tenant/trainings/requirements/:requirementId` | — |
| GET | `/api/tenant/trainings/requirements/:requirementId/compliance` | — |

### `tenant/transit-orders`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/transit-orders/` | — |
| POST | `/api/tenant/transit-orders/` | — |
| GET | `/api/tenant/transit-orders/:id` | — |
| PATCH | `/api/tenant/transit-orders/:id` | — |
| POST | `/api/tenant/transit-orders/:id/cancel` | — |
| GET | `/api/tenant/transit-orders/:id/conversations` | — |
| POST | `/api/tenant/transit-orders/:id/correct` | — |
| PATCH | `/api/tenant/transit-orders/:id/documents` | — |
| GET | `/api/tenant/transit-orders/:id/history` | — |
| POST | `/api/tenant/transit-orders/:id/issue` | — |
| POST | `/api/tenant/transit-orders/:id/lodge` | — |
| POST | `/api/tenant/transit-orders/:id/send` | — |
| GET | `/api/tenant/transit-orders/:id/send-defaults` | — |
| POST | `/api/tenant/transit-orders/:id/sign` | — |
| POST | `/api/tenant/transit-orders/:id/submit-for-approval` | — |
| POST | `/api/tenant/transit-orders/:id/transition` | — |
| POST | `/api/tenant/transit-orders/:id/unlock` | — |
| POST | `/api/tenant/transit-orders/:id/withdraw-approval` | — |
| GET | `/api/tenant/transit-orders/currencies` | — |
| GET | `/api/tenant/transit-orders/document-types` | — |
| GET | `/api/tenant/transit-orders/prefill` | — |
| GET | `/api/tenant/transit-orders/summary` | — |

### `tenant/treasury-accounts`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/treasury-accounts/` | — |
| POST | `/api/tenant/treasury-accounts/` | — |
| GET | `/api/tenant/treasury-accounts/:id` | — |
| PATCH | `/api/tenant/treasury-accounts/:id` | — |
| GET | `/api/tenant/treasury-accounts/:id/360` | — |
| POST | `/api/tenant/treasury-accounts/:id/active` | — |
| POST | `/api/tenant/treasury-accounts/:id/authorisation-letter` | — |
| POST | `/api/tenant/treasury-accounts/:id/change-requests/:crid/approve` | — |
| POST | `/api/tenant/treasury-accounts/:id/change-requests/:crid/reject` | — |
| GET | `/api/tenant/treasury-accounts/:id/documents` | — |
| POST | `/api/tenant/treasury-accounts/:id/documents` | — |
| DELETE | `/api/tenant/treasury-accounts/:id/documents/:docId` | — |
| POST | `/api/tenant/treasury-accounts/:id/documents/:docId/scan` | — |
| POST | `/api/tenant/treasury-accounts/:id/documents/:docId/verify` | — |
| GET | `/api/tenant/treasury-accounts/:id/exchange` | — |
| GET | `/api/tenant/treasury-accounts/:id/lines` | — |
| POST | `/api/tenant/treasury-accounts/:id/primary` | — |
| POST | `/api/tenant/treasury-accounts/:id/reverse-entry` | — |
| GET | `/api/tenant/treasury-accounts/:id/signatories` | — |
| POST | `/api/tenant/treasury-accounts/:id/signatories` | — |
| DELETE | `/api/tenant/treasury-accounts/:id/signatories/:sigId` | — |
| PATCH | `/api/tenant/treasury-accounts/:id/signatories/:sigId` | — |
| POST | `/api/tenant/treasury-accounts/:id/unverify` | — |
| POST | `/api/tenant/treasury-accounts/:id/verify` | — |
| GET | `/api/tenant/treasury-accounts/positions` | — |
| GET | `/api/tenant/treasury-accounts/summary` | — |

### `tenant/treasury-categories`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/treasury-categories/` | — |
| POST | `/api/tenant/treasury-categories/` | — |
| DELETE | `/api/tenant/treasury-categories/:id` | — |
| GET | `/api/tenant/treasury-categories/:id` | — |
| PATCH | `/api/tenant/treasury-categories/:id` | — |
| POST | `/api/tenant/treasury-categories/:id/active` | — |
| GET | `/api/tenant/treasury-categories/parents` | — |

### `tenant/treasury-transfers`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/treasury-transfers/` | — |
| POST | `/api/tenant/treasury-transfers/` | — |
| GET | `/api/tenant/treasury-transfers/:id` | — |
| PATCH | `/api/tenant/treasury-transfers/:id` | — |
| POST | `/api/tenant/treasury-transfers/:id/approve` | — |
| POST | `/api/tenant/treasury-transfers/:id/cancel` | — |
| POST | `/api/tenant/treasury-transfers/:id/receive` | — |
| POST | `/api/tenant/treasury-transfers/:id/reject` | — |
| POST | `/api/tenant/treasury-transfers/:id/reopen` | — |
| POST | `/api/tenant/treasury-transfers/:id/send` | — |
| POST | `/api/tenant/treasury-transfers/:id/send-and-receive` | — |
| POST | `/api/tenant/treasury-transfers/:id/slips` | — |
| POST | `/api/tenant/treasury-transfers/:id/submit` | — |
| GET | `/api/tenant/treasury-transfers/accounts` | — |
| GET | `/api/tenant/treasury-transfers/kpis` | — |

### `tenant/users`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/users/` | — |
| POST | `/api/tenant/users/` | — |
| DELETE | `/api/tenant/users/:id` | — |
| GET | `/api/tenant/users/:id` | — |
| PATCH | `/api/tenant/users/:id` | — |
| POST | `/api/tenant/users/:id/2fa/reset` | — |
| GET | `/api/tenant/users/:id/access` | — |
| POST | `/api/tenant/users/:id/copy-access` | — |
| GET | `/api/tenant/users/:id/email-signature` | — |
| PUT | `/api/tenant/users/:id/email-signature` | — |
| PUT | `/api/tenant/users/:id/extras` | — |
| POST | `/api/tenant/users/:id/invite` | — |
| POST | `/api/tenant/users/:id/password` | — |
| POST | `/api/tenant/users/:id/restore` | — |
| POST | `/api/tenant/users/:id/status` | — |
| POST | `/api/tenant/users/:id/work-email` | — |
| GET | `/api/tenant/users/employees` | — |

### `tenant/v`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/v/:code` | yes |
| POST | `/api/tenant/v/:code/check` | yes |

### `tenant/vacancies`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/vacancies/` | — |
| POST | `/api/tenant/vacancies/` | — |
| DELETE | `/api/tenant/vacancies/:id` | — |
| GET | `/api/tenant/vacancies/:id` | — |
| PATCH | `/api/tenant/vacancies/:id` | — |
| GET | `/api/tenant/vacancies/:id/applicants` | — |
| POST | `/api/tenant/vacancies/:id/applicants` | — |
| PATCH | `/api/tenant/vacancies/:id/applicants/:applicantId` | — |
| GET | `/api/tenant/vacancies/:id/applicants/:applicantId/answers` | — |
| POST | `/api/tenant/vacancies/:id/applicants/:applicantId/answers` | — |
| GET | `/api/tenant/vacancies/:id/applicants/:applicantId/cv` | — |
| POST | `/api/tenant/vacancies/:id/applicants/:applicantId/score` | — |
| POST | `/api/tenant/vacancies/:id/consider` | — |
| DELETE | `/api/tenant/vacancies/:id/cover` | — |
| GET | `/api/tenant/vacancies/:id/cover` | — |
| POST | `/api/tenant/vacancies/:id/cover` | — |
| GET | `/api/tenant/vacancies/:id/criteria` | — |
| POST | `/api/tenant/vacancies/:id/criteria` | — |
| DELETE | `/api/tenant/vacancies/:id/criteria/:criterionId` | — |
| DELETE | `/api/tenant/vacancies/:id/permanent` | — |
| POST | `/api/tenant/vacancies/:id/publish` | — |
| GET | `/api/tenant/vacancies/:id/questions` | — |
| POST | `/api/tenant/vacancies/:id/questions` | — |
| DELETE | `/api/tenant/vacancies/:id/questions/:questionId` | — |
| POST | `/api/tenant/vacancies/:id/questions/generate` | — |
| GET | `/api/tenant/vacancies/:id/score-all` | — |
| POST | `/api/tenant/vacancies/:id/score-all` | — |
| POST | `/api/tenant/vacancies/:id/status` | — |
| GET | `/api/tenant/vacancies/board-counts` | — |
| GET | `/api/tenant/vacancies/careers-link` | — |
| POST | `/api/tenant/vacancies/draft` | — |
| GET | `/api/tenant/vacancies/hiring-entities` | — |
| POST | `/api/tenant/vacancies/intake/follow-ups` | — |
| GET | `/api/tenant/vacancies/intake/questions` | — |
| POST | `/api/tenant/vacancies/intake/transcribe` | — |
| GET | `/api/tenant/vacancies/place-search` | — |
| GET | `/api/tenant/vacancies/talent-pool` | — |

### `tenant/vehicle-compliance`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/vehicle-compliance/` | — |
| POST | `/api/tenant/vehicle-compliance/` | — |
| DELETE | `/api/tenant/vehicle-compliance/:id` | — |
| GET | `/api/tenant/vehicle-compliance/:id` | — |
| PATCH | `/api/tenant/vehicle-compliance/:id` | — |
| GET | `/api/tenant/vehicle-compliance/expiring` | — |
| POST | `/api/tenant/vehicle-compliance/scan` | — |

### `tenant/vehicles`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/vehicles/` | — |
| POST | `/api/tenant/vehicles/` | — |
| DELETE | `/api/tenant/vehicles/:id` | — |
| GET | `/api/tenant/vehicles/:id` | — |
| PATCH | `/api/tenant/vehicles/:id` | — |

### `tenant/work-orders`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/work-orders/` | — |
| POST | `/api/tenant/work-orders/` | — |
| DELETE | `/api/tenant/work-orders/:id` | — |
| GET | `/api/tenant/work-orders/:id` | — |
| PATCH | `/api/tenant/work-orders/:id` | — |
| GET | `/api/tenant/work-orders/:id/parts` | — |
| POST | `/api/tenant/work-orders/:id/parts` | — |
| POST | `/api/tenant/work-orders/:id/status` | — |

### `tenant/workflows`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/workflows` | — |
| POST | `/api/tenant/workflows` | — |
| GET | `/api/tenant/workflows/:id` | — |
| PATCH | `/api/tenant/workflows/:id` | — |
| GET | `/api/tenant/workflows/:id/steps` | — |
| POST | `/api/tenant/workflows/:id/steps` | — |
| PUT | `/api/tenant/workflows/:id/steps` | — |
| DELETE | `/api/tenant/workflows/:id/steps/:stepId` | — |
| GET | `/api/tenant/workflows/:id/versions` | — |

### `tenant/workspace`

| Method | Path | Body validated |
|---|---|---|
| GET | `/api/tenant/workspace/` | — |
| GET | `/api/tenant/workspace/alerts` | — |
| GET | `/api/tenant/workspace/analytics` | — |
| GET | `/api/tenant/workspace/approvals` | — |
| GET | `/api/tenant/workspace/context` | — |
| GET | `/api/tenant/workspace/day` | — |
| GET | `/api/tenant/workspace/deadlines` | — |
| GET | `/api/tenant/workspace/events/` | — |
| POST | `/api/tenant/workspace/events/` | — |
| DELETE | `/api/tenant/workspace/events/:id` | — |
| GET | `/api/tenant/workspace/events/:id` | — |
| PATCH | `/api/tenant/workspace/events/:id` | — |
| POST | `/api/tenant/workspace/events/:id/participants` | — |
| DELETE | `/api/tenant/workspace/events/:id/participants/:participantId` | — |
| PATCH | `/api/tenant/workspace/events/:id/participants/:participantId/response` | — |
| GET | `/api/tenant/workspace/task-settings` | — |
| PUT | `/api/tenant/workspace/task-settings` | — |
| GET | `/api/tenant/workspace/tasks/` | — |
| POST | `/api/tenant/workspace/tasks/` | — |
| DELETE | `/api/tenant/workspace/tasks/:id` | — |
| GET | `/api/tenant/workspace/tasks/:id` | — |
| PATCH | `/api/tenant/workspace/tasks/:id` | — |
| POST | `/api/tenant/workspace/tasks/:id/blockages` | — |
| POST | `/api/tenant/workspace/tasks/:id/blockages/:blockageId/resolve` | — |
| POST | `/api/tenant/workspace/tasks/:id/children` | — |
| POST | `/api/tenant/workspace/tasks/:id/dependencies` | — |
| DELETE | `/api/tenant/workspace/tasks/:id/dependencies/:dependencyId` | — |
| PATCH | `/api/tenant/workspace/tasks/:id/dependencies/:dependencyId/override` | — |
| POST | `/api/tenant/workspace/tasks/:id/notes` | — |
| POST | `/api/tenant/workspace/tasks/:id/ping` | — |
| POST | `/api/tenant/workspace/tasks/:id/status` | — |
| POST | `/api/tenant/workspace/tasks/:id/subtasks` | — |
| DELETE | `/api/tenant/workspace/tasks/:id/subtasks/:subtaskId` | — |
| PATCH | `/api/tenant/workspace/tasks/:id/subtasks/:subtaskId` | — |
| POST | `/api/tenant/workspace/tasks/:id/take` | — |
| POST | `/api/tenant/workspace/tasks/:id/watchers` | — |
| DELETE | `/api/tenant/workspace/tasks/:id/watchers/:userId` | — |
| GET | `/api/tenant/workspace/tasks/assignees` | — |
| GET | `/api/tenant/workspace/tasks/board` | — |

