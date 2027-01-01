/**
 * The two decisions `ribbon-model.ts` makes that nothing else can check.
 *
 * 1. WHICH FAMILY AN AREA LANDS IN. Several areas straddle verbs at the module
 *    level, so the placement is a vote — and a vote has a tie-break, an
 *    aggregation unit, and a failure mode. Getting it wrong does not throw; it
 *    files the Vault under Monitor and nobody notices until a user cannot find
 *    their documents.
 *
 * 2. THAT EVERY AREA HAS ITS OWN GLYPH. The icon rail is icons ONLY, with the
 *    label behind a hover. Two areas drawn the same are two rail entries a user
 *    cannot tell apart without pointing at each in turn — and the first version
 *    of this shipped Control Tower and My workspace both on `TowerIcon`, with
 *    God mode, AI Control and Settings all on `SettingsIcon`. Four of those five
 *    are in the rail's default reach. It is invisible to every other test in the
 *    suite, because an icon has no accessible name of its own.
 */
import { describe, it, expect } from "vitest";
import { AREAS } from "./areas";
import { buildRibbon, iconForArea, locate } from "./ribbon-model";
import { AI_MODULE, withSwitchedOff, type NavAccess } from "@/lib/nav-access";
import { canOpenRoute } from "@/lib/route-access";

function grant(byGroup: Record<string, string[]>): NavAccess {
  return {
    modules: Object.values(byGroup).flat().sort(),
    groups: Object.keys(byGroup),
    byGroup,
    isCeo: false,
    version: "test",
  };
}

const ALL = grant({
  // Smart Comms is one switch per tab since 08/12/2026 (Chat, Calls, Email
  // Setup, Mail, Client Inbox); MOD-64 is the Vault's and sits in configure.
  monitor: ["MOD-00A", "MOD-64T", "MOD-64V", "MOD-64S", "MOD-64C", "MOD-72", "MOD-74", "MOD-78"],
  engage: [
    "MOD-20",
    "MOD-21",
    "MOD-22",
    "MOD-23",
    "MOD-24",
    "MOD-26",
    "MOD-27",
    "MOD-28",
    "MOD-60",
    "MOD-62",
  ],
  fulfill: [
    "MOD-29",
    "MOD-30",
    "MOD-31",
    "MOD-32",
    "MOD-33",
    "MOD-34",
    "MOD-35",
    "MOD-36",
    "MOD-37",
    "MOD-38",
    "MOD-39",
    "MOD-40",
    "MOD-41",
    "MOD-42",
    "MOD-43",
    "MOD-44",
    "MOD-45",
    "MOD-46",
    "MOD-47",
    // Costing's group since platform 0147.
    "MOD-48",
    "MOD-76",
  ],
  // Platform 0148 (17/12/2026): MOD-61 (Payables, and Goods Received) joins
  // Transact; MOD-82 and MOD-83 are Treasury's Transfers and Reconciliation.
  transact: [
    "MOD-49",
    "MOD-50",
    "MOD-51",
    "MOD-52",
    "MOD-53",
    "MOD-54",
    "MOD-55",
    "MOD-56",
    "MOD-57",
    "MOD-58",
    "MOD-59",
    "MOD-61",
    "MOD-77",
    "MOD-82",
    "MOD-83",
  ],
  empower: [
    "MOD-02",
    "MOD-11",
    "MOD-12",
    "MOD-13",
    "MOD-14",
    "MOD-15",
    "MOD-16",
    "MOD-17",
    "MOD-18",
    "MOD-19",
    "MOD-71",
  ],
  configure: [
    "MOD-64",
    "MOD-01",
    "MOD-03",
    "MOD-04",
    "MOD-05",
    "MOD-06",
    "MOD-07",
    "MOD-08",
    "MOD-09",
    "MOD-10",
    "MOD-63",
    "MOD-65",
    "MOD-66",
    "MOD-67",
    "MOD-68",
    "MOD-70",
    "MOD-75",
  ],
});

/** verb → the area keys under it, for a user who can see everything. */
function placement() {
  const out: Record<string, string[]> = {};
  for (const f of buildRibbon(ALL)) out[f.key] = f.areas.map((a) => a.area.key);
  return out;
}

describe("Praxis AI is a role permission (MOD-78, 3 Dec 2026)", () => {
  const monitorAreas = (byGroup: Record<string, string[]>) =>
    (buildRibbon(grant(byGroup)).find((f) => f.key === "monitor")?.areas ?? []).map(
      (a) => a.area.key,
    );

  it("is not offered to a role without the Praxis AI line", () => {
    expect(monitorAreas({ monitor: ["MOD-00A", "MOD-64T", "MOD-74"] })).not.toContain("ai");
  });

  it("is offered, under Monitor, to a role that holds it", () => {
    expect(monitorAreas({ monitor: ["MOD-00A", "MOD-78"] })).toContain("ai");
  });

  // Owner, 09/12/2026: with the company's assistant off, Praxis AI was still in
  // the Monitor row and pressing it went silently to Control Tower.
  it("is not offered to anyone when the company has the assistant off", () => {
    const off = withSwitchedOff(grant({ monitor: ["MOD-00A", "MOD-78"] }), [AI_MODULE]);
    expect((buildRibbon(off).find((f) => f.key === "monitor")?.areas ?? []).map((a) => a.area.key)).not.toContain("ai");
    expect(canOpenRoute(off, "/ai")).toBe(false);
    // Not even the CEO, whose bypass opens every role-gated page.
    expect(canOpenRoute(withSwitchedOff({ ...grant({}), isCeo: true }, [AI_MODULE]), "/ai")).toBe(false);
    // Everything else stays as it was.
    expect(canOpenRoute(off, "/workspace/tasks")).toBe(true);
  });
});

describe("an area lands under exactly one verb", () => {
  it("puts every area somewhere, and only once", () => {
    const placed = Object.values(placement()).flat();
    expect(new Set(placed).size).toBe(placed.length);
    // Every area in the map is reachable for a user who can see everything.
    expect(new Set(placed)).toEqual(new Set(AREAS.map((a) => a.key)));
  });

  it("files each area where a person would look for it", () => {
    expect(placement()).toEqual({
      // `ai` is the assistant's workspace, gated on MOD-78 (Praxis AI), which
      // sits in the monitor group, so it files under Monitor. Its admin
      // counterpart, Control's AI tab (MOD-70), stays in `configure`. The split
      // is deliberate: use the assistant here, set its budget there. The Help
      // Center is ungated and names its family (SET-11, 10/12/2026).
      monitor: ["tower", "workspace", "ai", "comms", "support", "help"],
      // Procurement keeps Engage two to one (MOD-60, MOD-62 against MOD-61,
      // which Goods Received shares with Payables).
      engage: ["sales", "procurement"],
      // ENG-03 (16/12/2026): Costing is Operations' work, so it sits in Fulfil,
      // right after Operations in the map.
      fulfill: ["operations", "costing", "wms", "fleet"],
      // TRX-20 (17/12/2026): Finance is four areas, in the order of the
      // Transact restructure guide §3.1.
      transact: ["billing", "payments", "accounting", "treasury"],
      empower: ["hr"],
      // The Configure round (CFG-07, 10/12/2026): Master Data, Library,
      // Control, Settings.
      configure: ["master", "library", "control", "settings"],
    });
  });

  /**
   * THE CASE THAT DECIDED THE AGGREGATION UNIT. The Vault's overview, documents
   * and signatures are all gated on MOD-64 — one module, three screens — which
   * the catalogue filed under `monitor` as Smart Comms until 08/12/2026 (it is
   * `configure` now, and the rule still has to hold). Verification, compliance
   * flags and reports are MOD-66/65/63, all `configure`. Counting SCREENS makes
   * that 3–3 and the tie hands the whole Vault to Monitor. Counting MODULES
   * makes it 1–3 and the Vault stays where a document vault belongs.
   */
  it("counts modules rather than screens, so one module cannot outvote three", () => {
    // The Vault this case was written for is now Library (MOD-64 alone) and
    // Control (flags, approvals, users, roles, audit, AI). Both stay where an
    // administrator looks for them.
    expect(placement().configure).toEqual(expect.arrayContaining(["library", "control"]));
    expect(placement().monitor).not.toContain("library");
    expect(placement().monitor).not.toContain("control");
  });

  /** Accounting keeps its Tax Center (MOD-07) and its Chart of Accounts
   *  (MOD-06) even though both are `configure` modules: an area shows
   *  everything you can read once it is placed, or a hub would open missing two
   *  of its tabs. It is placed three (MOD-55, 56, 59) to two. Treasury keeps its
   *  Accounts board (MOD-09, configure) the same way. */
  it("keeps a section whose own module sits under a different verb", () => {
    const transact = buildRibbon(ALL).find((f) => f.key === "transact")!;
    const sections = (key: string) =>
      transact.areas.find((a) => a.area.key === key)!.sections.map((s) => s.key);
    expect(sections("accounting")).toEqual(["journals", "chart-of-accounts", "statements", "tax", "assets"]);
    expect(sections("treasury")).toEqual(["accounts", "transfers", "reconciliation", "financing"]);
  });

  /** The vote, area by area (§3.2): a role that only reconciles bank accounts
   *  (MOD-09) and one that only pays suppliers (MOD-61) both find their screen
   *  under Transact once they also hold any other money module. */
  it("files Payables under Transact and leaves Procurement in Engage", () => {
    const where = (byGroup: Record<string, string[]>, area: string) =>
      buildRibbon(grant(byGroup)).find((f) => f.areas.some((a) => a.area.key === area))?.key;
    expect(where({ transact: ["MOD-61"] }, "payments")).toBe("transact");
    expect(where({ engage: ["MOD-60", "MOD-62"], transact: ["MOD-61"] }, "procurement")).toBe("engage");
    expect(where({ transact: ["MOD-49"] }, "payments")).toBe("transact");
    expect(where({ fulfill: ["MOD-46", "MOD-76"] }, "costing")).toBe("fulfill");
  });

  /**
   * A ROLE THAT SEES ONE SETTINGS TAB still finds Settings & Admin under
   * Configure. Its tabs sit under three verbs, and a Finance role whose only
   * Settings tab is Calls (MOD-64V) voted it 1-0 into Monitor, where the
   * filming of gs-find-your-way caught it (10/12/2026). A person with no
   * Configure at all keeps the vote's answer rather than losing the area.
   */
  it("puts an area that names its family there whenever the person has it", () => {
    const where = (byGroup: Record<string, string[]>) =>
      buildRibbon(grant(byGroup)).find((f) => f.areas.some((a) => a.area.key === "settings"))?.key;
    expect(where({ monitor: ["MOD-64V"], configure: ["MOD-03"] })).toBe("configure");
    expect(where({ monitor: ["MOD-64V"] })).toBe("monitor");
  });

  it("drops a family whose modules resolve to no screen in this client", () => {
    const out = buildRibbon(
      grant({ fulfill: ["MOD-29"], empower: ["MOD-999"] }),
    );
    expect(out.map((f) => f.key)).toEqual(["fulfill"]);
  });

  /**
   * EVERYONE READS REFERENCE (owner, 29/12/2026), and most people hold no Library
   * module. They find Library with that one tab, opening on it, under Configure
   * or, without any Configure, under the first verb they have.
   */
  it("gives Library to somebody with no Library module, with Learning alone", () => {
    const library = (byGroup: Record<string, string[]>) => {
      const family = buildRibbon(grant(byGroup)).find((f) => f.areas.some((a) => a.area.key === "library"))!;
      const { area, sections } = family.areas.find((a) => a.area.key === "library")!;
      return { family: family.key, to: area.to, sections: sections.map((x) => x.key) };
    };
    expect(library({ configure: ["MOD-01"] })).toEqual({ family: "configure", to: "/library/learning", sections: ["learning"] });
    expect(library({ fulfill: ["MOD-29"] })).toEqual({ family: "fulfill", to: "/library/learning", sections: ["learning"] });
    expect(library({ configure: ["MOD-64"] })).toMatchObject({ to: "/library/documents" });
  });

  /** APP-52: an approver finds Control with Approvals alone, and keeps what else they hold there. */
  it("gives Control to somebody with something to decide, with Approvals in it", () => {
    const control = (byGroup: Record<string, string[]>, decides = true) => {
      const family = buildRibbon({ ...grant(byGroup), decides }).find((f) => f.areas.some((a) => a.area.key === "control"));
      const found = family?.areas.find((a) => a.area.key === "control");
      return found && { family: family!.key, sections: found.sections.map((x) => x.key) };
    };
    expect(control({ transact: ["MOD-49"], configure: ["MOD-03"] })).toEqual({ family: "configure", sections: ["approvals"] });
    expect(control({ transact: ["MOD-49"] })).toEqual({ family: "transact", sections: ["approvals"] });
    expect(control({ configure: ["MOD-65"] })).toEqual({ family: "configure", sections: ["approvals", "compliance-flags"] });
    expect(control({ transact: ["MOD-49"], configure: ["MOD-03"] }, false)).toBeUndefined();
  });

  it("returns nothing for a user with nothing", () => {
    expect(buildRibbon(grant({}))).toEqual([]);
  });
});

describe("every area is drawn differently", () => {
  it("gives no two areas the same glyph", () => {
    const byGlyph = new Map<unknown, string[]>();
    for (const area of AREAS) {
      const icon = iconForArea(area.label);
      byGlyph.set(icon, [...(byGlyph.get(icon) ?? []), area.label]);
    }
    const collisions = [...byGlyph.values()].filter(
      (labels) => labels.length > 1,
    );
    expect(
      collisions,
      `areas sharing one icon: ${JSON.stringify(collisions)}`,
    ).toEqual([]);
  });
});

describe("locate", () => {
  const families = buildRibbon(ALL);

  it("resolves a section to its area and that area's family", () => {
    const hit = locate(families, "/billing/invoices");
    expect(hit.family?.key).toBe("transact");
    expect(hit.area?.area.key).toBe("billing");
    expect(locate(families, "/treasury/accounts").area?.area.key).toBe("treasury");
    expect(locate(families, "/payments/payables").family?.key).toBe("transact");
  });

  it("places an area's base path even when it lands on a section (Library audit X-05)", () => {
    expect(locate(families, "/library").area?.area.key).toBe("library");
    expect(locate(families, "/library").family?.key).toBe("configure");
  });

  it("prefers the longest match, not the first", () => {
    expect(locate(families, "/master/clients").area?.area.key).toBe("master");
  });

  it("matches the Control Tower only on exactly `/`", () => {
    expect(locate(families, "/").area?.area.key).toBe("tower");
    expect(locate(families, "/wms").area?.area.key).toBe("wms");
  });

  it("returns nothing for a screen that is not in the ribbon", () => {
    // My appearance. The ribbon keeps showing the family you last chose rather
    // than snapping back to the first one.
    expect(locate(families, "/my-appearance").family).toBeUndefined();
    expect(locate(families, "/documents/SOMETHING_ELSE/1").family).toBeUndefined();
  });

  it("puts a document's page under the area whose document it is (PAY-45)", () => {
    expect(locate(families, "/documents/PAYSLIP/abc").area?.area.key).toBe("hr");
    expect(locate(families, "/documents/FINAL_INVOICE/abc").area?.area.key).toBe("billing");
    expect(locate(families, "/documents/DELIVERY_NOTE/abc").area?.area.key).toBe("operations");
  });
});
