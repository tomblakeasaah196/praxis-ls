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
    expect(staff.sql.some((q) => /mi\.label_en END AS milestone_label_en/.test(q))).toBe(true);
    const portal = fakeClient([]);
    await repo.listForClient(portal, "c1");
    expect(portal.sql.some((q) => /mi\.label_en AS milestone_label_en/.test(q))).toBe(true);
  });

  it("Milestones attribution: each slow stage carries label_en without splitting the stage", async () => {
    // The Delay Attribution table on /operations/milestones showed the French name
    // to English readers: the API sent only `label`. `label_en` is an AGGREGATE, not
    // a GROUP BY column, because a stage whose English name is blank on some files
    // and filled on others would otherwise become two lines for the same stage.
    const repo = require("../../src/modules/operations/milestone/milestone.repo");
    const c = fakeClient([]);
    await repo.attributionByStage(c, {});
    const stmt = c.sql.find((q) => /FROM milestone_instance mi/.test(q));
    expect(stmt).toMatch(/MAX\(mi\.label_en\) AS label_en/);
    const groupBy = stmt.slice(stmt.indexOf("GROUP BY"), stmt.indexOf("ORDER BY"));
    expect(groupBy).toMatch(/mi\.code, mi\.label,/);
    expect(groupBy).not.toMatch(/label_en/);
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

describe("English stage names in the data (OUT-3)", () => {
  const ROOT = path.join(__dirname, "../..");
  const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

  it("the TEST sample files carry each stage's English name, the one their chain's template gives", () => {
    // The pictures of the Getting Started chapter are taken on this data, and
    // the seed's chains were French only, so the Control Tower still read
    // "Escorte douanière" after the reads were fixed.
    const seed = read("scripts/tenant/seed-sandbox.sql");
    const templates = new Map(); // "<template var>|<code>" -> English
    for (const m of seed.matchAll(/\((v_mt\w*),\d+,'([A-Z0-9_]+)','[^']+','([^']+)',\d+\)/g)) {
      templates.set(`${m[1]}|${m[2]}`, m[3]);
    }
    const chainOf = { v_do1: "v_mt", v_do2: "v_mt", v_do5: "v_mt", v_do3: "v_mt_transit", v_do4: "v_mt_air" };

    const start = seed.indexOf("INSERT INTO milestone_instance (");
    const head = seed.slice(start, seed.indexOf("VALUES", start));
    expect(head).toMatch(/\blabel,label_en,/);
    const rows = [...seed.slice(start, seed.indexOf(";", start)).matchAll(/\((v_do\d),\d,'([A-Z0-9_]+)','([^']+)','([^']+)',/g)];
    expect(rows).toHaveLength(25);
    for (const [, dossier, code, , english] of rows) {
      expect(english).toBe(templates.get(`${chainOf[dossier]}|${code}`));
    }
  });

  it("a migration fills the blanks on files that already exist, from the file's own chain, and can be undone", () => {
    const dir = path.join(ROOT, "migrations/tenant");
    const file = fs.readdirSync(dir).find((f) => /_milestone_label_en_backfill\.sql$/.test(f));
    expect(file).toBeTruthy();
    const sql = fs.readFileSync(path.join(dir, file), "utf8");
    const body = sql.slice(0, sql.indexOf("-- DOWN"));
    // Only blanks: a name someone wrote is never overwritten.
    const updates = body.match(/UPDATE milestone_instance[\s\S]*?RETURNING/g) || [];
    expect(updates).toHaveLength(3);
    for (const u of updates) expect(u).toMatch(/mi\.label_en IS NULL/);
    // The file's own chain first, through its service type, not the code alone
    // (ARRIVAL is a port, an airport or a destination depending on the chain).
    expect(body).toMatch(/t\.service_type_id = d\.service_type_id/);
    // The fallback needs the French name too, and one agreed English name.
    expect(body).toMatch(/mi\.label = agreed\.label_fr/);
    expect(body).toMatch(/HAVING count\(DISTINCT label_en\) = 1/);
    // The TEST sample chains are not the shipped chain, so on a tenant seeded
    // after 0680 their stages match no template stage: the third pass carries
    // the seed's own names, and must say exactly what the seed says.
    const sample = new Set(
      [...body.matchAll(/\('([A-Z0-9_]+)',\s*'([^']+)',\s*'([^']+)'\)/g)].map((m) => m.slice(1).join("|")),
    );
    const seed = read("scripts/tenant/seed-sandbox.sql");
    const start = seed.indexOf("INSERT INTO milestone_instance (");
    const seeded = new Set(
      [...seed.slice(start, seed.indexOf(";", start)).matchAll(/\(v_do\d,\d,'([A-Z0-9_]+)','([^']+)','([^']+)',/g)].map((m) => m.slice(1).join("|")),
    );
    expect([...sample].sort()).toEqual([...seeded].sort());
    expect(updates[2]).toMatch(/mi\.label = sample\.label_fr/);
    // Reversible: the DOWN clears exactly the rows it recorded.
    expect(sql).toMatch(/-- DOWN[\s\S]*milestone_label_en_backfill_15020/);
  });
});
