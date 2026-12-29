/**
 * Central registration of orchestration handlers (Plan A). Requiring this module
 * registers every handler with the registry; the dispatcher requires it at load.
 * Mirrors the `*.ai.js` manifest convention. The event vocabulary was audited
 * against every module's *.events.js (see doc/SYSTEM_CONNECTIVITY_AND_ORCHESTRATION.md).
 */
"use strict";

const { register } = require("../registry");
const invalidateSignaturesOnEntity = require("./entity-updated-invalidate-signatures");

const dossierMilestones = require("./dossier-created-instantiate-milestones");
const advanceMilestone = require("./advance-milestone-on-op-event");

// ── Sales → Operations ──
register(require("./quotation-accepted-win-request"));          // quotation.accepted → request won, client made, file opened
register(require("./quotation-accepted-client-confirmation"));  // quotation.accepted → the client gets the signed copy and next steps (E2E-16)
register(require("./quote-request-created-website-ack"));       // quote_request.created → the website visitor gets their reference (E2E-16)
register(dossierMilestones);                                    // dossier.created → stamp milestone template
register({ eventKey: "dossier.updated", handlerKey: "dossier.updated:instantiate-milestones", feature: null, run: dossierMilestones.run }); // late service_type

// ── Operations → Finance (money flow) ──
// 12766 — `costing.approved → draft final invoice` is GONE, both the async
// backstop that lived here and the synchronous call in costing.service.
// A costing is a BUDGET raised by an operations officer; the final invoice is
// raised by a finance officer from the accepted quotation, which is where its
// prices come from (`final_invoice.assertPricedSource`). A document that
// silently creates another department's document is a control weakness, and
// the invoice it opened was an empty shell nobody had asked for.
register(require("./supplier-invoice-posted-cost-entry"));      // supplier_invoice.posted → one dossier cost_entry per line (links existing GL entry)
register(require("./supplier-invoice-reversed-cost-entry"));    // supplier_invoice.reversed → those costs taken back
register(require("./supplier-invoice-posted-payment-request"));   // supplier_invoice.posted → its payment request, waiting for approval (BIL-09)
register(require("./supplier-invoice-reversed-payment-request")); // supplier_invoice.reversed → what it had asked for and not paid is withdrawn
register(require("./fuel-log-created-dossier-cost"));            // fuel_log.created → dossier cost (recordCost, settings-gated)

// ── Operations lifecycle ──
register({ eventKey: "transit_order.created", handlerKey: "transit_order.created:advance-milestone", feature: null, run: advanceMilestone.run });
// The declaration being LODGED is what T1_LODGED actually means (10693 re-points
// the seeded stage onto it); `created` above only ever meant a draft existed.
register({ eventKey: "transit_order.lodged", handlerKey: "transit_order.lodged:advance-milestone", feature: null, run: advanceMilestone.run });
register({ eventKey: "delivery_note.created", handlerKey: "delivery_note.created:advance-milestone", feature: null, run: advanceMilestone.run });
// The client declining to sign a paper online: whoever sent it is told, with the reason.
register(require("./signature-declined-tell-sender"));
register(require("./transit-order-signed-tell-sender"));
register(require("./delivery-note-signed-tell-sender"));
// The goods going out start the delivery, and the client signing for the last of
// them completes it (15755 re-points the seeded stages); `created` is a draft.
register({ eventKey: "delivery_note.issued", handlerKey: "delivery_note.issued:advance-milestone", feature: null, run: advanceMilestone.run });
register({ eventKey: "delivery_note.delivered", handlerKey: "delivery_note.delivered:advance-milestone", feature: null, run: advanceMilestone.run });
// The invoice being POSTED completes the final-invoice stage, so the tail of
// every file closes itself instead of waiting for a manual tick. Not
// `invoice.issued`: that one opens its approval (INV-02).
register({ eventKey: "invoice.posted", handlerKey: "invoice.posted:advance-milestone", feature: null, run: advanceMilestone.run });
register(require("./milestone-completed-signal"));              // milestone.advanced → dossier.milestones_completed (all done)

// ── Own direct costs → dossier margin (analytical; no GL double-post) ──
register(require("./fleet-dispatch-returned-driver-labour")); // fleet_dispatch RETURNED → driver-time to 661 dossier-tagged (PRD §6.7/§1093)
register(require("./work-order-done-dossier-cost"));          // work_order DONE → dossier maintenance cost
register(require("./outbound-dispatched-handling-cost"));     // outbound DISPATCHED → dossier handling cost (opt-in via wms.handling_rate)

// ── Finance lifecycle ──
const collected = require("./receipt-posted-collected-signal");
register(collected);                                           // receipt.posted → dossier.fully_collected (all billed invoices settled)
register({ eventKey: "receipt.allocated", handlerKey: "receipt.allocated:collected-signal", feature: null, run: collected.run });

// ── Mail signatures (PR-2) ──
register(require("./employee-updated-invalidate-signature"));
register(invalidateSignaturesOnEntity);
register({
  eventKey: "entity.letterhead_updated",
  handlerKey: "entity.letterhead_updated:invalidate-signatures",
  feature: null,
  run: invalidateSignaturesOnEntity.run,
});

// ── Mail access follows the account (PR-0 P1/P3) ──
// Suspending or locking a user archives their personal mailbox and revokes
// every shared-mailbox grant they hold. `offboardUser` existed and had no
// caller, so those grants outlived the account.
register(require("./user-deactivated-offboard-mail"));
// …and their devices stop receiving pushes (calls audit C6): a suspended
// employee's phone no longer rings for calls or shows chat notifications.
register(require("./user-deactivated-drop-push"));

// ── Mail dossier drawer (PR-3 §7.5) ──
// The four events the guide names as making a cached drawer wrong. Registered
// from one list so the cache module and the handlers cannot drift: add an event
// to `context-cache.INVALIDATING_EVENTS` and it is wired here.
for (const handler of require("./invalidate-mail-context").handlers) register(handler);

// ── Resolved decisions — intentionally NOT auto-wired (not pending) ──
//  Payroll run → its payment request is raised by the validation itself, in the same
//    transaction (payroll.service, BIL-09), so the run's page shows it at once.
//  Payroll run → GL-only (company-wide 661/664). Dossier labour is DRIVER TIME,
//    attributed per-job from fleet_dispatch above (PRD §6.7/§1093) — a blanket
//    split off the payroll run would be an accounting fiction.
//  Commercial documents are deliberate human steps, so they stay operator-driven:
//   • quotation.accepted → invoice  — opt-in `accept({convert})`; the invoice stays a finance
//       step. (quotation.accepted → request WON + file opened IS wired, above.)
//   • purchase_request.approved → PO — the buyer selects supplier/terms when raising the PO.

module.exports = {};
