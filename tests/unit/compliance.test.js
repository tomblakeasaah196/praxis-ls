"use strict";
const rules = require("../../src/modules/vault/compliance_flag/compliance_flag.rules");
const service = require("../../src/modules/vault/compliance_flag/compliance_flag.service");

describe("Compliance Checker rules (MOD-65)", () => {
  test("catalogue + severities", () => {
    expect(rules.ruleKeys()).toEqual(
      expect.arrayContaining([
        "cost_entry.missing_proof",
        "procurement.unmatched",
        "regie.aged_unjustified",
        "disbursement.tax_violation",
      ]),
    );
    expect(rules.severityOf("disbursement.tax_violation")).toBe("RED");
    expect(rules.severityOf("cost_entry.missing_proof")).toBe("WARN");
  });
  test("summarize by severity", () => {
    const s = rules.summarize([
      { severity: "RED" },
      { severity: "WARN" },
      { severity: "RED" },
    ]);
    expect(s).toMatchObject({ total: 3, red: 2, warn: 1, clean: false });
    expect(rules.summarize([]).clean).toBe(true);
  });
});

describe("Compliance Checker listing", () => {
  test("server paging keeps the selected severity and includes resolved rows when requested", async () => {
    const client = {
      query: async (sql, params) => {
        expect(sql).toContain("severity = $3");
        expect(sql).not.toContain("resolved_at IS NULL");
        expect(params).toEqual([25, 25, "RED"]);
        return { rows: [{ flag_id: "f1", severity: "RED", _total: "26" }] };
      },
    };

    await expect(
      service.listPaged(client, {
        severity: "RED",
        include_resolved: "true",
        limit: "25",
        offset: "25",
      }),
    ).resolves.toEqual({
      rows: [{ flag_id: "f1", severity: "RED" }],
      total: 26,
    });
  });
});

describe("Compliance Checker run (MOD-65)", () => {
  test("raises a RED flag for a débours-with-tax violation", async () => {
    const client = {
      query: async (sql, params = []) => {
        if (/FROM journal_line jl [^]*jl\.is_disbursement = true/.test(sql))
          return { rows: [{ line_id: "l1", entry_no: "OD-2026-0007" }] };
        if (/INTO compliance_flag/.test(sql))
          return {
            rows: [
              {
                flag_id: "f1",
                rule_key: params[0],
                entity_ref: params[1],
                severity: params[2],
                message: params[3],
              },
            ],
          };
        if (/FROM event_type/.test(sql))
          return { rows: [{ is_security_critical: false }] };
        return { rows: [] }; // BEGIN/COMMIT/DELETE/other scans/event_log/audit
      },
    };
    const out = await service.run(client, {
      rules: ["disbursement.tax_violation"],
    });
    expect(out.summary.red).toBe(1);
    expect(out.flags[0].severity).toBe("RED");
    expect(out.flags[0].entity_ref).toBe("journal_line:l1");
    // Its email lists the flags with nothing else around them: each names its record.
    expect(out.flags[0].message).toBe("Journal entry OD-2026-0007 puts VAT on a disbursement.");
  });

  test("clean run when no offenders", async () => {
    const client = {
      query: async (sql) =>
        /FROM event_type/.test(sql)
          ? { rows: [{ is_security_critical: false }] }
          : { rows: [] },
    };
    const out = await service.run(client, {
      rules: ["regie.aged_unjustified"],
    });
    expect(out.summary.clean).toBe(true);
    expect(out.flags).toHaveLength(0);
  });
});
