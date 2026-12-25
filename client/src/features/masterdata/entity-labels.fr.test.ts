/**
 * Every code a corporate entity can carry reads in French.
 *
 * A role, a kind of site or a filing rhythm reaches the screen as a code and is
 * spelled out by `enumLabel` or a label map, so no text in the source says that
 * its French is missing: `check:french` cannot see it. The lists are the shared
 * schemas' own, so a code added there needs its French here at once.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { entityCommon } from "@shared";
import { enumLabel } from "@/lib/format";
import i18n from "@/lib/i18n";
import {
  addressTypeLabel,
  contactTagLabel,
  FRAMEWORKS,
  frameworkLabel,
  lifecycleLabel,
  obligationLabel,
  periodLabel,
  poBoxLine,
  renewalLabel,
  taxKindLabel,
} from "./entity-labels";

const CODES: Record<string, { codes: readonly string[]; say: (code: string) => string; same?: readonly string[] }> = {
  "a person's role": { codes: entityCommon.PERSON_ROLES, say: (c) => enumLabel(c, "role") },
  "a contact's subject": { codes: entityCommon.CONTACT_ROLE_TAGS, say: contactTagLabel },
  "a kind of site": { codes: entityCommon.ESTABLISHMENT_KINDS, say: (c) => enumLabel(c, "site"), same: ["TERMINAL", "SITE"] },
  "a link to the parent": { codes: entityCommon.RELATIONSHIP_TYPES, say: (c) => enumLabel(c, "group"), same: ["SPV"] },
  "a holder": { codes: entityCommon.HOLDER_TYPES, say: (c) => enumLabel(c) },
  "a status": { codes: entityCommon.LIFECYCLE_STATES, say: lifecycleLabel, same: ["ACTIVE"] },
  "a framework": {
    codes: FRAMEWORKS.map((f) => f.value),
    say: frameworkLabel,
    same: ["OHADA", "IFRS", "US_GAAP", "UK_GAAP", "LOCAL_OTHER"],
  },
  "a tax": { codes: entityCommon.TAX_KINDS, say: taxKindLabel },
  "an address": { codes: entityCommon.ADDRESS_TYPES, say: addressTypeLabel },
  "a filing rhythm": {
    codes: ["MONTHLY", "QUARTERLY", "BIMONTHLY", "ANNUAL", "ON_EVENT"],
    say: (c) => enumLabel(c, "filing"),
  },
  "a filing": { codes: ["VAT_RETURN", "IS_INSTALMENT"], say: obligationLabel },
  "a renewal's kind": { codes: ["REGISTRATION", "TAX_REGISTRATION"], say: (c) => enumLabel(c, "renewal") },
  "a warning on the cap table": {
    codes: ["OVER_ALLOCATED", "UNDER_ALLOCATED", "PERCENT_MISMATCH", "CAPITAL_MISMATCH"],
    say: (c) => enumLabel(c, "finding"),
  },
};

describe("a corporate entity's codes", () => {
  const english: Record<string, Record<string, string>> = {};
  beforeAll(async () => {
    await i18n.changeLanguage("en");
    for (const [what, { codes, say }] of Object.entries(CODES)) english[what] = Object.fromEntries(codes.map((c) => [c, say(c)]));
    await i18n.changeLanguage("fr");
  });
  afterAll(() => void i18n.changeLanguage("en"));

  it.each(Object.keys(CODES))("%s has its French", (what) => {
    const { codes, say, same = [] } = CODES[what];
    expect(codes.length).toBeGreaterThan(0);
    expect(codes.filter((c) => !same.includes(c) && say(c) === english[what][c])).toEqual([]);
  });

  it("says a director of a company is an « administrateur », and a filing is « mensuelle »", () => {
    expect(enumLabel("DIRECTOR", "role")).toBe("Administrateur");
    expect(enumLabel("MONTHLY", "filing")).toBe("Mensuelle");
    expect(lifecycleLabel("DEACTIVATED")).toBe("Désactivée");
  });

  it("names a period and a renewal as a French reader does", () => {
    expect(periodLabel("2026-03")).toBe("mars 2026");
    expect(periodLabel("2026-Q1")).toBe("T1 2026");
    expect(renewalLabel({ kind: "TAX_REGISTRATION", label: "WHT M0421", type_code: "WHT" })).toBe("Retenue à la source M0421");
    expect(renewalLabel({ kind: "DOCUMENT", label: "Power of Attorney", type_code: null })).toBe("Procuration");
    expect(renewalLabel({ kind: "DOCUMENT", label: "Caution 2026", type_code: null })).toBe("Caution 2026");
  });

  it("writes a postal box as « BP », once", () => {
    expect(poBoxLine("4521")).toBe("BP 4521");
    expect(poBoxLine(" BP 4521 ")).toBe("BP 4521");
    expect(poBoxLine("")).toBeNull();
  });
});
