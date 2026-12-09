"use strict";

/**
 * A notification about a module the reader can no longer open is not shown
 * (owner, 08/12/2026). notification.access.js turns the reader's grants into
 * the (route, allowed) pairs the inbox, its figures and the unread count are
 * cut by. These pin the pairs and, through a JS reading of the same SQL rule,
 * the decision for the rows that matter: Smart Comms after Chat is taken away.
 */

const { gateFor, predicate } = require("../../src/modules/notification/notification.access");

/** The SQL rule, read in JS: the longest registered route the path falls under decides. */
function shown(gate, linkUrl) {
  if (!gate || !linkUrl) return true;
  const path = linkUrl.split("?")[0].split("#")[0].replace(/\/+$/, "");
  let best = null;
  gate.routes.forEach((route, i) => {
    if (path === route || path.startsWith(route + "/")) {
      if (!best || route.length > best.route.length) best = { route, allowed: gate.allowed[i] };
    }
  });
  return best ? best.allowed : true;
}

describe("notifications follow the reader's access", () => {
  const mailOnly = gateFor(["MOD-00A", "MOD-72"]);

  it("hides a chat notification from someone whose Chat was taken away", () => {
    expect(shown(mailOnly, "/comms?channel=8f2c")).toBe(false);
    expect(shown(mailOnly, "/comms/calls/8f2c")).toBe(false);
  });

  it("keeps the ones about a tab they still hold", () => {
    expect(shown(mailOnly, "/comms/mail?thread=1")).toBe(true);
  });

  it("keeps a notification with no link, or to a page that needs no grant", () => {
    expect(shown(mailOnly, null)).toBe(true);
    expect(shown(mailOnly, "/workspace/notifications")).toBe(true);
    expect(shown(mailOnly, "/help")).toBe(true);
  });

  it("keeps Praxis's answer to a ticket: Support & Feedback is everyone's (owner, 09/12/2026)", () => {
    // MOD-74 held by no role: the bell hid "Praxis replied to your ticket" from
    // everyone but the CEO while the shell offered the page to all.
    expect(shown(mailOnly, "/support?ticket=1a02c394")).toBe(true);
  });

  it("hides another area's record the same way", () => {
    expect(shown(mailOnly, "/finance/invoices/42")).toBe(false);
  });

  it("decides by the MOST specific screen, as the shell does", () => {
    // /settings is Settings (MOD-70); /settings/calls is Calls (MOD-64V).
    const callsOnly = gateFor(["MOD-64V"]);
    expect(shown(callsOnly, "/settings/calls")).toBe(true);
    expect(shown(callsOnly, "/settings/numbering")).toBe(false);
  });

  it("hides nothing from someone who holds every module", () => {
    const { routeModel } = require("../../src/modules/help/help-access");
    const every = [...new Set(routeModel().byLength.map((s) => s.module).filter(Boolean))];
    expect(gateFor(every)).toBeNull();
  });

  it("appends its two parameters after the caller's own", () => {
    const params = ["user-1"];
    const sql = predicate(mailOnly, params);
    expect(params).toHaveLength(3);
    expect(sql).toContain("$2::text[]");
    expect(sql).toContain("$3::boolean[]");
    expect(predicate(null, params)).toBeNull();
  });
});
