/**
 * The people and companies of the sample records: what a document shows in the
 * Studio while a company has none of its own yet.
 *
 * All invented. A tenant may put these previews in front of its own clients, and
 * the repository is public, so no sample ever names a real company, a real person
 * or a number that could be somebody's.
 */
"use strict";

const CLIENT = Object.freeze({ name: "Exemple Trading SARL", lines: ["NIU P0123456789A", "RCCM RC/DLA/2020/B/1234"] });
/** Its address, as the loaders give one: the sheet names the country in its own language. */
const CLIENT_ADDRESS = Object.freeze({ address: "12 rue de l'Exemple, Douala", country: { fr: "Cameroun", en: "Cameroon" }, po_box: "1234" });
const SUPPLIER = Object.freeze({ name: "Exemple Transit SARL", lines: ["NIU M0123456789B", "Zone portuaire, Douala"] });
/** Two people of the company. */
const PERSON = "Jean Mballa";
const COLLEAGUE = "Awa Mbarga";
/** The company itself, on the papers that name it in their text (an employer, a supplier to its clients). */
const COMPANY = "Exemple Logistique SARL";
/** A shipping line and its bill of lading. */
const CARRIER = "Exemple Line";
const BL = "EXLU1234567";

/** The facts of a sea file, in the order its papers print them: [role, field, [English], [French]], each [label, value]. */
const SEA = [
  ["CARRIER", "shipping_line", ["Carrier", CARRIER], ["Transporteur", CARRIER]],
  ["TRANSPORT_REF", "bl_number", ["Bill of Lading", BL], ["Connaissement (BL)", BL]],
  ["CONVEYANCE", "vessel_name", ["Vessel / Voyage No", "Exemple Star / 128W"], ["Navire / N° de voyage", "Exemple Star / 128W"]],
  ["ORIGIN", "pol", ["Port of Loading (POL)", "Shanghai, China"], ["Port de chargement (POL)", "Shanghai, Chine"]],
  ["DESTINATION", "pod", ["Port of Discharge (POD)", "Douala, Cameroon"], ["Port de déchargement (POD)", "Douala, Cameroun"]],
  ["ARRIVAL_DATE", "eta", ["ETA", "2026-08-14"], ["ETA", "2026-08-14"]],
  ["INCOTERM", "incoterm", ["Incoterm", "CIF (Cost, Insurance and Freight)"], ["Incoterm", "CIF (Coût, assurance et fret)"]],
  ["CARGO_DESC", "commodity", ["Commodity", "Cement bags, 50 kg"], ["Marchandise", "Ciment, sacs de 50 kg"]],
  ["CARGO_WEIGHT", "gross_weight", ["Weight", "72,000 kg"], ["Poids", "72 000 kg"]],
  ["CARGO_MARKS", "marks_numbers", ["Marks & Numbers", "03*20'DC"], ["Marques & numéros", "03*20'DC"]],
];

/**
 * What a client reads of that file, as the loaders give it (`onPaper` of
 * operations/shipment_details). `arrived` is the day the ship came in, for the
 * papers that follow it; `delivery` a place beyond the port.
 */
function shipment({ arrived = null, delivery = null } = {}) {
  const said = SEA.flatMap((row) => {
    if (row[0] !== "ARRIVAL_DATE") return [row];
    return [
      ...(delivery ? [["FINAL_DELIVERY", "place_delivery", ["Delivered To", delivery], ["Livraison", delivery]]] : []),
      arrived ? [row[0], "ata", ["ATA (Actual Arrival)", arrived], ["ATA (arrivée réelle)", arrived]] : row,
    ];
  });
  return {
    service: { en: "Sea Freight Import", fr: "Fret maritime import" },
    about: "SHIPMENT",
    boxes: 3,
    facts: said.map(([role, key, en, fr]) => ({
      key, role, label: { en: en[0], fr: fr[0] }, value: { en: en[1], fr: fr[1] }, ...(role === "CARGO_WEIGHT" ? { number: true } : {}),
    })),
  };
}

module.exports = { CLIENT, CLIENT_ADDRESS, SUPPLIER, PERSON, COLLEAGUE, COMPANY, CARRIER, BL, shipment };
