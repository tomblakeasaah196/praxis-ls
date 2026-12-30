/**
 * Background worker runtime (BullMQ consumer).
 *
 * The producer side (jobs/queue.js, jobs/queue-producer.js) already lets any
 * process enqueue durable jobs; this is the consumer that actually runs them.
 * It was a 0-byte stub — any job enqueued would have sat in Redis forever with
 * nothing to process it (doc/PHASE0_PRODUCTION_AUDIT.md).
 *
 * To add a job type (Phase 1's PDF/email/FX are first), register it in
 * PROCESSORS below — the runtime spins up a BullMQ Worker for it, wires
 * concurrency, structured logging, and graceful shutdown. No queue is invented
 * here; the registry ships empty and is the single, obvious extension point. The
 * process idles cleanly if nothing is registered, so it is safe to deploy now.
 */
"use strict";

const { Worker } = require("bullmq");
const { config } = require("../config/env");
const { logger } = require("../config/logger");
// The same boot check as the server (shared/boot/shared-package-check.js).
require("../shared/boot/shared-package-check").checkSharedPackage({
  nodeEnv: config.NODE_ENV,
  logger,
  origin: "worker",
  report: (...a) => require("../shared/observability/error-reporter").report(...a),
});
const metrics = require("../shared/observability/metrics");
const scheduleRun = require("../shared/observability/schedule-run");
const requestContext = require("../config/request-context");
const { SYSTEM } = require("../shared/db/viewer");
const { report } = require("../shared/observability/error-reporter");
const { initRedis, createConnection, closeRedis } = require("../config/redis");
const stopping = require("./stopping");

/**
 * Pages of scans read at the same time: one (30/12/2026). A page takes a whole
 * processor of the six we rent, and on the evening the first scans were read the time
 * our host kept for itself went from 4 to 18%: a second page would raise that, and slow
 * the app for everybody, before it doubled anything. To be looked at again after the
 * launch. Two should then be two pages of ONE file: scan-page.js holds one PDF open.
 */
const SCAN_PAGES_AT_ONCE = 1;

// name: BullMQ queue name; handler: async (job) => result; concurrency optional.
const PROCESSORS = [
  { name: "comms-send-flush", concurrency: 1, handler: require("./handlers/comms-send-flush") },
  { name: "comms-send-scheduler", concurrency: 1, handler: require("./handlers/comms-send-scheduler") },
  // 1:1 voice calls. Each call's deadlines (60 s ring, 30 min cap, liveness
  // after a disconnect) are its own delayed jobs on `comms-call-clock`
  // (audit D1), on a queue nothing else uses, so no backlog delays a ring
  // timeout. The sweep is a 5-minute backstop over tenants with recent calls.
  { name: "comms-call-clock", concurrency: config.COMMS_CALL_CLOCK_CONCURRENCY || 8, handler: require("./handlers/comms-call-clock") },
  { name: "comms-call-sweep", concurrency: 2, handler: require("./handlers/comms-call-sweep") },
  { name: "comms-call-sweep-scheduler", concurrency: 1, handler: require("./handlers/comms-call-sweep-scheduler") },
  // The ring's pushes (PR-4): to every device of the callee at dial, a
  // re-alert every 15 s while it rings, and the cancel when it ends. The queue
  // keeps its PR-3 name so jobs queued across a deploy still run. Each job is
  // one round of push-service calls; first alerts and cancels are prioritised
  // over re-alerts and ranked per tenant, so one tenant's burst does not delay
  // another's ring (smartcomm.call.service ringPriority).
  { name: "comms-call-ring-escalate", concurrency: config.COMMS_CALL_RING_CONCURRENCY || 16, handler: require("./handlers/comms-call-ring-escalate") },
  /**
   * The call RECORD half (guide §4.5). `call-transcribe-part` transcribes one
   * part as it uploads (Groq once, then Gemini once); `call-finalise` drafts
   * the summary once every part has a result. Both mostly wait on third
   * parties and hold no DB connection while they do. The record sweep
   * restarts work that never ran (never notifying) and applies audio
   * retention; concurrency 1, since neither is a deadline.
   */
  { name: "call-transcribe-part", concurrency: config.CALL_TRANSCRIBE_CONCURRENCY || 8, handler: require("./handlers/call-transcribe-part") },
  { name: "call-finalise", concurrency: config.CALL_FINALISE_CONCURRENCY || 4, handler: require("./handlers/call-finalise") },
  // The EN/FR rewrite of a summary draft (audit C8), off the request path.
  { name: "call-summary-regenerate", concurrency: 2, handler: require("./handlers/call-summary-regenerate") },
  { name: "comms-call-record-sweep", concurrency: 1, handler: require("./handlers/comms-call-record-sweep") },
  { name: "comms-call-record-sweep-scheduler", concurrency: 1, handler: require("./handlers/comms-call-record-sweep-scheduler") },
  // Comms → Setup → Test calls (PR-7, O5): the queue round trip and the
  // provider checks of one run. Capped at 3 runs a tenant a day upstream.
  { name: "comms-diagnostics", concurrency: 2, handler: require("./handlers/comms-diagnostics") },
  // The daily platform call check (PR-7, O5): one run a day, console only.
  { name: "comms-call-canary", concurrency: 1, handler: require("./handlers/comms-call-canary") },
  { name: "turn-secret-sync", concurrency: 1, handler: require("./handlers/turn-secret-sync") },
  // Sign-in history older than the retention window (security/session): one
  // bounded DELETE a tenant, once a day.
  { name: "session-retention", concurrency: 1, handler: require("./handlers/session-retention") },
  { name: "notes-retention", concurrency: 1, handler: require("./handlers/notes-retention") },
  /**
   * Smart Comms link previews. Concurrency 2 rather than 1: the work is one
   * outbound HTTP request to a third party that may take seconds, and two
   * tenants' backlogs should not queue behind each other's slow host — while
   * still being small enough that a stuck deploy cannot turn into a hundred
   * simultaneous requests from one box to the public internet.
   */
  { name: "comms-link-unfurl", concurrency: 2, handler: require("./handlers/comms-link-unfurl") },
  { name: "comms-link-unfurl-scheduler", concurrency: 1, handler: require("./handlers/comms-link-unfurl-scheduler") },
  { name: "regie-aging", concurrency: 1, handler: require("./handlers/regie-aging") },
  { name: "regie-aging-scheduler", concurrency: 1, handler: require("./handlers/regie-aging-scheduler") },
  { name: "pdf", concurrency: 2, handler: require("./handlers/pdf-render") },
  // Outbound notification delivery (push + email). Concurrency 4 because the
  // work is almost entirely waiting on two third parties — a push service and
  // an SMTP server — and a mail arriving for a shared mailbox with a dozen
  // members is one job with a dozen sequential sends inside it.
  { name: "notification-deliver", concurrency: 4, handler: require("./handlers/notification-deliver") },
  // Telling CLIENTS what is waiting in their portal (14180): one job per
  // client, topic and time window, mostly waiting on a push service and SMTP.
  { name: "portal-notify-deliver", concurrency: 4, handler: require("./handlers/portal-notify-deliver") },
  // One review of a tenant's dictionary postings against the AI suggestion
  // (meeting 6, F8). Concurrency 1: the work is a sequence of grounded calls
  // a person started, and two reviews racing would pay for the same answers.
  { name: "dictionary-posting-review", concurrency: 1, handler: require("./handlers/dictionary-posting-review") },
  { name: "fx-sync", concurrency: 1, handler: require("./handlers/fx-sync") },
  { name: "fx-sync-scheduler", concurrency: 1, handler: require("./handlers/fx-sync-scheduler") },
  { name: "ai-transcribe", concurrency: 2, handler: require("./handlers/ai-transcribe") },
  // Re-score All on a vacancy (15660): one AI read per candidate, one after
  // another. Concurrency 2, so one company's long run does not hold up another's.
  { name: "vacancy-score-all", concurrency: 2, handler: require("./handlers/vacancy-score-all") },
  // `ai-vision` was registered here and enqueued by nothing. It fed a
  // document-scan turn to the assistant — but the assistant has no image entry
  // point: no route, no validator, no upload control, nothing. It was a worker
  // for a surface that was never built, and the general orphan sweep
  // (tests/security/orphan-wiring-sweep.test.js) is what finally said so.
  //
  // The CAPABILITY is not gone. `services/ai/vision.service` is alive and has
  // real callers: CV scoring, bank statement reading and mail's
  // attachment extraction (§8.6), which is doc-vision delivered somewhere a
  // person can actually reach it. Restoring the chat flow means building its
  // route first, at which point this handler is a `git show` away.
  /*
   * Signing reminders (SIGNATURE_ENGINEERING_GUIDE §6.8). Two nudges per
   * request, then silence. Concurrency 1 on both halves: the sweep sends
   * outbound email and the cap is enforced in SQL, so parallelism would buy
   * nothing and risk a burst against the sending domain.
   */
  { name: "signature-reminder", concurrency: 1, handler: require("./handlers/signature-reminder") },
  { name: "signature-reminder-scheduler", concurrency: 1, handler: require("./handlers/signature-reminder-scheduler") },
  // Wet-signature decode (SIGNATURE_ENGINEERING_GUIDE §8.4): the barcode is
  // the expensive half of the ingest, so one attachment per job and
  // concurrency 1 — a decode burst is a CPU burst on the worker host.
  { name: "signature-ingest-decode", concurrency: 1, handler: require("./handlers/signature-ingest-decode") },
  { name: "orchestration-dispatch", concurrency: 2, handler: require("./handlers/orchestration-dispatch") },
  { name: "orchestration-scheduler", concurrency: 1, handler: require("./handlers/orchestration-scheduler") },
  { name: "mail-sync", concurrency: 2, handler: require("./handlers/mail-sync") },
  { name: "mail-sync-scheduler", concurrency: 1, handler: require("./handlers/mail-sync-scheduler") },
  // Sync Now, one mailbox at a time for every organisation (sync-now.js): a
  // burst of presses, or three organisations connecting at once, is a line,
  // never several backlogs in memory together (faults 188dd4a9, c96af756).
  { name: "mail-sync-now", concurrency: 1, handler: require("./handlers/mail-sync-now") },
  // Certified copies of emails: the originals are read back from the mail
  // server one at a time, and the PDF is printed on the shared browser.
  { name: "mail-certified-copy", concurrency: 1, handler: require("./handlers/mail-certified-copy") },
  // Concurrency 1 per tenant: the rows are claimed with FOR UPDATE SKIP LOCKED
  // so parallel flushers are safe, but a shared mail host is the bottleneck and
  // hammering it with concurrent SMTP sessions is how a mailbox gets suspended.
  { name: "mail-send-flush", concurrency: 1, handler: require("./handlers/mail-send-flush") },
  { name: "mail-send-flush-scheduler", concurrency: 1, handler: require("./handlers/mail-send-flush-scheduler") },
  { name: "deliverability-check", concurrency: 1, handler: require("./handlers/deliverability-check") },
  { name: "deliverability-check-scheduler", concurrency: 1, handler: require("./handlers/deliverability-check-scheduler") },
  // PR-5 §9.2/§9.3. Both were missing entirely: `mail_sla_policy` and
  // `email_followup` were written by the API and read by nothing, so an SLA was
  // never measured and a snoozed thread never came back. Concurrency 1 — each
  // sweep claims and stamps rows across a whole tenant, so two passes would
  // contend rather than share.
  { name: "mail-sla-sweep", concurrency: 1, handler: require("./handlers/mail-sla-sweep") },
  { name: "mail-sla-sweep-scheduler", concurrency: 1, handler: require("./handlers/mail-sla-sweep-scheduler") },
  { name: "mail-followup-sweep", concurrency: 1, handler: require("./handlers/mail-followup-sweep") },
  { name: "mail-followup-sweep-scheduler", concurrency: 1, handler: require("./handlers/mail-followup-sweep-scheduler") },
  /*
   * Media/document compensation (PR-07, CE-11 + CE-25). Concurrency 1: the
   * pass is idempotent but its guarded archives and byte deletions are exactly
   * the kind of work that must not race itself — a second concurrent sweep
   * over one tenant would contend on the same orphan rows for nothing.
   */
  { name: "media-reconcile", concurrency: 1, handler: require("./handlers/media-reconcile") },
  { name: "media-reconcile-scheduler", concurrency: 1, handler: require("./handlers/media-reconcile-scheduler") },
  // Help Center videos (doc/HELP_CENTER.md §7.1): pieces of an upload nobody finished, removed after a day.
  { name: "help-video-purge", concurrency: 1, handler: require("./handlers/help-video-purge") },
  // The Learning library: the words of a PDF, read once after its upload. One
  // at a time: a code of laws is thirty megabytes in memory while it is read.
  { name: "reference-words", concurrency: 1, handler: require("./handlers/reference-words") },
  // The pages of a scan, read so it can be searched: a few a job, the next job after it, at the
  // lowest priority: it runs in the server's spare time, for minutes.
  { name: "reference-scan", concurrency: SCAN_PAGES_AT_ONCE, handler: require("./handlers/reference-scan") },
  { name: "reference-tidy", concurrency: 1, handler: require("./handlers/reference-tidy") },
  { name: "reference-ask-again", concurrency: 1, handler: require("./handlers/reference-ask-again") },
  { name: "reference-learn", concurrency: 1, handler: require("./handlers/reference-learn") },
  // Purge console (PRG-01 to PRG-04): quarantined files destroyed after 30 days, stale Approve links expired.
  { name: "purge-sweep", concurrency: 1, handler: require("./handlers/purge-sweep") },
  // Help Center search (doc/HELP_CENTER.md §8.3): the meaning index, embedded once per piece of Help text.
  { name: "help-index", concurrency: 1, handler: require("./handlers/help-index") },
  // The company memory of Praxis AI (doc/AI_KNOWLEDGE.md §4): cards kept in step
  // with records. Concurrency 2, as for the other billed vendor calls; one
  // company and environment is never two jobs at once (the scheduler's jobId).
  { name: "ai-memory-refresh", concurrency: 2, handler: require("./handlers/ai-memory-refresh") },
  { name: "ai-memory-refresh-scheduler", concurrency: 1, handler: require("./handlers/ai-memory-refresh-scheduler") },
  // Praxis AI's tools by meaning (doc/AI_KNOWLEDGE.md §7): what each tool is, embedded once per release.
  { name: "ai-tool-index", concurrency: 1, handler: require("./handlers/ai-tool-index") },
  { name: "mail-webhook-renew", concurrency: 2, handler: require("./handlers/mail-webhook-renew") },
  { name: "mail-webhook-renew-scheduler", concurrency: 1, handler: require("./handlers/mail-webhook-renew-scheduler") },
  // PR-4 §8.6. One attachment per job, so the unit of retry is the unit of
  // cost. Concurrency 2, matching ai-vision: these are vendor calls billed per
  // page, and a wide fan-out is how a first sync at the 90-day default depth
  // turns into a bill nobody authorised.
  { name: "mail-ocr-extract", concurrency: 2, handler: require("./handlers/mail-ocr-extract") },
  // Error Command Center: 30-day retention purge + escalation rule evaluation.
  { name: "error-maintenance", concurrency: 1, handler: require("./handlers/error-maintenance") },
  // Milestone SLA scan (MOD-31): re-baselines open chains and emits at-risk /
  // overdue / breach-forecast on health TRANSITIONS. concurrency 1 per queue —
  // the scan writes dates on every open chain in a tenant, and two concurrent
  // passes over the same dossier would race each other's re-baseline.
  { name: "milestone-sla", concurrency: 1, handler: require("./handlers/milestone-sla") },
  { name: "milestone-sla-scheduler", concurrency: 1, handler: require("./handlers/milestone-sla-scheduler") },
  { name: "quotation-expiry", concurrency: 1, handler: require("./handlers/quotation-expiry") },
  { name: "quotation-expiry-scheduler", concurrency: 1, handler: require("./handlers/quotation-expiry-scheduler") },
  // Monthly leave accrual (MOD-15, 0696). concurrency 1 per queue: two passes
  // over one tenant would race on the same (employee, type, month) rows —
  // harmless thanks to the unique index, but they would fight over it rather
  // than share the work.
  { name: "leave-accrual", concurrency: 1, handler: require("./handlers/leave-accrual") },
  // Opens next year's accounting months from 1 December (PAY-02).
  { name: "ledger-year", concurrency: 1, handler: require("./handlers/ledger-year") },
  { name: "ledger-year-scheduler", concurrency: 1, handler: require("./handlers/ledger-year-scheduler") },
  { name: "leave-accrual-scheduler", concurrency: 1, handler: require("./handlers/leave-accrual-scheduler") },
  // Suspensions end after their last day, and nobody exempt from lateness
  // queries is left with one to answer (15682).
  { name: "discipline-morning", concurrency: 1, handler: require("./handlers/discipline-morning") },
  { name: "discipline-morning-scheduler", concurrency: 1, handler: require("./handlers/discipline-morning-scheduler") },
  // Nightly attendance reconciliation (MOD-14, 0697). concurrency 1: two passes
  // over one tenant's day would upsert the same (employee, date) rows against
  // each other, and the loser's auto-query would be raised twice.
  { name: "attendance-reconcile", concurrency: 1, handler: require("./handlers/attendance-reconcile") },
  { name: "attendance-reconcile-scheduler", concurrency: 1, handler: require("./handlers/attendance-reconcile-scheduler") },
  // Clock reminders and the automatic clock-out (MOD-14, 15120). concurrency 1:
  // two sweeps of one tenant in the same minute would race for the same
  // reminder rows. The row is claimed before it is sent, so the loser stays
  // quiet, but it would still read everything first.
  { name: "attendance-reminder", concurrency: 1, handler: require("./handlers/attendance-reminder") },
  { name: "attendance-reminder-scheduler", concurrency: 1, handler: require("./handlers/attendance-reminder-scheduler") },
  { name: "approval-reminder", concurrency: 1, handler: require("./handlers/approval-reminder") },
  { name: "approval-reminder-scheduler", concurrency: 1, handler: require("./handlers/approval-reminder-scheduler") },
  // Contract term + probation warnings (MOD-12, 0700). concurrency 1: two
  // passes over one tenant would each emit the warning before the other's
  // event landed to suppress it, and the point of the dedupe is that a manager
  // is told once.
  { name: "contract-lapse", concurrency: 1, handler: require("./handlers/contract-lapse") },
  { name: "contract-lapse-scheduler", concurrency: 1, handler: require("./handlers/contract-lapse-scheduler") },
  { name: "document-expiry", concurrency: 1, handler: require("./handlers/document-expiry") },
  { name: "document-expiry-scheduler", concurrency: 1, handler: require("./handlers/document-expiry-scheduler") },
  // Sea imports about to cost extra at the port, and those that started to
  // (MOD-28, 15873). One pass a day per tenant: two at once would tell twice.
  { name: "extra-charge-warnings", concurrency: 1, handler: require("./handlers/extra-charge-warnings") },
  { name: "extra-charge-warnings-scheduler", concurrency: 1, handler: require("./handlers/extra-charge-warnings-scheduler") },
  { name: "compliance-checks", concurrency: 1, handler: require("./handlers/compliance-checks") },
  { name: "compliance-checks-scheduler", concurrency: 1, handler: require("./handlers/compliance-checks-scheduler") },
  { name: "employee-lifecycle", concurrency: 1, handler: require("./handlers/employee-lifecycle") },
  { name: "employee-lifecycle-scheduler", concurrency: 1, handler: require("./handlers/employee-lifecycle-scheduler") },
  { name: "employee-papers", concurrency: 1, handler: require("./handlers/employee-papers") },
  { name: "employee-papers-scheduler", concurrency: 1, handler: require("./handlers/employee-papers-scheduler") },
  { name: "library-trash-purge", concurrency: 1, handler: require("./handlers/library-trash-purge") },
  { name: "library-trash-purge-scheduler", concurrency: 1, handler: require("./handlers/library-trash-purge-scheduler") },
  // Each loan's interest on its day of the month, then its reminders (MOD-53, 16100).
  { name: "loan-day", concurrency: 1, handler: require("./handlers/loan-day") },
  { name: "loan-day-scheduler", concurrency: 1, handler: require("./handlers/loan-day-scheduler") },
  // Tax obligation generation + reminders (MOD-01, PR-05, 13970). concurrency 1
  // is load-bearing rather than tidy: generation inserts under
  // `ux_tax_calendar_generation_key` and the reminder sweep reads then writes
  // `last_reminder_step`, so two passes over one tenant would spend the whole
  // run colliding on the unique index and re-reading the same watermark. The
  // work is safe to do twice — that is the point of both mechanisms — but it
  // would be safe twice and take twice as long.
  { name: "tax-obligation", concurrency: 1, handler: require("./handlers/tax-obligation") },
  { name: "tax-obligation-scheduler", concurrency: 1, handler: require("./handlers/tax-obligation-scheduler") },
  // Workspace reminders (MOD-00A, 13810). concurrency 1: the sweep disarms rows
  // as it goes, so two passes over one tenant would mostly find nothing — but
  // the rows they DO both see are the ones in flight, and a reminder is the one
  // notification a user notices being sent twice.
  { name: "workspace-reminder", concurrency: 1, handler: require("./handlers/workspace-reminder") },
  { name: "workspace-reminder-scheduler", concurrency: 1, handler: require("./handlers/workspace-reminder-scheduler") },
  // Careers job alerts (13792). concurrency 1: two passes over one tenant would
  // each read the same watermark before the other moved it, and every
  // subscriber would receive the digest twice.
  { name: "careers-alerts", concurrency: 1, handler: require("./handlers/careers-alerts") },
  // Website messages (14620): the inbox copy and the visitor's acknowledgement.
  // concurrency 2: each job is one message, and its own stamps keep a retry
  // from sending twice.
  { name: "site-enquiry-mail", concurrency: 2, handler: require("./handlers/site-enquiry-mail") },
  // "We received your application" (HIR-43), stamped on the applicant's row.
  { name: "application-receipt", concurrency: 2, handler: require("./handlers/application-receipt") },
  // The Account Opening Form's emails (15620): the signed copy, the team's
  // copy, the decision and the portal invitation. Stamped per email, like the
  // website messages, so a retry never sends one twice.
  { name: "client-application-mail", concurrency: 2, handler: require("./handlers/client-application-mail") },
  // Payslips (14820): each employee's sealed PDF once the run is marked Paid.
  // concurrency 1: each job renders a whole run, and the per-payslip stamp is
  // what keeps a retry from sending twice, not a lock.
  { name: "payslip-mail", concurrency: 1, handler: require("./handlers/payslip-mail") },
  { name: "careers-alerts-scheduler", concurrency: 1, handler: require("./handlers/careers-alerts-scheduler") },
  // Sandbox auto-wipe (G3, PRD §5.5): daily fan-out honouring each tenant's
  // sandbox_wipe_days + the rebuild worker. concurrency 1 — two concurrent
  // wipes of one tenant would DROP/CREATE the same schema against each other.
  { name: "sandbox-wipe", concurrency: 1, handler: require("./handlers/sandbox-wipe") },
  { name: "sandbox-wipe-scheduler", concurrency: 1, handler: require("./handlers/sandbox-wipe-scheduler") },
  // Uptime sampling for the Overview widget (§8.2). concurrency 1 is not a
  // performance choice — the uptime denominator assumes ONE sample per
  // interval, and a second concurrent worker would double the numerator.
  { name: "health-collect", concurrency: 1, handler: require("./handlers/health-collect") },
  // Monitoring (doc/OPS_PLATFORM_PLAN.md PR 2): the minute sample and urgent
  // alerts, fault spikes, the 8am summary and retention. Concurrency 1: two
  // samples at once would race on the alert state.
  { name: "monitoring", concurrency: 1, handler: require("./handlers/monitoring") },
  // Smart Comms call metrics (PR-3, §7.2). concurrency 1 is a correctness
  // requirement rather than a throughput one, the same way it is for the sweep:
  // the aggregation opens one connection per tenant and writes a fixed row per
  // day, so two concurrent runs would do the same work twice and — during the
  // alert tick — race the dedupe stamp that stops a persistent condition paging
  // every hour.
  { name: "comms-call-metrics", concurrency: 1, handler: require("./handlers/comms-call-metrics") },
  // Backup + restore rehearsal (§3.2, WS-B1/B3). concurrency 1 is not a
  // throughput choice: parallel pg_dumps multiply I/O on a shared Postgres host,
  // and the entire reason this runs at 01:00 is to be cheap. A fleet backup that
  // saturates the disk is an outage with good intentions.
  { name: "backup-run", concurrency: 1, handler: require("./handlers/backup-run") },
  // Kaizen ops sweeps (§3.1/§3.4/§3.5): per-tenant health, uptime probing,
  // alert evaluation, retention. concurrency 1 — two concurrent health sweeps
  // would write two samples per interval per tenant and double-count.
  { name: "ops-sweep", concurrency: 1, handler: require("./handlers/ops-sweep") },
  // Register queues here as each phase lands its jobs. Example:
  // { name: "pdf", concurrency: 2, handler: async (job) => require("../services/pdf").render(job.data) },
];

const workers = [];

function startWorkers() {
  if (PROCESSORS.length === 0) {
    logger.warn("worker started with no registered processors — idle. Add entries to PROCESSORS as jobs land.");
  }
  for (const p of PROCESSORS) {
    // PERF S11: one DEDICATED connection per worker. These were all given the
    // single shared client, and BullMQ workers block on BZPOPMIN/BRPOPLPUSH —
    // so they serialised against each other AND stalled the identity cache and
    // rate limiter, which share that same socket.
    const connection = createConnection(`worker:${p.name}`);
    const worker = new Worker(
      p.name,
      async (job, token) => {
        // OBS-T2: "job start"/"job done" were logged and elapsed time never
        // computed, so "is it slow or is it hung?" was unanswerable.
        // OBS-T3: the enqueuing request_id is carried on the job payload and
        // restored here, so a failed job traces back to the user action.
        const started = Date.now();
        const ctx = job.data && job.data.__ctx;

        // TENANT ATTRIBUTION FOR SCHEDULED JOBS.
        //
        // `__ctx` is only attached when something enqueued the job from INSIDE a
        // request (queue-producer stamps the ambient AsyncLocalStorage). A cron
        // fan-out has no ambient context, so every scheduled job ran with
        // `tenant: null` — and error-reporter reads `ctx.tenant`, so a nightly
        // fx-sync failure landed in the Error Center as **Platform-wide** even
        // though it belongs to exactly one tenant.
        //
        // The tenant was never missing, only unread: every tenant-scoped job
        // carries `tenantMeta` (the registry row) because the handler needs it
        // to open a connection at all. Falling back to its slug fixes the whole
        // class — fx-sync, mail-sync, orchestration-dispatch —
        // rather than one queue, and costs nothing: the row is already in hand.
        const tenantSlug = (ctx && ctx.tenant)
          || (job.data && job.data.tenantMeta && job.data.tenantMeta.slug)
          || null;

        logger.info({ queue: p.name, job: job.name, id: job.id, tenant: tenantSlug, request_id: ctx && ctx.request_id }, "job start");
        try {
          // Background work reads as the system, whoever set it off, and it says
          // so here, once (the company wall, ACC-09). What it then WRITES to a
          // person is that job's own business to keep on their side.
          const result = (ctx || tenantSlug)
            ? await requestContext.run(
                {
                  viewer: SYSTEM,
                  tenant: tenantSlug,
                  userId: ctx && ctx.user_id,
                  requestId: ctx && ctx.request_id,
                  // The schema this job works in, for anything it announces
                  // to a user's room (calls audit A9). Jobs without an env
                  // open the live schema, so live is the honest default.
                  env: job.data && job.data.env === "sandbox" ? "sandbox" : "live",
                },
                () => p.handler(job, token),
              )
            : await requestContext.run({ viewer: SYSTEM }, () => p.handler(job, token));
          const ms = Date.now() - started;
          metrics.observe("praxis_job_duration_seconds", ms / 1000, { queue: p.name },
            "Background job duration in seconds.");
          metrics.inc("praxis_jobs_total", { queue: p.name, outcome: "ok" }, 1,
            "Background jobs by queue and outcome.");
          logger.info({ queue: p.name, job: job.name, id: job.id, ms }, "job done");
          if (scheduleRun.isScheduled(job)) scheduleRun.record(`${p.name}:${job.name}`, ms, true);
          return result;
        } catch (err) {
          // A job that moved itself to the delayed set (a call part waiting
          // for its tenant's fair share: PR-5) is the queue working, not a
          // failure: no ERROR, no failure count.
          if (err && err.name === "DelayedError") {
            logger.debug({ queue: p.name, job: job.name, id: job.id }, "job deferred");
            throw err;
          }
          // A paid service is paused (service-health.service.js). Work that is
          // safe to repeat is parked and redone once the service answers; it
          // is not a failure and must not burn its retries meanwhile. Anything
          // else (an email, a message) fails as before and is never redone.
          if (err && err.code === "SERVICE_PAUSED" && err.details && err.details.service) {
            const health = require("../services/platform/service-health.service");
            const parked = await health
              .deferRedo(err.details.service, { queue: p.name, jobName: job.name, data: job.data, tenant: tenantSlug })
              .catch((e) => {
                logger.warn({ err: e, queue: p.name }, "paused-service job not parked");
                return false;
              });
            if (parked) {
              logger.info({ queue: p.name, job: job.name, id: job.id, service: err.details.service }, "job parked until its service answers");
              return { parked: err.details.service };
            }
          }
          const ms = Date.now() - started;
          metrics.observe("praxis_job_duration_seconds", ms / 1000, { queue: p.name });
          logger.error({ queue: p.name, job: job.name, id: job.id, ms, err }, "job threw");
          if (scheduleRun.isScheduled(job)) scheduleRun.record(`${p.name}:${job.name}`, ms, false, err && err.message);
          throw err;
        }
      },
      { connection, concurrency: p.concurrency || 5 },
    );
    // OBS-A7: BullMQ's `failed` fires PER ATTEMPT, so a transient blip and a
    // permanent failure looked identical in the logs and nothing aggregated
    // either. Attempts are counted; only exhaustion is reported, for the same
    // reason a retriable orchestration failure is not (OBS-A6): an alert that
    // fires on retries gets muted.
    worker.on("failed", (job, err) => {
      const attempts = (job && job.attemptsMade) || 0;
      const max = (job && job.opts && job.opts.attempts) || 1;
      const terminal = attempts >= max;
      metrics.inc("praxis_jobs_total", { queue: p.name, outcome: terminal ? "dead" : "retry" }, 1);
      logger.error(
        { queue: p.name, job: job && job.name, id: job && job.id, attempts, max, terminal, err },
        terminal ? "job FAILED PERMANENTLY — giving up" : "job attempt failed — will retry",
      );
      if (terminal) {
        report(err, {
          origin: "worker",
          severity: "fatal",
          route: `job/${p.name}/${job && job.name}`,
          extra: { queue: p.name, job_id: job && job.id, attempts, dropped: true },
        });
      }
    });
    worker.on("error", (err) => {
      metrics.inc("praxis_worker_errors_total", { queue: p.name }, 1, "Worker-level errors by queue.");
      logger.error({ queue: p.name, err }, "worker error");
      // Audit 08/12: logged only. One fault per cause, counted; the reporter
      // dedupes the notification.
      report(err, { origin: "worker", severity: "error", route: `job/${p.name}/worker-error`, extra: { queue: p.name } });
    });
    // Audit 08/12: no `stalled` listener. A stalled job is one whose worker
    // died or blocked its event loop past the lock (an OOM kill, a crash, a
    // synchronous loop), and BullMQ quietly put it back on the queue. That is
    // a fault in our code or our sizing, never in the job's input.
    worker.on("stalled", (jobId, prev) => {
      metrics.inc("praxis_jobs_stalled_total", { queue: p.name }, 1, "Jobs abandoned mid-run, by queue.");
      logger.error({ queue: p.name, id: jobId, prev }, "job stalled: its worker stopped mid-run");
      const err = new Error(`A ${p.name} job was abandoned mid-run (its worker died or blocked) and was put back on the queue`);
      err.name = "JobStalled";
      report(err, { origin: "worker", severity: "error", route: `job/${p.name}/stalled`, extra: { queue: p.name, job_id: jobId, prev } });
    });
    // OBS-A5: the worker had no healthcheck and nothing tracked its liveness.
    // A heartbeat makes "the worker is alive" a fact rather than an assumption —
    // failure-by-absence is the class nobody notices until a customer asks
    // where their invoice went.
    worker.on("completed", () => metrics.inc("praxis_jobs_completed_total", { queue: p.name }, 1,
      "Jobs completed, by queue."));
    workers.push(worker);
    logger.info({ queue: p.name, concurrency: p.concurrency || 5 }, "worker registered");
  }
  return workers;
}

/**
 * Register the recurring orchestration tick (BullMQ repeat). Idempotent across
 * restarts — BullMQ dedupes a repeatable by its name + repeat options. Disabled
 * when the interval is 0.
 */
async function scheduleRecurring() {
  // Independent of orchestration: chat scheduling must not stop when an
  // unrelated automation interval is disabled. Durable database rows are the
  // source of truth; the tick also catches up after worker/Redis downtime.
  await require("./queue-producer").enqueue("comms-send-scheduler", "tick", {}, {
    repeat: { every: 30000 }, removeOnComplete: true, removeOnFail: 50,
  });
  // The calls safety sweep (audit D1): a backstop to each call's own
  // deadline jobs, over tenants with recent calls only. The PR-1 tick ran
  // every 15 s over the whole fleet; its repeatable is removed here.
  {
    const safety = { every: config.COMMS_CALL_SAFETY_SWEEP_MS || 300000 };
    const queue = require("./queue-producer").getQueue("comms-call-sweep-scheduler");
    const removed = await require("./call-record-sweep-schedule").removeStaleRepeatables(queue, safety);
    if (removed) logger.info({ removed }, "call safety sweep: removed stale repeatables");
    await require("./queue-producer").enqueue("comms-call-sweep-scheduler", "tick", {}, {
      repeat: safety, removeOnComplete: true, removeOnFail: 50,
    });
  }
  // The call RECORD tick: daily, on a working-hours cron in the corridor's
  // timezone (audit A1: `every: 24h` ran at 00:00 UTC). It never notifies
  // anyone (audit A4); it retries and applies audio retention.
  {
    const recordSweep = {
      pattern: config.COMMS_CALL_RECORD_SWEEP_CRON || "0 10 * * *",
      tz: config.COMMS_CALL_RECORD_SWEEP_TZ || "Africa/Douala",
    };
    const removed = await require("./call-record-sweep-schedule").removeStaleRepeatables(
      require("./queue-producer").getQueue("comms-call-record-sweep-scheduler"),
      recordSweep,
    );
    if (removed) logger.info({ removed }, "call record sweep: removed stale repeatables");
    await require("./queue-producer").enqueue("comms-call-record-sweep-scheduler", "tick", {}, {
      repeat: recordSweep, removeOnComplete: true, removeOnFail: 50,
    });
  }
  // The daily platform call check (calls audit PR-7, O5): a daytime cron in
  // the corridor, so a broken provider or relay is found in working hours.
  {
    const canary = {
      pattern: config.COMMS_CALL_CANARY_CRON || "0 10 * * *",
      tz: config.COMMS_CALL_CANARY_TZ || "Africa/Douala",
    };
    const removed = await require("./call-record-sweep-schedule").removeStaleRepeatables(
      require("./queue-producer").getQueue("comms-call-canary"),
      canary,
    );
    if (removed) logger.info({ removed }, "call canary: removed stale repeatables");
    await require("./queue-producer").enqueue("comms-call-canary", "run", {}, {
      repeat: canary, attempts: 1, removeOnComplete: 30, removeOnFail: 30,
    });
  }
  // Sign-in history retention: daily, in the small hours of the corridor, when
  // nobody is waiting on the table the DELETE touches.
  await require("./queue-producer").enqueue("session-retention", "run", {}, {
    repeat: { pattern: "30 3 * * *", tz: "Africa/Douala" },
    attempts: 1, removeOnComplete: 30, removeOnFail: 30,
  });
  // My Notes: what was deleted 30 days ago, and what a leaver left 90 days ago.
  await require("./queue-producer").enqueue("notes-retention", "run", {}, {
    repeat: { pattern: "40 3 * * *", tz: "Africa/Douala" },
    attempts: 1, removeOnComplete: 30, removeOnFail: 30,
  });
  // The relay's shared secret, when the console owns it. Every 10 minutes:
  // the rotation overlap is 35, so a retired secret is dropped from coturn
  // well inside the window it was promised, and a set that drifted for any
  // other reason repairs itself without anyone noticing. A no-op on a
  // deployment whose secret still lives in `.env`.
  {
    const repeat = { every: 10 * 60 * 1000 };
    await require("./queue-producer").enqueue("turn-secret-sync", "prune", {}, {
      repeat, attempts: 2, removeOnComplete: 20, removeOnFail: 20,
    });
  }

  const every = config.ORCHESTRATION_DISPATCH_INTERVAL_MS;
  if (!every || every <= 0) {
    logger.info("orchestration scheduler disabled (ORCHESTRATION_DISPATCH_INTERVAL_MS=0)");
    return;
  }
   
  const { enqueue } = require("./queue-producer");
  await enqueue("orchestration-scheduler", "tick", {}, { repeat: { every }, removeOnComplete: true, removeOnFail: 50 });
  logger.info({ every }, "orchestration scheduler registered");

  // Mail engine (doc/EMAIL_ENGINE_PLAN.md §5): fan out an IMAP poll per LIVE
  // tenant. Idempotent across restarts (BullMQ dedupes a repeatable by name +
  // repeat options). Disabled when the interval is 0.
  const mailEvery = config.MAIL_SYNC_INTERVAL_MS;
  if (!mailEvery || mailEvery <= 0) {
    logger.info("mail sync scheduler disabled (MAIL_SYNC_INTERVAL_MS=0)");
  } else {
    await enqueue("mail-sync-scheduler", "tick", {}, { repeat: { every: mailEvery }, removeOnComplete: true, removeOnFail: 50 });
    logger.info({ every: mailEvery }, "mail sync scheduler registered");
  }

  // Mail send queue: drain what is due. This is what actually sends mail —
  // POST /mail/send only writes a row — so a deployment that runs the API
  // without a worker will queue messages and never send them. Disabled at 0.
  const flushEvery = config.MAIL_SEND_FLUSH_INTERVAL_MS;
  if (!flushEvery || flushEvery <= 0) {
    logger.warn("mail send-flush scheduler disabled (MAIL_SEND_FLUSH_INTERVAL_MS=0) — queued mail will not be sent");
  } else {
    await enqueue("mail-send-flush-scheduler", "tick", {}, { repeat: { every: flushEvery }, removeOnComplete: true, removeOnFail: 50 });
    logger.info({ every: flushEvery }, "mail send-flush scheduler registered");
  }

  // ── The three mail schedulers that had a WORKER and no TICK ───────────────
  //
  // Exactly the shape called out for `regie-aging` further down this file: a
  // queue registered above, a handler on disk, and nothing anywhere that ever
  // enqueued it — so the feature existed in the tree and not in the product.
  // `MAIL_DELIVERABILITY_INTERVAL_MS` and `MAIL_SLA_SWEEP_INTERVAL_MS` had even
  // been added to config/env.js and then read by nobody.
  //
  // Deliverability: the daily re-check is what turns "your DKIM record
  // disappeared" into a red row on the admin console's Email Deliverability
  // page and a notice in Praxis's morning summary, instead of into invoices
  // that quietly stop arriving (§6.5). Praxis only since SET-04: the tenant is
  // not told.
  const deliverEvery = config.MAIL_DELIVERABILITY_INTERVAL_MS;
  if (!deliverEvery || deliverEvery <= 0) {
    logger.info("mail deliverability scheduler disabled (MAIL_DELIVERABILITY_INTERVAL_MS=0)");
  } else {
    await enqueue("deliverability-check-scheduler", "tick", {}, { repeat: { every: deliverEvery }, removeOnComplete: true, removeOnFail: 50 });
    logger.info({ every: deliverEvery }, "mail deliverability scheduler registered");
  }

  // SLA clocks (§9.2). The interval is the worst-case lateness of a BREACH
  // ALERT, not of the promise itself — the due dates are computed from
  // `first_message_at`, so a worker outage costs notice, never accuracy.
  const slaEvery = config.MAIL_SLA_SWEEP_INTERVAL_MS;
  if (!slaEvery || slaEvery <= 0) {
    logger.info("mail SLA sweep disabled (MAIL_SLA_SWEEP_INTERVAL_MS=0)");
  } else {
    await enqueue("mail-sla-sweep-scheduler", "tick", {}, { repeat: { every: slaEvery }, removeOnComplete: true, removeOnFail: 50 });
    logger.info({ every: slaEvery }, "mail SLA sweep registered");
  }

  // Follow-ups (§9.3): snooze, no-reply boomerang, sequence steps. Warn rather
  // than info when disabled — a user who snoozes a thread has been told it will
  // come back, and a silently disabled sweep breaks that promise invisibly.
  const followEvery = config.MAIL_FOLLOWUP_SWEEP_INTERVAL_MS;
  if (!followEvery || followEvery <= 0) {
    logger.warn("mail follow-up sweep disabled (MAIL_FOLLOWUP_SWEEP_INTERVAL_MS=0) — snoozed threads will not return");
  } else {
    await enqueue("mail-followup-sweep-scheduler", "tick", {}, { repeat: { every: followEvery }, removeOnComplete: true, removeOnFail: 50 });
    logger.info({ every: followEvery }, "mail follow-up sweep registered");
  }

  // Media/document compensation (PR-07): completes scan links whose PATCH
  // never landed and sweeps vault objects orphaned by failed owner-pointer
  // commits. Warn rather than info when disabled — an orphan left by a failed
  // cover replacement is invisible by design until this sweep runs, so a
  // silently disabled sweep turns the compensation guarantees into best
  // wishes.
  const mediaEvery = config.MEDIA_RECONCILE_INTERVAL_MS;
  if (!mediaEvery || mediaEvery <= 0) {
    logger.warn("media reconciliation disabled (MEDIA_RECONCILE_INTERVAL_MS=0) — orphaned vault objects will not be swept");
  } else {
    await enqueue("media-reconcile-scheduler", "tick", {}, { repeat: { every: mediaEvery }, removeOnComplete: true, removeOnFail: 50 });
    logger.info({ every: mediaEvery }, "media reconciliation registered");
  }

  // Help videos: an upload left unfinished for a day is aborted and its pieces removed. Every six
  // hours is plenty for a promise measured in days, and a tick with nothing to do is two queries.
  await enqueue("help-video-purge", "tick", {}, { repeat: { every: 6 * 60 * 60 * 1000 }, removeOnComplete: true, removeOnFail: 50 });

  // The shared reference texts: the same for theirs, and a file whose words were never read is asked for
  // again. At boot too, so what a release learns to read is read at once and not hours later, and a scan
  // the release stopped goes on. A company's own are tidied with its Trash, nightly.
  await enqueue("reference-tidy", "boot", {}, { removeOnComplete: true, removeOnFail: 50 });
  await enqueue("reference-tidy", "tick", {}, { repeat: { every: 6 * 60 * 60 * 1000 }, removeOnComplete: true, removeOnFail: 50 });

  // And what Praxis AI has not learnt of them yet: at boot (texts read by an earlier release) and
  // every fifteen minutes. A tick with nothing new is two queries.
  await enqueue("reference-learn", "boot", {}, { removeOnComplete: true, removeOnFail: 50 });
  await enqueue("reference-learn", "tick", {}, { repeat: { every: 15 * 60 * 1000 }, removeOnComplete: true, removeOnFail: 50 });

  // Purge console: a quarantine is kept 30 days and an Approve link 72 hours, so every six hours
  // keeps both promises within a quarter of a day. A pass with nothing due is three queries.
  await enqueue("purge-sweep", "tick", {}, { repeat: { every: 6 * 60 * 60 * 1000 }, removeOnComplete: true, removeOnFail: 50 });

  // Help Center's meaning index: at boot (a release ships new chapters and manifests) and every
  // fifteen minutes (a vendor that was away, or a new embeddings model). A tick with nothing new
  // costs two queries; the job takes its own lock, so two workers booting together embed once.
  await enqueue("help-index", "boot", {}, { removeOnComplete: true, removeOnFail: 50 });
  await enqueue("help-index", "tick", {}, { repeat: { every: 15 * 60 * 1000 }, removeOnComplete: true, removeOnFail: 50 });

  // Praxis AI's company memory: every fifteen minutes each company's cards are
  // compared with its records, in LIVE and in TEST. Only a new or changed card
  // is embedded, so a tick with nothing changed makes no vendor call, and a
  // company whose memory is switched off costs one query (owner decision,
  // 23/12/2026: changed cards only, every 15 minutes).
  await enqueue("ai-memory-refresh-scheduler", "tick", {}, { repeat: { every: 15 * 60 * 1000 }, removeOnComplete: true, removeOnFail: 50 });
  logger.info("company memory refresh registered (every 15 min)");

  // Praxis AI's tools by meaning: at boot (a release ships new and reworded
  // tools) and every fifteen minutes (a vendor that was away, or a new
  // embeddings model). A tick with nothing new costs two queries; the job
  // takes its own lock, so two workers booting together embed once.
  await enqueue("ai-tool-index", "boot", {}, { removeOnComplete: true, removeOnFail: 50 });
  await enqueue("ai-tool-index", "tick", {}, { repeat: { every: 15 * 60 * 1000 }, removeOnComplete: true, removeOnFail: 50 });

  // Link previews: the backstop sweep. The queue is the fast path (a link posted
  // is a fetch enqueued); this is the one that catches what the fast path missed,
  // which is mostly rows written by a request that had no Redis to enqueue on.
  const linkEvery = config.COMMS_LINK_SWEEP_INTERVAL_MS;
  if (!linkEvery || linkEvery <= 0 || config.COMMS_LINK_PREVIEWS === false) {
    logger.info("link-preview sweep disabled (COMMS_LINK_SWEEP_INTERVAL_MS=0 or COMMS_LINK_PREVIEWS=false)");
  } else {
    await enqueue("comms-link-unfurl-scheduler", "tick", {}, { repeat: { every: linkEvery }, removeOnComplete: true, removeOnFail: 50 });
    logger.info({ every: linkEvery }, "link-preview sweep registered");
  }

  // Mail push-subscription renewal (Graph/Gmail webhooks expire). Disabled at 0.
  const renewEvery = config.MAIL_WEBHOOK_RENEW_INTERVAL_MS;
  if (!renewEvery || renewEvery <= 0) {
    logger.info("mail webhook renew scheduler disabled (MAIL_WEBHOOK_RENEW_INTERVAL_MS=0)");
  } else {
    await enqueue("mail-webhook-renew-scheduler", "tick", {}, { repeat: { every: renewEvery }, removeOnComplete: true, removeOnFail: 50 });
    logger.info({ every: renewEvery }, "mail webhook renew scheduler registered");
  }

  // Error Command Center (doc/PROMPT_ErrorMonitor_Module.md §2.2, §5.3).
  //
  // Retention runs on a CRON at 02:00 UTC rather than `repeat.every`, because
  // the spec names a wall-clock time and an interval-based repeat drifts
  // relative to it after every restart. Escalation runs on an interval, because
  // what matters there is the gap between checks, not the time of day.
  await enqueue("error-maintenance", "purge", {}, {
    repeat: { pattern: "0 2 * * *", tz: "UTC" },
    removeOnComplete: true,
    removeOnFail: 20,
  });
  logger.info("error retention purge registered (02:00 UTC daily)");

  // Faults close themselves after 3 days with no occurrence (owner, 8 Dec
  // 2026). Hourly, so a fault closes within the hour it turns three days quiet.
  await enqueue("error-maintenance", "quiet", {}, {
    repeat: { pattern: "17 * * * *", tz: "UTC" },
    removeOnComplete: true,
    removeOnFail: 20,
  });
  logger.info("quiet fault sweep registered (hourly)");

  const escalateEvery = config.ERROR_ESCALATION_INTERVAL_MS;
  if (!escalateEvery || escalateEvery <= 0) {
    logger.info("error escalation evaluator disabled (ERROR_ESCALATION_INTERVAL_MS=0)");
  } else {
    await enqueue("error-maintenance", "escalate", {}, {
      repeat: { every: escalateEvery },
      removeOnComplete: true,
      removeOnFail: 50,
    });
    logger.info({ every: escalateEvery }, "error escalation evaluator registered");
  }

  // Health sampling (§8.2). Its retention purge shares the 02:00 UTC slot with
  // the error purge above and also sweeps read notifications — see
  // handlers/health-collect.js for why notifications are purged there.
  await enqueue("health-collect", "purge", {}, {
    repeat: { pattern: "0 2 * * *", tz: "UTC" },
    removeOnComplete: true,
    removeOnFail: 20,
  });

  // Smart Comms call metrics (PR-3, §7.2). Two cadences, deliberately:
  //
  //   00:20 UTC daily — the 7-day re-aggregation (which is also what repairs a
  //   window in which the worker was down) and the 400-day purge. A wall-clock
  //   pattern rather than an interval, so a restart does not drift the run —
  //   the same reasoning as the error purge above. 20 past midnight rather than
  //   on the hour: the 02:00 slot is taken by three other purges, and the day
  //   being aggregated has to be over before it is counted.
  //
  //   Hourly — refresh today and evaluate the alarm. A daily evaluation would
  //   make the alarm up to a day stale, and what it watches is a caller being
  //   told their transcript is coming when it is not.
  await enqueue("comms-call-metrics", "aggregate", {}, {
    repeat: { pattern: "20 0 * * *", tz: "UTC" },
    removeOnComplete: true,
    removeOnFail: 20,
  });

  const commsMetricsEvery = config.COMMS_METRICS_ALERT_INTERVAL_MS;
  if (!commsMetricsEvery || commsMetricsEvery <= 0) {
    logger.info("call metrics alert evaluation disabled (COMMS_METRICS_ALERT_INTERVAL_MS=0) — the screen still aggregates nightly");
  } else {
    await enqueue("comms-call-metrics", "alert", {}, {
      repeat: { every: commsMetricsEvery },
      removeOnComplete: true,
      removeOnFail: 50,
    });
    logger.info({ every: commsMetricsEvery }, "call metrics alert evaluator registered");
  }

  const healthEvery = config.HEALTH_SAMPLE_INTERVAL_MS;
  if (!healthEvery || healthEvery <= 0) {
    logger.info("health sampling disabled (HEALTH_SAMPLE_INTERVAL_MS=0) — uptime will report null");
  } else {
    await enqueue("health-collect", "sample", {}, {
      repeat: { every: healthEvery },
      removeOnComplete: true,
      // Deliberately low. A failed sample is worthless five minutes later, and
      // retaining failures here would only hide the fact that the SAMPLES
      // themselves are the record of failure.
      removeOnFail: 20,
    });
    logger.info({ every: healthEvery }, "health sampler registered");
  }

  // Monitoring (doc/OPS_PLATFORM_PLAN.md PR 2). The sample is an interval:
  // what matters is one a minute. The summary is wall-clock (08:00 in Lagos,
  // decision 8), so it is a pattern with a zone and does not drift on restart.
  const monitorEvery = config.MONITOR_SAMPLE_INTERVAL_MS;
  if (!monitorEvery || monitorEvery <= 0) {
    logger.info("monitoring sampler disabled (MONITOR_SAMPLE_INTERVAL_MS=0): Performance and urgent alerts are off");
  } else {
    await enqueue("monitoring", "sample", {}, {
      repeat: { every: monitorEvery },
      attempts: 1,
      removeOnComplete: true,
      removeOnFail: 20,
    });
    await enqueue("monitoring", "rollup", {}, {
      repeat: { every: 5 * 60_000 },
      attempts: 1,
      removeOnComplete: true,
      removeOnFail: 20,
    });
    logger.info({ every: monitorEvery }, "monitoring sampler registered");
  }
  if (config.MONITOR_DIGEST_CRON) {
    await enqueue("monitoring", "digest", {}, {
      repeat: { pattern: config.MONITOR_DIGEST_CRON, tz: config.MONITOR_DIGEST_TZ || "Africa/Lagos" },
      // Retried every 5 minutes until about 09:00: mail down for a few
      // seconds at 08:00 must not lose the day's summary. The digest's own
      // row (monitor_digest) stops a second send.
      attempts: 12,
      backoff: { type: "fixed", delay: 5 * 60_000 },
      removeOnComplete: true,
      removeOnFail: 20,
    });
    logger.info({ pattern: config.MONITOR_DIGEST_CRON, tz: config.MONITOR_DIGEST_TZ }, "monitoring summary registered");
  }
  await enqueue("monitoring", "purge", {}, {
    repeat: { pattern: "15 2 * * *", tz: "UTC" },
    removeOnComplete: true,
    removeOnFail: 20,
  });

  // Live FX daily sync (MOD-08). FX_SYNC_CRON is a wall-clock cron (default
  // midnight), so use repeat.pattern with a tz — an interval-based repeat would
  // drift off midnight after every restart, the same reasoning as the error
  // retention purge above. The scheduler fans out one fx-sync job per LIVE tenant
  // (base → all active currencies). Empty FX_SYNC_CRON disables it; "Sync now"
  // in the app still works.
  const fxCron = config.FX_SYNC_CRON;
  if (!fxCron) {
    logger.info("fx sync scheduler disabled (FX_SYNC_CRON empty)");
  } else {
    await enqueue("fx-sync-scheduler", "tick", {}, {
      repeat: { pattern: fxCron, tz: config.FX_SYNC_TZ || "UTC" },
      removeOnComplete: true,
      removeOnFail: 50,
    });
    logger.info({ pattern: fxCron, tz: config.FX_SYNC_TZ || "UTC" }, "fx sync scheduler registered");
  }

  // Monthly leave accrual (MOD-15, 0688). Wall-clock cron for the same reason as
  // the FX sync: "the 1st at 02:00" is a calendar promise, and an interval-based
  // repeat drifts off it after every restart. The fan-out enqueues one job per
  // tenant environment; the job itself is idempotent per (employee, type,
  // month), so a missed month is recovered by the next tick rather than lost.
  const leaveCron = config.LEAVE_ACCRUAL_CRON;
  if (!leaveCron) {
    logger.info("leave accrual scheduler disabled (LEAVE_ACCRUAL_CRON empty)");
  } else {
    await enqueue("leave-accrual-scheduler", "tick", {}, {
      repeat: { pattern: leaveCron, tz: config.FX_SYNC_TZ || "UTC" },
      removeOnComplete: true,
      removeOnFail: 50,
    });
    logger.info({ pattern: leaveCron, tz: config.FX_SYNC_TZ || "UTC" }, "leave accrual scheduler registered");
  }

  // Next year's accounting months (PAY-02). Daily, idempotent; it only adds a
  // year from 1 December, so the other 334 days it changes nothing.
  const ledgerCron = config.LEDGER_YEAR_CRON;
  if (!ledgerCron) {
    logger.info("ledger year scheduler disabled (LEDGER_YEAR_CRON empty)");
  } else {
    await enqueue("ledger-year-scheduler", "tick", {}, {
      repeat: { pattern: ledgerCron, tz: config.FX_SYNC_TZ || "UTC" },
      removeOnComplete: true,
      removeOnFail: 50,
    });
    logger.info({ pattern: ledgerCron, tz: config.FX_SYNC_TZ || "UTC" }, "ledger year scheduler registered");
  }

  // Nightly attendance reconciliation (MOD-14, 0697). 03:00 local, i.e. after
  // the day it reconciles is definitively over in the workplace timezone — and
  // before anybody opens the app to look at it. The job defaults to YESTERDAY,
  // so the hour only decides when the answer appears, never which day is
  // charged; a missed night is recovered by re-running the date by hand.
  const attCron = config.ATTENDANCE_RECONCILE_CRON;
  if (!attCron) {
    logger.info("attendance reconcile scheduler disabled (ATTENDANCE_RECONCILE_CRON empty)");
  } else {
    await enqueue("attendance-reconcile-scheduler", "tick", {}, {
      repeat: { pattern: attCron, tz: config.FX_SYNC_TZ || "UTC" },
      removeOnComplete: true,
      removeOnFail: 50,
    });
    logger.info({ pattern: attCron, tz: config.FX_SYNC_TZ || "UTC" }, "attendance reconcile scheduler registered");
  }

  // Discipline (15682): suspensions whose last day has passed are over. 00:30
  // local, before the nightly attendance run settles the day.
  const disciplineCron = config.DISCIPLINE_MORNING_CRON;
  if (!disciplineCron) {
    logger.info("discipline morning scheduler disabled (DISCIPLINE_MORNING_CRON empty)");
  } else {
    await enqueue("discipline-morning-scheduler", "tick", {}, {
      repeat: { pattern: disciplineCron, tz: config.FX_SYNC_TZ || "UTC" },
      removeOnComplete: true,
      removeOnFail: 50,
    });
    logger.info({ pattern: disciplineCron, tz: config.FX_SYNC_TZ || "UTC" }, "discipline morning scheduler registered");
  }

  // Clock reminders (MOD-14, 15120). Every 60s rather than a cron: "at your
  // start time" is promised to a minute. The tick fans out per tenant (LIVE
  // only, where the clock lives) and each sweep is silent almost always.
  const clockReminderEvery = config.ATTENDANCE_REMINDER_EVERY_MS;
  if (!clockReminderEvery) {
    logger.info("clock reminder sweep disabled (ATTENDANCE_REMINDER_EVERY_MS=0)");
  } else {
    await enqueue("attendance-reminder-scheduler", "tick", {}, {
      repeat: { every: clockReminderEvery },
      removeOnComplete: true,
      removeOnFail: 50,
    });
    logger.info({ every: clockReminderEvery }, "clock reminder scheduler registered");
  }

  // Approval reminders (15190): 24 hours to whoever can decide, 48 hours to the
  // CEO, each once per approval. An interval, so the promise holds to within a
  // quarter of an hour whatever time the approval opened.
  const approvalReminderEvery = config.APPROVAL_REMINDER_EVERY_MS;
  if (!approvalReminderEvery) {
    logger.info("approval reminder sweep disabled (APPROVAL_REMINDER_EVERY_MS=0)");
  } else {
    await enqueue("approval-reminder-scheduler", "tick", {}, {
      repeat: { every: approvalReminderEvery },
      removeOnComplete: true,
      removeOnFail: 50,
    });
    logger.info({ every: approvalReminderEvery }, "approval reminder scheduler registered");
  }

  // Contract term + probation warnings (MOD-12, 0700). 07:00 local — these are
  // for a person to act on, so they should be waiting when the working day
  // starts rather than arriving overnight among the machine noise.
  const lapseCron = config.CONTRACT_LAPSE_CRON;
  if (!lapseCron) {
    logger.info("contract lapse scheduler disabled (CONTRACT_LAPSE_CRON empty)");
  } else {
    await enqueue("contract-lapse-scheduler", "tick", {}, {
      repeat: { pattern: lapseCron, tz: config.FX_SYNC_TZ || "UTC" },
      removeOnComplete: true,
      removeOnFail: 50,
    });
    logger.info({ pattern: lapseCron, tz: config.FX_SYNC_TZ || "UTC" }, "contract lapse scheduler registered");
  }

  // Document expiry reminders (MOD-64, doc/DOCUMENT_LIBRARY.md §10): 60, 30 and
  // 7 days ahead and on the day, for library files and the four registers.
  // 07:00 local, waiting when the working day starts.
  const docExpiryCron = config.DOCUMENT_EXPIRY_CRON;
  if (!docExpiryCron) {
    logger.info("document expiry scheduler disabled (DOCUMENT_EXPIRY_CRON empty)");
  } else {
    await enqueue("document-expiry-scheduler", "tick", {}, {
      repeat: { pattern: docExpiryCron, tz: config.FX_SYNC_TZ || "UTC" },
      removeOnComplete: true,
      removeOnFail: 50,
    });
    logger.info({ pattern: docExpiryCron, tz: config.FX_SYNC_TZ || "UTC" }, "document expiry scheduler registered");
  }

  // Extra-charge warnings (MOD-28, 15873), beside the document reminders: what is
  // about to cost at the port is on the desk when the working day starts.
  const extraChargesCron = config.EXTRA_CHARGE_WARNINGS_CRON;
  if (!extraChargesCron) {
    logger.info("extra-charge warnings disabled (EXTRA_CHARGE_WARNINGS_CRON empty)");
  } else {
    await enqueue("extra-charge-warnings-scheduler", "tick", {}, {
      repeat: { pattern: extraChargesCron, tz: config.FX_SYNC_TZ || "UTC" },
      removeOnComplete: true,
      removeOnFail: 50,
    });
    logger.info({ pattern: extraChargesCron, tz: config.FX_SYNC_TZ || "UTC" }, "extra-charge warnings registered");
  }

  // First days and last days (15640): whoever starts today becomes Active, and a
  // departure whose last working day was yesterday is finished. 00:20 local.
  const lifecycleCron = config.EMPLOYEE_LIFECYCLE_CRON;
  if (!lifecycleCron) {
    logger.info("employee lifecycle scheduler disabled (EMPLOYEE_LIFECYCLE_CRON empty)");
  } else {
    await enqueue("employee-lifecycle-scheduler", "tick", {}, {
      repeat: { pattern: lifecycleCron, tz: config.FX_SYNC_TZ || "UTC" },
      removeOnComplete: true,
      removeOnFail: 50,
    });
    logger.info({ pattern: lifecycleCron, tz: config.FX_SYNC_TZ || "UTC" }, "employee lifecycle scheduler registered");
  }

  // Employee papers (15280): each person's papers status and the reminders for
  // papers HR asked for. 07:10 local, after the expiry reminders.
  const papersCron = config.EMPLOYEE_PAPERS_CRON;
  if (!papersCron) {
    logger.info("employee papers scheduler disabled (EMPLOYEE_PAPERS_CRON empty)");
  } else {
    await enqueue("employee-papers-scheduler", "tick", {}, {
      repeat: { pattern: papersCron, tz: config.FX_SYNC_TZ || "UTC" },
      removeOnComplete: true,
      removeOnFail: 50,
    });
    logger.info({ pattern: papersCron, tz: config.FX_SYNC_TZ || "UTC" }, "employee papers scheduler registered");
  }

  // The morning compliance run: Run Checks for every tenant, LIVE, so every
  // client, supplier and employee is rechecked each day. 07:20, after the
  // papers run, whose statuses it reads.
  const complianceCron = config.COMPLIANCE_CHECKS_CRON;
  if (!complianceCron) {
    logger.info("compliance checks scheduler disabled (COMPLIANCE_CHECKS_CRON empty)");
  } else {
    await enqueue("compliance-checks-scheduler", "tick", {}, {
      repeat: { pattern: complianceCron, tz: config.FX_SYNC_TZ || "UTC" },
      removeOnComplete: true,
      removeOnFail: 50,
    });
    logger.info({ pattern: complianceCron, tz: config.FX_SYNC_TZ || "UTC" }, "compliance checks scheduler registered");
  }

  // The Library Trash (DOC-15): files removed 30 days ago are deleted for good,
  // once a night, in LIVE and TEST.
  const trashPurgeCron = config.LIBRARY_TRASH_PURGE_CRON;
  if (!trashPurgeCron) {
    logger.info("library trash purge disabled (LIBRARY_TRASH_PURGE_CRON empty)");
  } else {
    await enqueue("library-trash-purge-scheduler", "tick", {}, {
      repeat: { pattern: trashPurgeCron, tz: config.FX_SYNC_TZ || "UTC" },
      removeOnComplete: true,
      removeOnFail: 50,
    });
    logger.info({ pattern: trashPurgeCron, tz: config.FX_SYNC_TZ || "UTC" }, "library trash purge scheduler registered");
  }

  // Workspace reminders (MOD-00A, 13810). Every 60s rather than a cron, because
  // a reminder is promised to a minute — a wall-clock schedule would make
  // "15 minutes before" mean "whenever the slot next comes round". The tick
  // fans out per tenant and environment; each sweep is one indexed partial
  // scan over rows that are armed AND due, which is empty almost always.
  const reminderEvery = config.WORKSPACE_REMINDER_EVERY_MS;
  if (!reminderEvery) {
    logger.info("workspace reminder sweep disabled (WORKSPACE_REMINDER_EVERY_MS=0)");
  } else {
    await enqueue("workspace-reminder-scheduler", "tick", {}, {
      repeat: { every: reminderEvery },
      removeOnComplete: true,
      removeOnFail: 50,
    });
    logger.info({ every: reminderEvery }, "workspace reminder scheduler registered");
  }

  // Careers job alerts (13792). Daily, and a digest rather than one mail per
  // vacancy: a tenant publishing four roles in an afternoon must not send four
  // emails to the same person, which is the difference between an alert people
  // keep and one they mark as spam.
  const careersCron = config.CAREERS_ALERTS_CRON;
  if (!careersCron) {
    logger.info("careers alert scheduler disabled (CAREERS_ALERTS_CRON empty)");
  } else {
    await enqueue("careers-alerts-scheduler", "tick", {}, {
      repeat: { pattern: careersCron, tz: config.FX_SYNC_TZ || "UTC" },
      removeOnComplete: true,
      removeOnFail: 50,
    });
    logger.info({ pattern: careersCron, tz: config.FX_SYNC_TZ || "UTC" }, "careers alert scheduler registered");
  }

  // Régie d'avance aging (MOD-49, KB §6.8 step 4). The `regie-aging` WORKER has
  // been registered since the module shipped and nothing ever enqueued it, so
  // the aging step only ran if a human POSTed /regie/age-due — which meant in
  // practice it did not run at all, and advances sat in 581 past their window.
  // This is the missing half. Fans out per tenant AND per corporate entity,
  // because the reclassification is a journal entry and needs an entity.
  const regieCron = config.REGIE_AGING_CRON;
  if (!regieCron) {
    logger.info("regie aging scheduler disabled (REGIE_AGING_CRON empty)");
  } else {
    await enqueue("regie-aging-scheduler", "tick", {}, {
      repeat: { pattern: regieCron, tz: config.FX_SYNC_TZ || "UTC" },
      removeOnComplete: true,
      removeOnFail: 50,
    });
    logger.info({ pattern: regieCron, tz: config.FX_SYNC_TZ || "UTC" }, "regie aging scheduler registered");
  }

  // Loans (MOD-53): the month's interest, then the reminders, several times a day.
  if (!config.LOAN_DAY_CRON) {
    logger.info("loans: interest and reminders disabled (LOAN_DAY_CRON empty)");
  } else {
    await enqueue("loan-day-scheduler", "tick", {}, {
      repeat: { pattern: config.LOAN_DAY_CRON, tz: config.FX_SYNC_TZ || "UTC" }, removeOnComplete: true, removeOnFail: 50,
    });
    logger.info({ pattern: config.LOAN_DAY_CRON, tz: config.FX_SYNC_TZ || "UTC" }, "loans: interest and reminders scheduled");
  }

  /*
   * Tax obligation generation + reminders (MOD-01, PR-05). 05:00 local: after
   * the ledger-writing jobs and early enough to be finished before the 07:00
   * contract warnings, so the reminders land in the same morning feed a person
   * is already reading.
   *
   * Wall-clock cron rather than an interval for the reason the leave-accrual
   * comment gives — "by the 15th" is a calendar promise, and an interval-based
   * repeat drifts off it after every restart. Both halves are idempotent, so a
   * missed day is recovered by the next tick rather than lost, and a tenant
   * that wants an hourly belt-and-braces pass can set `0 * * * *` without
   * duplicating anything.
   */
  const taxObligationCron = config.TAX_OBLIGATION_CRON;
  if (!taxObligationCron) {
    logger.info("tax obligation scheduler disabled (TAX_OBLIGATION_CRON empty)");
  } else {
    await enqueue("tax-obligation-scheduler", "tick", {}, {
      repeat: { pattern: taxObligationCron, tz: config.FX_SYNC_TZ || "UTC" },
      removeOnComplete: true,
      removeOnFail: 50,
    });
    logger.info({ pattern: taxObligationCron, tz: config.FX_SYNC_TZ || "UTC" }, "tax obligation scheduler registered");
  }

  // Scheduled Reports were removed with their hourly tick (SET-05, 10/12/2026:
  // Praxis AI produces a report on request). BullMQ keeps a repeatable
  // registered until it is removed, and no worker takes these queues any more,
  // so the tick an earlier release left in Redis is removed here.
  for (const name of ["scheduled-report-scheduler", "scheduled-report"]) {
    const retiredQueue = require("./queue-producer").getQueue(name);
    for (const r of await retiredQueue.getRepeatableJobs()) {
      await retiredQueue.removeRepeatableByKey(r.key);
      logger.info({ key: r.key, queue: name }, "retired scheduled report schedule removed");
    }
  }

  /*
   * Signing reminders — hourly, at :20, clear of the report tick.
   *
   * Hourly rather than daily because the rule is "two days, then five days",
   * and a daily tick would make that mean "somewhere between two and three
   * days, depending when the fleet cron fires". The sweep is an indexed range
   * scan that returns nothing almost every hour.
   */
  const signatureCron = config.SIGNATURE_REMINDER_CRON;
  if (!signatureCron) {
    logger.info("signature reminder scheduler disabled (SIGNATURE_REMINDER_CRON empty)");
  } else {
    await enqueue("signature-reminder-scheduler", "tick", {}, {
      repeat: { pattern: signatureCron, tz: "UTC" },
      removeOnComplete: true,
      removeOnFail: 50,
    });
    logger.info({ pattern: signatureCron }, "signature reminder scheduler registered");
  }

  // Certified signing (QES) left the product with its provider (SET-02,
  // Configure review, 10/12/2026). BullMQ keeps a repeatable registered until
  // it is removed, and no worker takes these queues any more, so the poll and
  // quota ticks an earlier release left in Redis are removed here.
  for (const name of ["qes-poll-scheduler", "qes-quota"]) {
    const retired = require("./queue-producer").getQueue(name);
    for (const r of await retired.getRepeatableJobs()) {
      await retired.removeRepeatableByKey(r.key);
      logger.info({ key: r.key, queue: name }, "retired certified signing schedule removed");
    }
  }

  // Sandbox auto-wipe (G3, PRD §5.5). Daily at 03:30 UTC — outside every
  // working day in Africa/Lagos and clear of the fleet backup at 01:00, so a
  // rebuild never races a dump. The tick itself only ENQUEUES per tenant; each
  // tenant's sandbox_wipe_days is honoured inside the scheduler (skip if the
  // last wipe is newer than the window), and the worker jobId is per-tenant-
  // per-day so a re-run never double-wipes.
  const sandboxWipeCron = config.SANDBOX_WIPE_CRON;
  if (!sandboxWipeCron) {
    logger.info("sandbox wipe scheduler disabled (SANDBOX_WIPE_CRON empty)");
  } else {
    await enqueue("sandbox-wipe-scheduler", "tick", {}, {
      repeat: { pattern: sandboxWipeCron, tz: "UTC" },
      removeOnComplete: true,
      removeOnFail: 50,
    });
    logger.info({ pattern: sandboxWipeCron }, "sandbox wipe scheduler registered");
  }

  // God Mode left the tenant app (CFG-04, doc/CONFIGURE_REVIEW_ENGINEERING_GUIDE.md
  // Q3) and its weekly PIN rotation went with it. BullMQ keeps a repeatable
  // registered until it is removed, and no worker takes this queue any more,
  // so the Monday tick an earlier release left in Redis is removed here.
  const retiredPinQueue = require("./queue-producer").getQueue("godmode-pin-rotation-scheduler");
  for (const r of await retiredPinQueue.getRepeatableJobs()) {
    await retiredPinQueue.removeRepeatableByKey(r.key);
    logger.info({ key: r.key }, "retired godmode pin rotation schedule removed");
  }

  // Nightly fleet backup (§3.2, WS-B1). Wall-clock cron for the same reason as
  // the error purge: D4's RPO is a promise about hours of data loss, and an
  // interval-based repeat drifts off the quiet window after every restart.
  const backupCron = config.BACKUP_CRON;
  const setCron = config.BACKUP_SET_CRON;
  const backupQueue = require("./queue-producer").getQueue("backup-run");

  // Backup sets (doc/OPS_PLATFORM_PLAN.md, PR 1). Every 6 hours, one encrypted
  // set of every database, the server settings and the new documents, copied
  // to the cloud and pulled by the ops server. It REPLACES the nightly
  // per-tenant dump ("fleet") and, where documents are on this server's disk,
  // the unencrypted document copy beside them ("objects"). Those repeatables
  // are removed from Redis here: BullMQ keeps a repeatable registered until it
  // is removed, and leaving them would run both systems side by side.
  //
  // "prune" is KEPT: it ages the old unencrypted dumps in `pg/` out under their
  // own retention (30 daily, 12 weekly), by which time the sets' ladder reaches
  // as far back, and it is the only sweep of the WAL archive in `wal/`.
  const objectsRetired = setCron && config.STORAGE_DRIVER === "local";
  if (setCron) {
    const existing = await backupQueue.getRepeatableJobs();
    for (const r of existing) {
      const retired = r.name === "fleet" || (r.name === "objects" && objectsRetired);
      const staleSet = r.name === "set" && (r.pattern !== setCron || (r.tz || null) !== "UTC");
      if (retired || staleSet) await backupQueue.removeRepeatableByKey(r.key);
    }
    await enqueue("backup-run", "set", {}, {
      repeat: { pattern: setCron, tz: "UTC" },
      // Once. A retry would make a SECOND set a few minutes later, under a new
      // id, after the first had already raised backup.failed and said why.
      attempts: 1,
      removeOnComplete: true,
      removeOnFail: 200,
    });
    logger.info({ pattern: setCron }, "backup sets registered (every 6 hours)");
  } else {
    logger.warn("BACKUP SETS DISABLED (BACKUP_SET_CRON empty) — falling back to the nightly per-tenant dump");
  }

  if (!backupCron) {
    logger.warn(
      "NIGHTLY BACKUP DISABLED (BACKUP_CRON empty) — tenants have no scheduled backup",
    );
  } else {
    if (!setCron) {
      await enqueue("backup-run", "fleet", {}, {
        repeat: { pattern: backupCron, tz: "UTC" },
        removeOnComplete: true,
        // Backup failures are kept far longer than other jobs': the history of
        // which nights failed is the record that answers "how far back can we
        // actually restore this tenant".
        removeOnFail: 200,
      });
    }
    {
      // Retention runs two hours after the backup, not alongside it: pruning
      // before the night's dump has landed would delete the old copy that the
      // failed new one was meant to replace.
      const [min, hour, ...rest] = backupCron.split(" ");
      const pruneCron = [min, String((Number(hour) + 2) % 24), ...rest].join(" ");
      await enqueue("backup-run", "prune", {}, {
        repeat: { pattern: pruneCron, tz: "UTC" },
        removeOnComplete: true,
        removeOnFail: 20,
      });
      logger.info({ pattern: backupCron, prune: pruneCron }, "nightly fleet backup registered");
    }

    // Object storage offsite sync (WS-B2). A Postgres dump does not cover vault
    // documents — the rows survive while the bytes they point at are gone —
    // so this runs on the same nightly cadence, one hour after the DB backup.
    const [oMin, oHour, ...oRest] = backupCron.split(" ");
    const objectCron = [oMin, String((Number(oHour) + 1) % 24), ...oRest].join(" ");
    // Superseded by the documents chunk in each backup set, which copies a
    // document once, encrypted, OFF this server, but only for documents on
    // this server's disk. Kept when the sets are off, or when documents live
    // in a bucket (STORAGE_DRIVER=s3), which the chunks do not read.
    if (!objectsRetired) {
      await enqueue("backup-run", "objects", {}, {
        repeat: { pattern: objectCron, tz: "UTC" },
        removeOnComplete: true,
        removeOnFail: 200,
      });
    }

    // Integrity scan (WS-B4). Weekly, not nightly: it reads every object's
    // bytes to re-hash them, which is far heavier than the sync and only needs
    // to run often enough to catch corruption BEFORE a restore needs the file.
    await enqueue("backup-run", "scan", {}, {
      repeat: { pattern: `${oMin} ${(Number(oHour) + 3) % 24} * * 0`, tz: "UTC" },
      removeOnComplete: true,
      removeOnFail: 200,
    });
    logger.info({ objects: objectCron }, "object sync + weekly integrity scan registered");

    // WAL archive health (WS-B1 layer 2). Every 15 minutes, NOT nightly: this
    // is the check that protects a 5-minute recovery objective, and a check
    // that runs once a day can only ever tell you the archive died sometime in
    // the last 24 hours — which is the very window the archive exists to
    // shorten. archive_command itself writes no bookkeeping (it sits on the
    // Postgres host's critical path), so a dead archiver is invisible until
    // this runs.
    if (config.WAL_ARCHIVE_ENABLED) {
      await enqueue("backup-run", "wal", {}, {
        repeat: { every: 15 * 60_000 },
        removeOnComplete: true,
        removeOnFail: 200,
      });
      // The lag limit itself is vault-first and read per check, so it is not
      // logged here — a value printed at registration would go stale the moment
      // someone changed it in the console.
      logger.info("WAL archive health check registered (every 15m)");
    } else {
      logger.info(
        "WAL archiving is OFF (WAL_ARCHIVE_ENABLED=false) — recovery is limited to the nightly dump, so the real RPO is 24h",
      );
    }
  }

  // Monthly restore rehearsal (§3.2, WS-B3). On by default: an unrehearsed
  // backup is the exact thing §3.2 identifies as not being a backup at all.
  const drillCron = config.RESTORE_DRILL_CRON;
  if (!drillCron) {
    logger.warn(
      "RESTORE DRILL DISABLED (RESTORE_DRILL_CRON empty) — backups will never be verified by restore",
    );
  } else {
    await enqueue("backup-run", "drill", {}, {
      repeat: { pattern: drillCron, tz: "UTC" },
      removeOnComplete: true,
      removeOnFail: 200,
    });
    logger.info({ pattern: drillCron }, "monthly restore drill registered");
  }

  // Per-tenant health sweep (§3.1, WS-H1/H2). This is the one that catches the
  // failure fleet-wide metrics are structurally blind to: the process is up,
  // thirty-nine tenants are fine, and one tenant's database is wedged.
  const tenantHealthEvery = config.TENANT_HEALTH_INTERVAL_MS;
  if (!tenantHealthEvery || tenantHealthEvery <= 0) {
    logger.info("per-tenant health sweep disabled (TENANT_HEALTH_INTERVAL_MS=0)");
  } else {
    await enqueue("ops-sweep", "health", {}, {
      repeat: { every: tenantHealthEvery },
      removeOnComplete: true,
      removeOnFail: 20,
    });
    logger.info({ every: tenantHealthEvery }, "per-tenant health sweep registered");
  }

  // Uptime probing (§3.4, WS-U1). The interval is also the denominator of the
  // availability figure, so changing it changes what past percentages mean.
  //
  // UPTIME_PROBE_IN_PROCESS is the switch, NOT the interval. Once
  // scripts/ops/uptime-probe.js runs as its own process — which is what WS-U1
  // actually asks for, since a prober inside the API cannot observe the API
  // being down — set it false. Leaving both on double-samples every host and
  // inflates availability; zeroing the interval instead would stop this sweep
  // but also redefine what every past percentage meant.
  const uptimeEvery = config.UPTIME_PROBE_INTERVAL_MS;
  if (!config.UPTIME_PROBE_IN_PROCESS) {
    logger.info("in-process uptime probing off (UPTIME_PROBE_IN_PROCESS=false) — expecting the external prober");
  } else if (!uptimeEvery || uptimeEvery <= 0) {
    logger.info("uptime probing disabled (UPTIME_PROBE_INTERVAL_MS=0)");
  } else {
    await enqueue("ops-sweep", "uptime", {}, {
      repeat: { every: uptimeEvery },
      removeOnComplete: true,
      removeOnFail: 20,
    });
    logger.info({ every: uptimeEvery }, "uptime probe registered (in-process)");
  }

  // Alert evaluation (§3.3, WS-ER1). Deliberately far less frequent than the
  // sweeps that feed it: measure often, notify rarely. A channel that repeats
  // the same RED tenant every five minutes is a channel people mute, and a
  // muted channel is the same as no alerting at all.
  await enqueue("ops-sweep", "alert", {}, {
    repeat: { every: Number(config.OPS_ALERT_INTERVAL_MS || 1_800_000) },
    removeOnComplete: true,
    removeOnFail: 20,
  });

  // Usage metering (§5, WS-S3). Hourly, not per-request: enforcement reads
  // these figures, and re-counting seats or re-summing an AI ledger on every
  // action would put a cross-database query on the critical path of the exact
  // operations a busy tenant does most.
  //
  // The trade is stated where it is enforced: a tenant can sit slightly over a
  // hard limit between sweeps. Hourly keeps that overshoot to a unit or two,
  // and the seat path — the one that matters commercially — takes a live count
  // anyway, because there the accuracy is free.
  await enqueue("ops-sweep", "usage", {}, {
    repeat: { every: Number(config.USAGE_METER_INTERVAL_MS || 3_600_000) },
    removeOnComplete: true,
    removeOnFail: 20,
  });
  logger.info("usage metering registered");

  // Ops retention shares the 02:00 UTC slot with the other purges.
  await enqueue("ops-sweep", "purge", {}, {
    repeat: { pattern: "0 2 * * *", tz: "UTC" },
    removeOnComplete: true,
    removeOnFail: 20,
  });
  logger.info("ops alert evaluation + retention registered");
  // The Company Profile was retired (ENG-02, 17/12/2026) with its nightly
  // refresh. BullMQ keeps a repeatable registered until it is removed, and no
  // worker takes these queues any more, so the tick an earlier release left in
  // Redis is removed here.
  for (const name of ["company-profile-refresh-scheduler", "company-profile-refresh"]) {
    const retired = require("./queue-producer").getQueue(name);
    for (const r of await retired.getRepeatableJobs()) {
      await retired.removeRepeatableByKey(r.key);
      logger.info({ key: r.key, queue: name }, "retired company profile refresh schedule removed");
    }
  }
  // A sent quotation past its last valid day becomes EXPIRED (lean revamp PR 4).
  // 00:20 UTC: after the day has ended everywhere the corridor works.
  await enqueue("quotation-expiry-scheduler", "tick", {}, {
    repeat: { pattern: "20 0 * * *", tz: "UTC" }, removeOnComplete: true, removeOnFail: 50,
  });
  logger.info("nightly quotation expiry registered");
  // Milestone SLA scan (MOD-31). Wall-clock cron for the same reason as FX: the
  // whole point is landing at the start and the end of a working day, and an
  // interval-based repeat drifts off that after every restart. Empty
  // MILESTONE_SLA_CRON disables it; POST /milestones/dossier/:id/recalculate
  // still works by hand.
  const slaCron = config.MILESTONE_SLA_CRON;
  if (!slaCron) {
    logger.info("milestone SLA scheduler disabled (MILESTONE_SLA_CRON empty)");
  } else {
    await enqueue("milestone-sla-scheduler", "tick", {}, {
      repeat: { pattern: slaCron, tz: config.MILESTONE_SLA_TZ || "UTC" },
      removeOnComplete: true,
      removeOnFail: 50,
    });
    logger.info({ pattern: slaCron, tz: config.MILESTONE_SLA_TZ || "UTC" }, "milestone SLA scheduler registered");
  }
}

// How long the jobs in hand get to finish once a stop is asked for. Docker
// kills the worker `stop_grace_period` (2 minutes, docker-compose.yml) after
// the SIGTERM, and the telemetry flush below needs its 3 s before that, so
// this stays well inside it. It was the bare 10 s Docker default with no
// limit of our own: a deploy killed a mail sync mid-read, and the next worker
// reported it stalled (fault c8cc52b5, 08/12/2026).
const SHUTDOWN_WAIT_MS = 105000;
let shuttingDown = null;

/**
 * Stop taking jobs, let the ones in hand finish (a long one reads
 * `stopping.isStopping()` and ends early, keeping what it did), then exit.
 * A job still running when the wait is over is left to be reported as
 * stalled and run again: that is a real fault, and it is reported.
 */
function shutdown(sig, { waitMs = SHUTDOWN_WAIT_MS } = {}) {
  if (!shuttingDown) shuttingDown = stopWorkers(sig, waitMs);
  return shuttingDown;
}

async function stopWorkers(sig, waitMs) {
  logger.info({ sig, wait_ms: waitMs }, "worker shutting down");
  stopping.begin();
  let timer;
  const outOfTime = new Promise((resolve) => {
    timer = setTimeout(() => resolve(true), waitMs);
    if (timer.unref) timer.unref();
  });
  const late = await Promise.race([
    Promise.allSettled(workers.map((w) => w.close())).then(() => false),
    outOfTime,
  ]);
  clearTimeout(timer);
  if (late) {
    logger.error({ sig, wait_ms: waitMs },
      "worker shutdown: jobs were still running when the stop window closed; they will be reported as stalled and run again");
  }
  // Faults and request stats still buffered are written before the exit
  // (audit 08/12), after the workers stop so their last failures are in it.
  await require("../shared/observability/shutdown-flush").flushTelemetry(3000);
  await closeRedis();
  process.exit(0);
}

async function main() {
  // REPORTED, not just logged — spec §2.3 point 2.
  //
  // These two logged and stopped there, so a worker crash reached a log file on
  // a box whose logs are wiped on every deploy (OBS-L7) and nothing else. The
  // Error Center never saw it: `platform.error_event.origin` has a 'worker'
  // value in its CHECK constraint that nothing outside a job handler ever wrote.
  //
  // That is the wrong process to leave silent. The worker is what evaluates
  // escalation rules and samples uptime, so a worker that has died is also a
  // worker that will not tell anyone anything — including that it died. The
  // report goes through the same sink as the API's, which is durable.
  //
  // `report` is already imported at module scope; the local re-require that was
  // here shadowed it. Harmless today, but a second binding to the reporter is a
  // second copy of its dedupe and rate-limit state the moment anything resets
  // the module registry — so it uses the one import, like the rest of the file.
  process.on("unhandledRejection", (reason) => {
    logger.error({ err: reason }, "unhandledRejection (worker)");
    report(reason, { origin: "worker", severity: "error", route: "unhandledRejection" });
  });
  process.on("uncaughtException", (err) => {
    logger.error({ err }, "uncaughtException (worker)");
    report(err, { origin: "worker", severity: "fatal", route: "uncaughtException" });
  });

  // The live copy's app (doc/STANDBY.md): its database is a read-only copy of
  // the main server's, and jobs there would email, sync and charge twice. The
  // standby agent starts the worker only once this server has taken over, with
  // STANDBY_MODE=false; this guards against starting it by hand before that.
  if (config.STANDBY_MODE) {
    logger.warn("STANDBY_MODE: this is the live copy; jobs run only once it takes over");
    setInterval(() => {}, 1 << 30);
    return;
  }

  // The compose healthcheck reads this file's age (alive-file.js). Before the
  // gate: dormant on purpose is alive, not unhealthy.
  require("../shared/observability/alive-file").start();
  // Dormant while the standby server is in charge (role-guard.js): jobs run
  // on whichever server is active, never on both.
  await require("../services/platform/standby/role-guard").gate("worker");

  // Faults the previous process could not write before it ended.
  require("../shared/observability/error-store").replaySpill();
  await initRedis();
  // The Help Center's guide takes seconds to read, all of them on the one thread
  // every job shares. The help-index job did it with the others already running,
  // and their database connections timed out meanwhile (fault 0e40f52c). So it is
  // read before the first job is taken, as server.js does before it listens.
  require("../modules/help/help.service").warm();
  startWorkers();
  // Monitoring: the Worker check on Status reads this beat.
  require("../shared/observability/process-beat").start("worker");
  await scheduleRecurring();
  logger.info({ env: config.NODE_ENV, queues: PROCESSORS.map((p) => p.name) }, "praxis-ls worker ready");

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

if (require.main === module) {
  main().catch((err) => {
    logger.error({ err }, "worker failed to start");
    process.exit(1);
  });
}

module.exports = { PROCESSORS, startWorkers, main, shutdown, SHUTDOWN_WAIT_MS };
