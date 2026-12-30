/**
 * Where each kind of record says when it was created, changed and approved.
 *
 * Its details stand on its own page, 360 or window (`<RecordDetails kind="…">`),
 * or beside the paper it opens on. A new kind that nobody gave a place would keep
 * its day for nothing, and nobody would notice. So the screens are read here, and
 * each kind has its screen, its paper, or the reason why it has neither.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { recordModules, type RecordKind } from "@shared";

const SRC = path.resolve(__dirname, "..");
const KINDS = Object.keys(recordModules.RECORD_MODULES).sort() as RecordKind[];

/** Opens on its paper's page, where `components/document-view.tsx` draws them (the server says which record a paper is). */
const ON_ITS_PAPER: Partial<Record<RecordKind, string>> = {
  invoice: "FINAL_INVOICE",
  deposit_invoice: "DEPOSIT_INVOICE",
  advance: "PROFORMA_ADVANCE",
  purchase_request: "PURCHASE_REQUEST",
  purchase_order: "PURCHASE_ORDER",
  supplier_invoice: "SUPPLIER_INVOICE",
  goods_received_note: "GOODS_RECEIVED",
  inbound: "GRN",
  cycle_count: "CYCLE_COUNT_SHEET",
  fleet_dispatch: "TRIP_SHEET",
};

const A_ROW = "a row of its list: only the form that edits it opens";
/** No page, no window and no paper: the register's grey line says the day of its last change. */
const NOWHERE: Partial<Record<RecordKind, string>> = {
  account: A_ROW,
  treasury_category: A_ROW,
  rate_provider: A_ROW,
  journal_entry: A_ROW,
  tax_declaration: A_ROW,
  succession_plan: A_ROW,
  talent_pool: A_ROW,
  equipment: A_ROW,
  vehicle_compliance: A_ROW,
  fuel_log: A_ROW,
  driver_license: A_ROW,
  incident: A_ROW,
  salary_advance: A_ROW,
  expense_rate: "a price of a dictionary line, on that line's own page",
  document_vault: "the Documents register shows who filed each one, and its activity",
  app_user: "an account: its history is in Users, for those who manage them",
};

/** Every kind a screen names, and the screens that do. */
function placed(): Map<string, string[]> {
  const at = new Map<string, string[]>();
  for (const f of fs.readdirSync(SRC, { recursive: true, encoding: "utf8" })) {
    if (!f.endsWith(".tsx") || /\.test\.tsx$|\.stories\.tsx$/.test(f) || f === path.join("components", "record-details.tsx")) continue;
    const text = fs.readFileSync(path.join(SRC, f), "utf8");
    for (const [, kind] of text.matchAll(/<RecordDetails\s+kind=(?:"([a-z_]+)"|\{[^}]*\})/g)) if (kind) at.set(kind, [...(at.get(kind) ?? []), f]);
    // A page of two kinds: kind={isClient ? "client" : "supplier"}
    for (const [, one, other] of text.matchAll(/<RecordDetails\s+kind=\{\w+ \? "([a-z_]+)" : "([a-z_]+)"\}/g))
      for (const kind of [one, other]) at.set(kind, [...(at.get(kind) ?? []), f]);
  }
  return at;
}

describe("every kind of record has its place", () => {
  const at = placed();

  it.each(KINDS)("%s", (kind) => {
    const places = [...(at.get(kind) ?? []), ...(ON_ITS_PAPER[kind] ? ["its paper"] : []), ...(NOWHERE[kind] ? ["none"] : [])];
    expect(places, `${kind}: put <RecordDetails kind="${kind}" … /> on its page, or say above why it has none`).toHaveLength(1);
  });

  it("the paper's page draws the record its answer names", () => {
    expect(fs.readFileSync(path.join(SRC, "components/document-view.tsx"), "utf8")).toMatch(/<RecordDetails kind=\{info\?\.record\?\.kind\} id=\{info\?\.record\?\.id\}/);
  });
});
