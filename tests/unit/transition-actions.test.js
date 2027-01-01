"use strict";

/**
 * ONE MAP FOR THE ROUTE AND THE SCREEN.
 *
 * A status route asks for a different grant per target state. The screen draws
 * one button per target state. If each kept its own list, the day they drift is
 * the day a clerk is shown Approve again, or an approver loses a button the
 * server would have accepted, and nothing fails.
 *
 * So the maps live in @praxis/shared and this pins the two properties that
 * matter: the routes MOUNT the shared object (not a copy of it), and the
 * fallback for an unlisted state is the strict end on both sides.
 */

const fs = require("fs");
const path = require("path");
const { transitionActions } = require("@praxis/shared");
const rbac = require("../../src/middleware/rbac");

const ROOT = path.resolve(__dirname, "../..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

/** Every map the package exports: whatever is a frozen object of strings. */
const MAPS = Object.keys(transitionActions).filter(
  (k) => transitionActions[k] && typeof transitionActions[k] === "object",
);

describe("transitionActions", () => {
  it("names only actions rbac.js knows", () => {
    for (const name of MAPS)
      for (const action of Object.values(transitionActions[name]))
        expect(Object.keys(rbac.ACTION_COLUMN)).toContain(action);
  });

  it("falls back to `approve`, the strict end, for a state it does not list", () => {
    expect(transitionActions.FALLBACK).toBe("approve");
    for (const name of MAPS)
      expect(transitionActions.actionFor(transitionActions[name], "A_STATE_ADDED_LATER")).toBe("approve");
    expect(transitionActions.actionFor(transitionActions.payrollStatus, undefined)).toBe("approve");
  });

  it("is not fooled by a key every object has", () => {
    // `map["constructor"]` is a function, and a truthy one. A lookup that took
    // it for an action would hand requirePermission something it rejects.
    expect(transitionActions.actionFor(transitionActions.payrollStatus, "constructor")).toBe("approve");
    expect(transitionActions.actionFor(transitionActions.payrollStatus, "toString")).toBe("approve");
  });

  it("cannot be edited by whoever imports it", () => {
    for (const name of MAPS) expect(Object.isFrozen(transitionActions[name])).toBe(true);
  });

  it("keeps the separation of duties each route was written with", () => {
    const a = transitionActions;
    // Payroll: computing and submitting is the clerk's work; deciding is not.
    expect(a.actionFor(a.payrollStatus, "SUBMITTED")).toBe("edit");
    expect(a.actionFor(a.payrollStatus, "APPROVED")).toBe("approve");
    expect(a.actionFor(a.payrollStatus, "DISBURSED")).toBe("approve");
    // Purchase orders: approving one, or refusing it back to DRAFT, is the decision.
    expect(a.actionFor(a.purchaseOrderTransition, "DRAFT")).toBe("approve");
    expect(a.actionFor(a.purchaseOrderTransition, "ISSUED_LOCKED")).toBe("edit");
    expect(a.actionFor(a.purchaseOrderTransition, "APPROVED_LOCKED")).toBe("approve");
    expect(a.actionFor(a.purchaseOrderUnlock, "REQUEST_UNLOCK")).toBe("edit");
    expect(a.actionFor(a.purchaseOrderUnlock, "UNLOCK")).toBe("approve");
    // Work orders: advancing is edit, ending the record is approve.
    expect(a.actionFor(a.workOrderStatus, "IN_PROGRESS")).toBe("edit");
    expect(a.actionFor(a.workOrderStatus, "DONE")).toBe("approve");
  });
});

describe("the routes mount the shared map, not a copy", () => {
  /** Every routes file that gates a lifecycle by target state. */
  function routeFiles(dir, out = []) {
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      if (fs.statSync(full).isDirectory()) routeFiles(full, out);
      else if (/\.routes\.js$/.test(name)) {
        const src = fs.readFileSync(full, "utf8");
        if (/requireTransitionPermission\(|requireLifecyclePermissionOnPatch\(/.test(src))
          out.push([path.relative(ROOT, full).split(path.sep).join("/"), src]);
      }
    }
    return out;
  }
  const FILES = routeFiles(path.join(ROOT, "src/modules"));

  it("finds the lifecycle routes it is meant to be reading", () => {
    // A walk that silently found nothing would pass every assertion below.
    // 19 since the proposal routes went (Sales lean revamp PR 6).
    expect(FILES.length).toBeGreaterThanOrEqual(19);
  });

  it.each(FILES)("%s", (_file, src) => {
    expect(src).toMatch(/transitionActions\.\w+/);
    // A literal `{ SUBMITTED: "edit", … }` in a routes file is the second list
    // this exists to prevent: the screen would be reading a different one.
    expect(src).not.toMatch(/_ACTION\s*=\s*\{/);
  });

  it("every map a routes file mounts is one the package exports", () => {
    for (const [, src] of FILES)
      for (const m of src.matchAll(/transitionActions\.(\w+)/g)) expect(MAPS).toContain(m[1]);
  });

  it("a lifecycle with its own route per step agrees with its map", () => {
    // Transit orders and delivery notes have POST /:id/issue, /sign, /lodge,
    // /deliver and /cancel beside the generic /transition. The screens gate
    // those buttons with the MAP, so the map and the dedicated routes must ask
    // for the same grant or a button is offered that its route refuses.
    const pairs = [
      ["src/modules/operations/transit_order/transit_order.routes.js", "transitOrderTransition",
        { issue: "ISSUED", sign: "SIGNED", lodge: "LODGED", cancel: "CANCELLED" }],
      ["src/modules/operations/delivery_note/delivery_note.routes.js", "deliveryNoteTransition",
        { issue: "ISSUED", deliver: "DELIVERED", cancel: "CANCELLED" }],
    ];
    for (const [file, map, steps] of pairs) {
      const src = read(file);
      for (const [step, target] of Object.entries(steps)) {
        const m = src.match(new RegExp(`"/:id/${step}",\\s*requirePermission\\(\\w+,\\s*"(\\w+)"\\)`));
        expect([file, step, m && m[1]]).toEqual([file, step, transitionActions[map][target]]);
      }
    }
  });

  it("the screens read the same maps", () => {
    const SCREENS = {
      "client/src/features/hr/payroll-run-actions.tsx": "payrollStatus",
      // An order's page and the sentence on it both ask this hook.
      "client/src/features/procurement/use-order-moves.ts": "purchaseOrderTransition",
      "client/src/features/procurement/use-request-moves.ts": "purchaseRequestTransition",
      "client/src/features/fleet/work-order-360.tsx": "workOrderStatus",
      "client/src/features/fleet/incidents.tsx": "incidentStatus",
      "client/src/features/fleet/dispatch-360.tsx": "dispatchStatus",
      "client/src/features/wms/equipment.tsx": "equipmentStatus",
      "client/src/features/wms/outbound-360.tsx": "outboundStatus",
      "client/src/features/hr/contract-page.tsx": "contractStatus",
      "client/src/features/hr/vacancy.tsx": "vacancyStatus",
      "client/src/features/hr/training-session-page.tsx": "trainingStatus",
      // The list and the file's own page both move a file through this hook.
      "client/src/features/operations/use-file-moves.tsx": "operationsFileTransition",
      "client/src/features/costing/cash-request-actions.tsx": "cashRequestTransition",
      "client/src/features/costing/cash-request-360.tsx": "cashRequestTransition",
      "client/src/features/costing/costing-actions.tsx": "costingTransition",
      "client/src/features/costing/use-costing-approval.ts": "costingTransition",
      "client/src/features/operations/transit-order-actions.tsx": "transitOrderTransition",
      "client/src/features/operations/delivery-note-actions.tsx": "deliveryNoteTransition",
      "client/src/features/commercial/quotation-actions.tsx": "quotationTransition",
      "client/src/features/sales/enquiry-actions.tsx": "inboundIntakeTransition",
    };
    for (const [file, map] of Object.entries(SCREENS))
      expect(read(file)).toContain(`transitionActions.${map}`);
  });
});
