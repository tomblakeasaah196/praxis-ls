"use strict";
/**
 * Every read of a file's current stage carries its English name too (live QA
 * 08/12/2026, OUT-3).
 *
 * `milestone_instance.label` is the chain's French name and `label_en` its
 * English one. The Files list and the file 360 were fixed with the My Workspace
 * QA; four more reads still sent only the French: the Control Tower's shipment
 * rows, a client's 360 Operations tab, a service type's recent files, and the
 * Q-Tickets queue (staff and portal). The screens pick the reader's language;
 * these pin that the server gives them both.
 */
const fs = require("fs");
const path = require("path");

/** A fake pg client that records every statement and answers with `rows`. */
const fakeClient = (rows = []) => {
  const sql = [];
  return {
    sql,
    query: async (text) => {
      sql.push(String(text));
      return { rows, rowCount: rows.length };
    },
  };
};

describe("English stage names (OUT-3)", () => {
  it("Control Tower: each shipment carries current_milestone_en", async () => {
    const repo = require("../../src/modules/dashboard/dashboard/dashboard.repo");
    const c = fakeClient([
      {
        dossier_id: "d1",
        ref: "SL-1",
        status: "IN_PROGRESS",
        milestone_total: 4,
        milestone_done: 1,
        current_milestone: "Déclaration en douane déposée",
        current_milestone_en: "Customs declaration filed",
      },
    ]);
    const out = await repo.controlTower(c, {});
    const shipments = out.live_shipments;
    const s = (Array.isArray(shipments) ? shipments : [])[0];
    expect(c.sql.some((q) => /mi\.label_en\b[\s\S]*AS current_milestone_en/.test(q))).toBe(true);
    expect(s).toBeTruthy();
    expect(s.current_milestone_en).toBe("Customs declaration filed");
    expect(s.current_milestone).toBe("Déclaration en douane déposée");
  });

  it("Service type: recent files carry current_milestone_en", async () => {
    const repo = require("../../src/modules/operations/service_type/service_type.repo");
    const c = fakeClient([]);
    await repo.dossiersFor(c, "st-1");
    expect(c.sql.some((q) => /mi\.label_en\b[\s\S]*AS current_milestone_en/.test(q))).toBe(true);
  });

  it("Q-Tickets: the queue and the portal carry milestone_label_en", async () => {
    const repo = require("../../src/modules/operations/q_ticket/q_ticket.repo");
    const staff = fakeClient([]);
    await repo.list(staff, {});
    expect(staff.sql.some((q) => /mi\.label_en AS milestone_label_en/.test(q))).toBe(true);
    const portal = fakeClient([]);
    await repo.listForClient(portal, "c1");
    expect(portal.sql.some((q) => /mi\.label_en AS milestone_label_en/.test(q))).toBe(true);
  });

  it("Client 360: the Operations tab's files carry current_milestone_en", () => {
    // clientDossier runs a dozen reads through other services; the one that
    // matters here is its dossiers statement, so it is read from the source.
    const src = fs.readFileSync(
      path.join(__dirname, "../../src/modules/master/party-360.service.js"),
      "utf8",
    );
    const start = src.indexOf("const dossiers = (await c.query(");
    expect(start).toBeGreaterThan(-1);
    const stmt = src.slice(start, src.indexOf("[partyId]", start));
    expect(stmt).toMatch(/mi\.label_en\b[\s\S]*AS current_milestone_en/);
  });
});
