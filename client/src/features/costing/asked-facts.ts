/**
 * The shipment Sales asked Operations to price, as facts a person reads
 * (CST-05): what Sales chose in the Request Costing form, then whatever only
 * the client's request says. A fact the form answers is never shown twice, with
 * two answers. The queue's sheet and the costing priced from it read this list.
 */
import { localName, tr } from "@/lib/i18n";
import { dateFmt, dateTimeFmt } from "@/lib/format";
import type { CostingCovered, CostingFileFact, CostingRequestDetail } from "@/lib/costing-request-api";
import { incotermText, packagesText, withUnit } from "../sales/request-facts";

export type AskedFact = { key: string; label: string; value: string };

/** A file detail as a person reads it: a date day first, anything else as the form showed it. */
const formValue = (f: CostingFileFact) =>
  f.data_type === "DATE" ? dateFmt(f.value) : f.data_type === "DATETIME" ? dateTimeFmt(f.value) : f.value;

/** The two ends as one line, "Marseille → Douala", and every fact that line does not say. */
export function askedShipment(r: CostingRequestDetail): { route: string | null; facts: AskedFact[] } {
  const covered = new Set<CostingCovered>(r.file.covers);
  const own = (fact: CostingCovered, label: string, value: string | null | undefined) => ({
    key: `request-${fact}`, fact, label, value: covered.has(fact) ? "" : value || "",
  });
  const facts = [
    ...r.file.facts.map((f) => ({ key: f.key, fact: f.fact ?? null, label: f.label, value: formValue(f) })),
    own("origin", tr("Origin"), r.origin_location),
    own("destination", tr("Destination"), r.destination_location),
    own("collection", tr("Place of Collection"), r.collection_location),
    own("delivery", tr("Place of Delivery"), r.delivery_location),
    own("incoterm", tr("Incoterm"), incotermText(r.incoterm)),
    own("cargo", tr("Cargo"), r.cargo_description),
    own("weight", tr("Weight"), withUnit(r.estimated_weight, "kg")),
    own("packages", tr("Packages"), packagesText(r.package_count, r.package_sizes)),
    own("volume", tr("Volume"), withUnit(r.volume_cbm, "m³")),
    { key: "containers", fact: null, label: tr("Containers"), value: localName(r.containers_en, r.containers_fr) || "" },
  ].filter((f) => f.value);
  const from = facts.find((f) => f.fact === "origin");
  const to = facts.find((f) => f.fact === "destination");
  if (!from || !to) return { route: null, facts };
  return { route: `${from.value} → ${to.value}`, facts: facts.filter((f) => f !== from && f !== to) };
}
